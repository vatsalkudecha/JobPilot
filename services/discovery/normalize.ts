// Deterministic normalization of discovered jobs.
//
// Moves arbitrary source records into the existing Job/IngestJobInput model.
// Never fabricates values: missing salary/experience/datePosted/location stay
// null/"Unknown" exactly like the rest of the app.

import type { IngestJobInput } from "@/services/jobs.service";
import type { SourceRow } from "@/services/job-sources.service";
import type { RawJob } from "./types";

/** Map a free-text work-mode token to the canonical Remote/Hybrid/On-site form. */
export function normalizeWorkMode(value?: string | null): string | undefined {
  const v = (value ?? "").toLowerCase();
  if (!v) return undefined;
  if (
    v.includes("remote") ||
    v.includes("work from home") ||
    v.includes("working from home") ||
    v.includes("from home") ||
    v.includes("wfh")
  ) {
    return "Remote";
  }
  if (v.includes("hybrid")) return "Hybrid";
  if (v.includes("on-site") || v.includes("onsite") || v.includes("office")) {
    return "On-site";
  }
  return undefined;
}

/** Strip HTML to readable plain text (deterministic, no DOM required). */
export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Best-effort parse of a structured jobs endpoint (JSON array or { jobs: [...] }). */
export function parseJobsPayload(text: string): unknown[] {
  const parsed: unknown = JSON.parse(text);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    for (const key of ["jobs", "data", "postings", "result", "results"]) {
      const v = (parsed as Record<string, unknown>)[key];
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

const pick = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) {
    const v = o[k];
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
};

/** Map an arbitrary raw record to RawJob without fabricating values. Throws if role or id missing. */
export function normalizeRawJob(raw: Record<string, unknown>): RawJob {
  const str = (v: unknown): string | undefined =>
    typeof v === "string" && v.trim() ? v.trim() : undefined;
  const uno = (v: unknown): number | undefined =>
    typeof v === "number" && !Number.isNaN(v) ? v : undefined;

  const role = str(pick(raw, ["title", "role", "jobTitle", "name"]));
  const description = str(pick(raw, ["description", "jd", "jobDescription", "summaryText"])) ?? "";

  const sourceJobId =
    str(pick(raw, ["id", "jobId", "job_id", "postingId", "uid", "ref", "sourceJobId"])) ?? "";
  if (!role || !sourceJobId) {
    throw new Error("Raw job missing role or id; skipped.");
  }

  const salaryMin = uno(pick(raw, ["salaryMin", "salary_min", "minSalaryMin", "minimumSalary"]));
  const salaryMax = uno(pick(raw, ["salaryMax", "salary_max", "maxSalaryMax", "maximumSalary"]));
  const datePosted = pick(raw, ["datePosted", "postedDate", "date_posted", "postingDate", "createdAt"]);
  const datePostedValue = datePosted as string | Date | undefined;

  const workMode = normalizeWorkMode(
    str(pick(raw, ["workMode", "work_mode", "workplaceType", "workplace_type"]))
  );

  return {
    sourceJobId,
    jobUrl: str(pick(raw, ["jobUrl", "url", "applyUrl", "apply_url", "link"])),
    role,
    location: str(pick(raw, ["location", "city", "locations", "locationName"])),
    workMode,
    salaryMin,
    salaryMax,
    salaryCurrency: str(pick(raw, ["salaryCurrency", "currency"])) ?? "INR",
    experienceRequired:
      str(pick(raw, ["experience", "experienceRequired", "experienceRequiredText", "seniority"])) ?? "Unknown",
    datePosted: datePostedValue,
    description,
  };
}

/** Convert a normalized RawJob to the ingester shape; "Unknown" stays empty/null. */
export function toIngestInput(
  raw: RawJob,
  source: SourceRow
): Omit<IngestJobInput, "jobDescriptionRaw"> & { jobDescriptionRaw: string } {
  const datePosted =
    typeof raw.datePosted === "string"
      ? (() => {
          try {
            const d = new Date(raw.datePosted as string);
            return Number.isNaN(d.getTime()) ? undefined : d;
          } catch {
            return undefined;
          }
        })()
      : raw.datePosted instanceof Date
        ? raw.datePosted
        : undefined;

  return {
    source: source.name,
    sourceJobId: raw.sourceJobId,
    jobUrl: raw.jobUrl ?? source.baseUrl ?? undefined,
    company: source.company ?? source.name,
    companyUrl: source.baseUrl ?? undefined,
    role: raw.role,
    location: raw.location,
    workMode: raw.workMode,
    salaryMin: raw.salaryMin,
    salaryMax: raw.salaryMax,
    salaryCurrency: raw.salaryCurrency ?? "INR",
    experienceRequired: raw.experienceRequired ?? "Unknown",
    datePosted,
    jobDescriptionRaw: raw.description || "Unknown", // never fabricate
  };
}