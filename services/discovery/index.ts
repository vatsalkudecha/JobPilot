// Adapter registry. Pure selection logic; no DB, no HTTP.
//
//   selectAdapter(method)  -> the adapter that owns a given discovery method,
//                             or null when that method has no adapter (MANUAL,
//                             PUBLIC_PAGE, ASSISTED_BROWSER are intentionally
//                             never contacted and produce no adapter).

import type { SourceAdapter } from "./types";
import { normalizeMethod } from "./types";
import { greenhouseAdapter } from "./adapters/greenhouse";
import { leverAdapter } from "./adapters/lever";
import { companyCareersAdapter } from "./adapters/company-careers";

const ADAPTERS: SourceAdapter[] = [
  greenhouseAdapter,
  leverAdapter,
  companyCareersAdapter,
];

/** The adapter handling `method`, or null when the method is not automatable. */
export function selectAdapter(method?: string | null): SourceAdapter | null {
  const m = normalizeMethod(method);
  if (!m) return null;
  return ADAPTERS.find((a) => a.method === m) ?? null;
}

export function selectAdapterForSource(source: {
  discoveryMethod?: string | null;
}): SourceAdapter | null {
  return selectAdapter(source.discoveryMethod);
}

export { normalizeMethod, isAutomatableMethod, dispositionOf, dispositionStatus } from "./types";

export type { SourceAdapter, RawJob, AdapterResult, FetchOptions, SourceDisposition } from "./types";