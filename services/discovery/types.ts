// Discovery source abstraction.
//
// An adapter is a deterministic, HTTP-only provider for one kind of job source.
// Adapters NEVER use AI, NEVER scrape HTML, and NEVER contact a source that
// requires CAPTCHA/bot/auth/rate-limit/robots bypass. Anything untouchable is
// reported as MANUAL_REQUIRED and is never retried automatically.

import type { SourceRow } from "@/services/job-sources.service";

/** Discovery methods a source may be configured with. */
export const DISCOVERY_METHODS = [
  "MANUAL",
  "PUBLIC_PAGE",
  "OFFICIAL_API",
  "GREENHOUSE",
  "LEVER",
  "ASSISTED_BROWSER",
] as const;

export type DiscoveryMethod = (typeof DISCOVERY_METHODS)[number];

/**
 * Legacy DB values that still exist from earlier seeds ("FEED", "API").
 * They resolve to the generic JSON adapter (OFFICIAL_API).
 */
export const LEGACY_METHODS: Record<string, DiscoveryMethod> = {
  FEED: "OFFICIAL_API",
  API: "OFFICIAL_API",
};

/** Methods that are never contacted automatically. */
export const NON_AUTOMATABLE_METHODS = new Set<string>([
  "MANUAL",
  "PUBLIC_PAGE",
  "ASSISTED_BROWSER",
]);

export function isAutomatableMethod(method?: string | null): boolean {
  return !!method && !NON_AUTOMATABLE_METHODS.has(method);
}

export function normalizeMethod(method?: string | null): DiscoveryMethod | null {
  if (!method) return null;
  const m = method.toUpperCase();
  if ((DISCOVERY_METHODS as readonly string[]).includes(m)) return m as DiscoveryMethod;
  return LEGACY_METHODS[m] ?? null;
}

/**
 * A single discovered job before ingestion. Adapters guarantee role and
 * sourceJobId; every other field is optional and kept null/"Unknown" (never
 * invented) when the source did not provide it.
 */
export interface RawJob {
  sourceJobId: string;
  role: string;
  jobUrl?: string;
  location?: string;
  workMode?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  experienceRequired?: string;
  datePosted?: Date | string;
  description: string;
}

export type ManualReason = "MANUAL_REQUIRED";

export type AdapterResult =
  | { ok: true; jobs: RawJob[]; fullListing?: boolean }
  | { ok: false; reason: ManualReason; message: string }
  | { ok: false; reason: "UNSUPPORTED"; message: string }
  | { ok: false; reason: "ERROR"; message: string };

/**
 * Whether `ok: true` results came from a COMPLETE listing of the source.
 * Only sources whose API is known to return the full open list set this true
 * (Greenhouse / Lever board APIs). Generic OFFICIAL_API endpoints default to
 * false — an unknown or partial listing must never drive CLOSED classification.
 */

export interface FetchOptions {
  timeoutMs?: number;
}

/** The HTTP surface every adapter speaks. */
export interface SourceAdapter {
  readonly method: DiscoveryMethod;
  supports(source: SourceRow): boolean;
  fetch(source: SourceRow, opts?: FetchOptions): Promise<AdapterResult>;
}

/** Pure decision about whether/how a source may be contacted. */
export type SourceDisposition =
  | { disposition: "ok" }
  | { disposition: "manual" }
  | { disposition: "disabled" }
  | { disposition: "unverified" }
  | { disposition: "auto_disabled" };

export function dispositionStatus(d: SourceDisposition): string {
  switch (d.disposition) {
    case "manual":
      return "manual";
    case "disabled":
      return "disabled";
    case "unverified":
      return "unverified";
    case "auto_disabled":
      return "skipped";
    default:
      return "ok";
  }
}

export function dispositionOf(source: SourceRow): SourceDisposition {
  if (!isAutomatableMethod(source.discoveryMethod)) return { disposition: "manual" };
  if (!source.enabled) return { disposition: "disabled" };
  if (!source.verified) return { disposition: "unverified" };
  if (
    source.autoDisabledUntil &&
    source.autoDisabledUntil.getTime() > Date.now()
  ) {
    return { disposition: "auto_disabled" };
  }
  return { disposition: "ok" };
}