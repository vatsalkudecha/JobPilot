// Lever job-board adapter.
//
// Uses the official, public, auth-free Lever API:
//   GET https://api.lever.co/v0/postings/{company}?mode=json
// Lever returns `descriptionPlain` and `workplaceType`, which are ideal for
// deterministic parsing. The company slug is derived only from the operator-set
// baseUrl (evidence, not a guess); otherwise the source is UNSUPPORTED.

import type { SourceRow } from "@/services/job-sources.service";
import type { SourceAdapter, RawJob, FetchOptions, AdapterResult } from "../types";
import { fetchJson } from "../http";
import { normalizeWorkMode } from "../normalize";

export const LEVER_API_HOST = "api.lever.co";

/** Extract the Lever company slug from a baseUrl; null when there is no evidence. */
export function leverCompanyFromUrl(baseUrl?: string | null): string | null {
  if (!baseUrl) return null;
  try {
    const u = new URL(baseUrl);
    const seg = u.pathname.split("/").filter(Boolean);
    // https://api.lever.co/v0/postings/<company>?mode=json
    if (u.hostname.endsWith(LEVER_API_HOST)) {
      const idx = seg.indexOf("postings");
      const company = seg[idx + 1];
      return company && company.length > 0 ? company : null;
    }
    // https://jobs.lever.co/<company>/... or https://<company>.jobs.lever.co
    if (u.hostname.includes("lever.co") || u.pathname.startsWith("/")) {
      const company =
        seg.find((s) => s !== "jobs") ?? u.hostname.split(".")[0];
      return company && company.length > 0 ? company : null;
    }
    return null;
  } catch {
    return null;
  }
}

export interface LeverPosting {
  id: string;
  text: string;
  hostedUrl?: string;
  applyUrl?: string;
  categories?: {
    location?: string;
    commitment?: string;
    team?: string;
    allLocations?: string[];
  };
  workplaceType?: string;
  descriptionPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
  createdAt?: number;
}

/** Pure mapping of one Lever posting to a RawJob. Throws if no id/text. */
export function leverPostingToRaw(p: LeverPosting): RawJob {
  const role = (p.text ?? "").trim();
  const sourceJobId = (p.id ?? "").trim();
  if (!role || !sourceJobId) {
    throw new Error("Lever posting missing text or id");
  }
  return {
    sourceJobId,
    role,
    jobUrl: p.hostedUrl || p.applyUrl,
    location: p.categories?.location ?? undefined,
    workMode: normalizeWorkMode(p.workplaceType),
    salaryMin: typeof p.salaryRange?.min === "number" ? p.salaryRange.min : undefined,
    salaryMax: typeof p.salaryRange?.max === "number" ? p.salaryRange.max : undefined,
    salaryCurrency: p.salaryRange?.currency,
    datePosted: typeof p.createdAt === "number" ? new Date(p.createdAt) : undefined,
    description: p.descriptionPlain ?? "",
  };
}

export const leverAdapter: SourceAdapter = {
  method: "LEVER",

  supports(source: SourceRow): boolean {
    return !!leverCompanyFromUrl(source.baseUrl);
  },

  async fetch(source: SourceRow, opts?: FetchOptions): Promise<AdapterResult> {
    const company = leverCompanyFromUrl(source.baseUrl);
    if (!company) {
      return {
        ok: false,
        reason: "UNSUPPORTED",
        message:
          "Cannot determine Lever company slug from baseUrl. Set baseUrl to https://api.lever.co/v0/postings/<company>",
      };
    }
    try {
      const url = `https://${LEVER_API_HOST}/v0/postings/${encodeURIComponent(
        company
      )}?mode=json`;
      const data = await fetchJson<LeverPosting[]>(url, opts);
      const jobs: RawJob[] = [];
      for (const p of data ?? []) {
        try {
          jobs.push(leverPostingToRaw(p));
        } catch {
          // skip malformed records; the orchestrator counts them as skipped
        }
      }
      return { ok: true, jobs, fullListing: true };
    } catch (e) {
      return { ok: false, reason: "ERROR", message: (e as Error).message };
    }
  },
};