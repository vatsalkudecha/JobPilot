// Deterministic location-eligibility classification.
//
// A job is eligible only when there is explicit evidence India is an allowed work
// location. Never infers eligibility from the absence of information. The reason
// string always accompanies the classification so the UI can explain itself.

import type { Eligibility } from "@/types/domain";
import { classifyLocation } from "@/lib/locationMatch";

export const ELIGIBILITY_VALUES: Eligibility[] = [
  "ELIGIBLE",
  "POSSIBLY_ELIGIBLE",
  "NOT_ELIGIBLE",
  "UNKNOWN",
];

export interface EligibilityInput {
  jobLocation?: string | null;
  /** REMOTE | HYBRID | ON_SITE | UNKNOWN (from JD analysis) */
  workMode?: string | null;
  allowedCountries?: string[];
  allowedRegions?: string[];
  countryRestrictedTo?: string | null;
  indiaAllowed?: boolean | null;
  worldwideRemote?: boolean | null;
  remoteAllowed?: boolean | null;
  relocationRequired?: boolean | null;
}

export interface EligibilityPrefs {
  /** Preferred location labels (India, Remote India, Remote Worldwide, ...). */
  preferredLocations?: string[];
  /** Base country of the job seeker (default India). */
  baseCountry?: string;
  /** Whether relocation is acceptable per the user's preferences. */
  relocationOk?: boolean;
}

export interface EligibilityResult {
  classification: Eligibility;
  reason: string;
  /** Short evidence bullets supporting the classification. */
  indicators: string[];
}

