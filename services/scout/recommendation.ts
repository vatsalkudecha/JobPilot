// Deterministic recommendation engine (Job Scout).
//
// Scores and bands never call Ollama: they fold in the stored match score,
// eligibility classification and explicit preferences. AI narration is only
// ever added later by the report builder (one optional call for the day's top
// match), so the AI budget stays reserved for job analysis itself.

import { sha256 } from "@/lib/fileUtils";
import type { Eligibility } from "@/types/domain";

export type RecommendationBand =
  | "STRONGLY_RECOMMENDED"
  | "RECOMMENDED"
  | "CONSIDER"
  | "NOT_RECOMMENDED";

export const RECOMMENDATION_ORDER: RecommendationBand[] = [
  "STRONGLY_RECOMMENDED",
  "RECOMMENDED",
  "CONSIDER",
  "NOT_RECOMMENDED",
];

export interface RecommendationInput {
  overallScore: number; // 0..100 engine match score (deterministic)
  eligibility: Eligibility;
  /** Explicit user confirmation that the job's location/visa status works. */
  eligibilityConfirmed?: boolean;
  matchingSkills: string[];
  partialMatches: string[];
  missingSkills: string[];
  requiredSkills: string[];
  preferredTech: string[];
  preferredCompanyHit?: boolean;
  targetRoleHit?: boolean;
  relocationOk: boolean;
  salaryMin?: number | null;
  salaryMax?: number | null;
}

export interface RecommendationOutput {
  overallScore: number;
  recommendation: RecommendationBand;
  whyThisJobMatches: string[];
  strengths: string[];
  partialMatches: string[];
  missingSkills: string[];
  importantRequirements: string[];
  potentialConcerns: string[];
}

function isEligibilityHigh(e: Eligibility, confirmed: boolean): boolean {
  if (e === "ELIGIBLE") return true;
  return (e === "POSSIBLY_ELIGIBLE" || e === "UNKNOWN") && confirmed;
}

/** Deterministic banding; hard vetoes can never be overridden by scoring. */
export function recommendationBand(input: {
  overallScore: number;
  eligibility: Eligibility;
  eligibilityConfirmed?: boolean;
}): RecommendationBand {
  if (input.eligibility === "NOT_ELIGIBLE") return "NOT_RECOMMENDED";
  // Unconfirmed POSSIBLY/UNKNOWN can be "CONSIDER" at most — never high.
  if (!isEligibilityHigh(input.eligibility, input.eligibilityConfirmed ?? false)) {
    return "CONSIDER";
  }
  if (input.overallScore >= 75) return "STRONGLY_RECOMMENDED";
  if (input.overallScore >= 60) return "RECOMMENDED";
  if (input.overallScore < 45) return "NOT_RECOMMENDED";
  return "CONSIDER";
}

/**
 * Build the full recommendation (deterministic narrative from evidence).
 * Returns null for clearly disqualifying combos so the caller drops them.
 */
export function computeRecommendation(input: RecommendationInput): RecommendationOutput {
  const confirmed = input.eligibilityConfirmed ?? false;
  const band = recommendationBand({
    overallScore: input.overallScore,
    eligibility: input.eligibility,
    eligibilityConfirmed: confirmed,
  });

  const strengths: string[] = [];
  const concerns: string[] = [];

  if (input.matchingSkills.length > 0) {
    const shown = input.matchingSkills.slice(0, 8);
    strengths.push(
      `You match ${shown.length} key skill${
        shown.length === 1 ? "" : "s"
      } (${shown.slice(0, 5).join(", ")})`
    );
  }
  if (input.targetRoleHit && input.preferredCompanyHit) {
    strengths.push("Role and company align with your stated preferences.");
  } else if (input.targetRoleHit) {
    strengths.push("Role matches your target roles.");
  } else if (input.preferredCompanyHit) {
    strengths.push("Company is on your preferred list.");
  }
  if (input.eligibility === "ELIGIBLE") {
    strengths.push("Location/visa status is eligible for you.");
  } else if (confirmed) {
    strengths.push("You confirmed this job is workable for you.");
  }

  const missing = (input.missingSkills ?? []).filter((s) => s && s.length);
  // Prefer the most impactful gaps (highest expected return to the reader).
  const impactful = missing.slice(0, 5);

  const importantRequirements = (input.requiredSkills ?? []).filter(
    (s) => !input.matchingSkills.includes(s) && !input.partialMatches.includes(s) && s
  ).slice(0, 8);

  if (importantRequirements.length > 0) {
    concerns.push(
      `You have not evidenced these required skills: ${importantRequirements.slice(0, 5).join(", ")}`
    );
  }
  if (input.eligibility === "POSSIBLY_ELIGIBLE" && !confirmed) {
    concerns.push("Eligibility needs your confirmation before applying.");
  } else if (input.eligibility === "UNKNOWN" && !confirmed) {
    concerns.push("Eligibility could not be confirmed from the posting.");
  }
  if (
    input.salaryMin != null &&
    input.salaryMax != null &&
    input.salaryMax < (input.salaryMin ?? 0)
  ) {
    concerns.push("Stated salary may be below expectations.");
  }

  const why: string[] = [];
  if (input.matchingSkills.length > 0) {
    const count = input.matchingSkills.length;
    const total = input.matchingSkills.length + (importantRequirements.length + input.partialMatches.length);
    why.push(
      `Strong coverage: ${count} skill${count === 1 ? "" : "s"} matched out of ${total} assessed.`
    );
  }
  if (input.eligibility === "ELIGIBLE") why.push("Position is eligible for you to apply.");
  if (input.targetRoleHit) why.push("It is squarely in a target role.");
  if (input.preferredCompanyHit) why.push("It is at a company you prefer.");
  if (why.length === 0) why.push("Basic skill overlap with the posting.");

  return {
    overallScore: input.overallScore,
    recommendation: band,
    whyThisJobMatches: why,
    strengths,
    partialMatches: (input.partialMatches ?? []).slice(0, 8),
    missingSkills: impactful,
    importantRequirements,
    potentialConcerns: concerns,
  };
}

/** Stable fingerprint of profile/preferences for recommendation cache keying. */
export function profileFingerprint(prefs: {
  targetRoles: string[];
  preferredTech: string[];
  preferredCompanies: string[];
  excludedCompanies: string[];
  preferredLocations: string[];
  workModes: string[];
  minSalary?: number | null;
  maxSalary?: number | null;
  relocationOk: boolean;
}): string {
  return sha256(
    JSON.stringify([
      prefs.targetRoles,
      prefs.preferredTech,
      prefs.preferredCompanies,
      prefs.excludedCompanies,
      prefs.preferredLocations,
      prefs.workModes,
      prefs.minSalary ?? 0,
      prefs.maxSalary ?? 0,
      prefs.relocationOk,
    ])
  );
}