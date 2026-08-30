// Greenhouse job-board adapter.
//
// Uses the official, public, auth-free Greenhouse board API:
//   GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs
// This is the well-documented publisher API; no scraping, no CAPTCHA, no auth.
// The board token is derived only from the operator-set baseUrl (evidence, not
// a guess). If it cannot be derived, the source is UNSUPPORTED (never guessed).

import type { SourceRow } from "@/services/job-sources.service";
import type { SourceAdapter, RawJob, FetchOptions, AdapterResult } from "../types";
import { fetchJson } from "../http";
import { stripHtml, normalizeWorkMode } from "../normalize";

const BOARDS_API_HOST = "boards-api.greenhouse.io";

/** Extract the board token from a baseUrl; null when there is no evidence. */
export function boardTokenFromUrl(baseUrl?: string | null): string | null {
  if (!baseUrl) return null;
  try {
    const u = new URL(baseUrl);
    // https://boards-api.greenhouse.io/v1/boards/<token>/jobs
    if (u.hostname.endsWith(BOARDS_API_HOST)) {
      const parts = u.pathname.split("/").filter(Boolean);
      const idx = parts.indexOf("boards");
      const token = parts[idx + 1];
      return token && token.length > 0 ? token : null;
    }
    // https://boards.greenhouse.io/<token> or https://careers.<company>.greenhouse.io
    if (u.hostname.endsWith("greenhouse.io")) {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      return seg && seg.length > 0 ? seg : null;
    }
    return null;
  } catch {
    return null;
  }
}

export interface GreenhouseMetadataItem {
  id?: number;
  name?: string;
  value?: unknown;
}

export interface GreenhouseCompensation {
  value?: { min_value?: number; max_value?: number; unit?: string; currency?: string };
}

export interface GreenhouseJobRecord {
  id: number | string;
  title?: string;
  absolute_url?: string;
  location?: { name?: string };
  content?: string;
  updated_at?: string;
  metadata?: GreenhouseMetadataItem[];
}

function extractCompensation(
  metadata?: GreenhouseMetadataItem[]
): { min?: number; max?: number; currency?: string } | undefined {
  const entry = metadata?.find((m) => {
    const v = m?.value;
    return (
      typeof v === "object" &&
      v !== null &&
      (m.name?.toLowerCase().includes("compensation") ||
        "min_value" in (v as Record<string, unknown>) ||
        "min" in (v as Record<string, unknown>))
    );
  });
  const v = entry?.value as
    | { min_value?: number; max_value?: number; min?: number; max?: number; unit?: string; currency?: string }
    | undefined;
  if (!v) return undefined;
  const min = typeof v.min_value === "number" ? v.min_value : v.min;
  const max = typeof v.max_value === "number" ? v.max_value : v.max;
  if (min == null && max == null) return undefined;
  return {
    min,
    max,
    currency: v.unit === "USD" ? "USD" : v.currency ?? undefined,
  };
}

/** Pure mapping of one Greenhouse board job to a RawJob. Throws if no id/title. */
export function greenhouseJobToRaw(j: GreenhouseJobRecord): RawJob {
  const role = (j.title ?? "").trim();
  const sourceJobId = String(j.id ?? "").trim();
  if (!role || !sourceJobId) {
    throw new Error("Greenhouse job missing title or id");
  }
  const comp = extractCompensation(j.metadata);
  return {
    sourceJobId,
    role,
    jobUrl: j.absolute_url,
    location: j.location?.name ?? undefined,
    workMode: normalizeWorkMode(j.location?.name),
    salaryMin: comp?.min,
    salaryMax: comp?.max,
    salaryCurrency: comp?.currency,
    datePosted: j.updated_at,
    description: stripHtml(j.content ?? ""),
  };
}

export const greenhouseAdapter: SourceAdapter = {
  method: "GREENHOUSE",

  supports(source: SourceRow): boolean {
    return !!boardTokenFromUrl(source.baseUrl);
  },

  async fetch(source: SourceRow, opts?: FetchOptions): Promise<AdapterResult> {
    const token = boardTokenFromUrl(source.baseUrl);
    if (!token) {
      return {
        ok: false,
        reason: "UNSUPPORTED",
        message:
          "Cannot determine Greenhouse board token from baseUrl. Set baseUrl to https://boards-api.greenhouse.io/v1/boards/<token>",
      };
    }
    try {
      const url = `https://${BOARDS_API_HOST}/v1/boards/${encodeURIComponent(
        token
      )}/jobs`;
      const data = await fetchJson<{ jobs?: GreenhouseJobRecord[] }>(url, opts);
      const jobs: RawJob[] = [];
      for (const j of data.jobs ?? []) {
        try {
          jobs.push(greenhouseJobToRaw(j));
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