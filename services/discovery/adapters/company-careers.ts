// Generic company-careers adapter (OFFICIAL_API / legacy FEED / legacy API).
//
// Contacts ONLY a structured JSON endpoint set explicitly by the operator.
// If the endpoint returns HTML (or any non-JSON document), the source is
// reported MANUAL_REQUIRED — we never scrape, and never guess an endpoint.

import type { SourceRow } from "@/services/job-sources.service";
import type { SourceAdapter, RawJob, FetchOptions, AdapterResult } from "../types";
import { normalizeMethod } from "../types";
import { fetchText } from "../http";
import { parseJobsPayload, normalizeRawJob } from "../normalize";

/** Structured-Payload endpoints that may be contacted. FEED/API are legacy aliases. */
const CONTACTABLE_METHODS = new Set(["OFFICIAL_API", "FEED", "API"]);

export function isProbablyHtml(text: string): boolean {
  const t = text.trimStart();
  return t.length > 0 && t.startsWith("<");
}

export const companyCareersAdapter: SourceAdapter = {
  method: "OFFICIAL_API",

  supports(source: SourceRow): boolean {
    const m = normalizeMethod(source.discoveryMethod);
    return !!m && CONTACTABLE_METHODS.has(source.discoveryMethod.toUpperCase());
  },

  async fetch(source: SourceRow, opts?: FetchOptions): Promise<AdapterResult> {
    const url = source.baseUrl;
    if (!url) {
      return {
        ok: false,
        reason: "MANUAL_REQUIRED",
        message: "No structured endpoint URL configured; import this company's jobs manually.",
      };
    }
    try {
      const text = await fetchText(url, opts);
      if (isProbablyHtml(text)) {
        return {
          ok: false,
          reason: "MANUAL_REQUIRED",
          message:
            "Careers page returned HTML, not a structured feed. Import jobs manually from the browser (never scraped).",
        };
      }
      const raw: unknown[] = parseJobsPayload(text);
      const jobs: RawJob[] = [];
      for (const record of raw) {
        try {
          jobs.push(normalizeRawJob(record as Record<string, unknown>));
        } catch {
          // malformed records are skipped (counted by the orchestrator)
        }
      }
      return { ok: true, jobs };
    } catch (e) {
      return { ok: false, reason: "ERROR", message: (e as Error).message };
    }
  },
};