const norm = (s?: string | null): string =>
  (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

const has = (arr?: (string | null | undefined)[], needle?: string | null): boolean =>
  !!needle &&
  !!arr &&
  arr.some((x) => norm(x).length > 0 && norm(x).includes(norm(needle!)));

export function eligibilityScore(e: Eligibility): number {
  switch (e) {
    case "ELIGIBLE":
      return 100;
    case "POSSIBLY_ELIGIBLE":
      return 70;
    case "UNKNOWN":
      return 40;
    case "NOT_ELIGIBLE":
      return 10;
  }
}

export function raiseByScore(s: number): Eligibility {
  if (s >= 100) return "ELIGIBLE";
  if (s >= 70) return "POSSIBLY_ELIGIBLE";
  if (s >= 40) return "UNKNOWN";
  return "NOT_ELIGIBLE";
}

/**
 * Classify job location eligibility against the user's base country (default
 * India). Company HQ is intentionally NOT considered; only job-level location.
 */
export function classifyEligibility(
  input: EligibilityInput,
  prefs: EligibilityPrefs = {}
): EligibilityResult {
  const base = prefs.baseCountry?.trim() || "India";
  const reloc = prefs.relocationOk ?? false;
  const baseLow = base.toLowerCase();

  const sig = classifyLocation(input.jobLocation, input.workMode);

  const regions = [...new Set(
    [...sig.regions, ...(input.allowedRegions ?? [])].map((r) => r.toUpperCase())
  )];
  const countries = [...new Set(
    [...sig.countries, ...(input.allowedCountries ?? [])]
  )];

  const remote =
    input.remoteAllowed ??
    (input.workMode?.toUpperCase() === "REMOTE" ? true : undefined) ??
    sig.remote;

  const worldwide =
    input.worldwideRemote === true ||
    regions.some((r) => r === "WORLDWIDE") ||
    countries.some((c) => /worldwide|global/i.test(c));

  const india =
    input.indiaAllowed === true ||
    countries.some((c) => norm(c).includes(baseLow)) ||
    sig.india === true;

  const restricted = input.countryRestrictedTo || sig.restrictedTo;

  const indicators: string[] = [];

  // 1. Worldwide remote explicitly stated.
  if (worldwide) {
    return {
      classification: "ELIGIBLE",
      reason: "Worldwide remote work is explicitly permitted.",
      indicators: ["Job states worldwide/global remote work"],
    };
  }

  // 2. Explicit restriction to a specific country/region.
  if (restricted) {
    const r = norm(titleCase(restricted));
    indicators.push(`Position explicitly restricted to ${titleCase(restricted)}`);
    if (norm(restricted).includes(baseLow)) {
      return {
        classification: "ELIGIBLE",
        reason: `${titleCase(restricted)} explicitly allowed as a work location.`,
        indicators,
      };
    }
    if (reloc) {
      return {
        classification: "POSSIBLY_ELIGIBLE",
        reason: `Position is restricted to ${titleCase(restricted)}; relocation may be possible per your preferences.`,
        indicators,
      };
    }
    return {
      classification: "NOT_ELIGIBLE",
      reason: `Position restricted to ${titleCase(restricted)}.`,
      indicators,
    };
  }

  // 3. India explicitly listed as a work location.
  if (india) {
    return {
      classification: "ELIGIBLE",
      reason: `${base} explicitly permitted as a work location.`,
      indicators: ["India listed as an eligible work location"],
    };
  }

  const onSiteOnly =
    input.workMode?.toUpperCase() === "ON_SITE" ||
    (sig.onSite && remote !== true);

  // 4. Remote roles with region/country information.
  if (remote === true) {
    if (regions.length === 0 && countries.length === 0) {
      return {
        classification: "UNKNOWN",
        reason: "Remote role, but India eligibility is not stated.",
        indicators: ["Remote work confirmed; geographic scope not stated"],
      };
    }
    if (regions.some((r) => ["EMEA", "EUROPE", "APAC", "ASIA", "LATAM"].includes(r))) {
      return {
        classification: "POSSIBLY_ELIGIBLE",
        reason: `Remote role covering ${regions.join(", ")}; confirm ${base} is an eligible location.`,
        indicators: [`Region listed: ${regions.join(", ")}`],
      };
    }
    if (regions.some((r) => ["US", "NORTH_AMERICA"].includes(r))) {
      indicators.push(`Region listed: ${regions.join(", ")}`);
      if (reloc) {
        return {
          classification: "POSSIBLY_ELIGIBLE",
          reason: `Remote role based in ${regions.join(", ")}; relocation may be possible per your preferences.`,
          indicators,
        };
      }
      return {
        classification: "NOT_ELIGIBLE",
        reason: `Position restricted to ${regions.join(", ")}.`,
        indicators,
      };
    }
    return {
      classification: "POSSIBLY_ELIGIBLE",
      reason: `Remote role; confirm ${base} is an eligible location.`,
      indicators: [`Countries listed: ${countries.join(", ")}`],
    };
  }

  // 5. On-site/hybrid roles.
  if (onSiteOnly || input.workMode?.toUpperCase() === "HYBRID") {
    const place =
      countries[0] ??
      (regions.length > 0 ? regions[0] : undefined) ??
      sig.raw.trim();
    if (place && norm(place).length > 0 && !norm(place).includes(baseLow)) {
      if (reloc) {
        return {
          classification: "POSSIBLY_ELIGIBLE",
          reason: `Position is based in ${titleCase(place)}; relocation may be possible per your preferences.`,
          indicators: [`Base location: ${titleCase(place)}`],
        };
      }
      return {
        classification: "NOT_ELIGIBLE",
        reason: `Position is based in ${titleCase(place)}; not eligible from ${base} without relocation.`,
        indicators: [`Base location: ${titleCase(place)}`],
      };
    }
    if (sig.india || countries.some((c) => norm(c).includes(baseLow))) {
      return {
        classification: "ELIGIBLE",
        reason: `Role is based in ${base}.`,
        indicators: ["Base location is India"],
      };
    }
  }

  // 6. Anything without sufficient evidence.
  return {
    classification: "UNKNOWN",
    reason: "Job location is not specified with enough detail; eligibility unknown.",
    indicators: ["Insufficient location evidence in the posting"],
  };
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

export const ELIGIBILITY_LABEL: Record<Eligibility, string> = {
  ELIGIBLE: "Eligible",
  POSSIBLY_ELIGIBLE: "Possibly Eligible",
  NOT_ELIGIBLE: "Not Eligible",
  UNKNOWN: "Unknown",
};