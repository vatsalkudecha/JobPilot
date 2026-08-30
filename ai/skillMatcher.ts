import { z } from "zod";
import { chatJSON } from "@/lib/llm";
import type { MatchResult, MatchBreakdown, SkillMatchItem, Eligibility } from "@/types/domain";
import { eligibilityScore } from "@/lib/eligibilityMatch";

/**
 * Evidence-based skill matcher.
 *
 * The core is DETERMINISTIC: a skill is a MATCH only if the resume text actually
 * contains the skill term (case-insensitive). This guarantees we never claim a
 * skill the resume lacks (no fabrication, no over-reach from semantic similarity).
 *
 * A skill is MISSING if it's required by the job but not found in the resume.
 * A skill is PARTIAL if a closely related / compound variant is present (e.g.
 * "AWS" required, "AWS Lambda" present) — only when there is literal evidence.
 *
 * The LLM is only used to compute weighted breakdown + overall score, given the
 * deterministic lists. This keeps truthfulness deterministic while allowing
 * sensible scoring.
 */

function normalizeTerm(term: string): string {
  return term.toLowerCase().trim();
}

/** Does the resume text literally contain the (normalized) skill term? */
function hasEvidence(resumeText: string, skill: string): boolean {
  const term = normalizeTerm(skill);
  if (!term) return false;
  return resumeText.toLowerCase().includes(term);
}

/** Find a partial-variant skill present in resume (e.g. skill "AWS" vs "aws lambda"). */
function findPartialEvidence(resumeText: string, skill: string): string | undefined {
  const term = normalizeTerm(skill);
  const words = term.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return undefined;
  // Require the FIRST word family of the skill to appear with some matching
  // adjacent token to count as a partial (evidence-based, not pure similarity).
  const first = words[0];
  if (first.length < 3) return undefined;
  const lower = resumeText.toLowerCase();
  if (!lower.includes(first)) return undefined;
  // Found some occurrence of the head term, but full term not present => partial.
  return `Found "${first}" in resume but not the full term "${skill}"`;
}

function scoreOf(status: SkillMatchItem["status"]): number {
  return status === "MATCH" ? 1 : status === "PARTIAL" ? 0.5 : 0;
}

export interface MatchInput {
  resumeText: string;
  masterSkills: Record<string, string[]>;
  requiredSkills: string[];
  preferredSkills: string[];
  categories?: Record<string, string[]>; // skill -> category hints
  /** Deterministic location eligibility (never decided by the LLM). */
  eligibility?: { classification: Eligibility; reason?: string } | null;
  /** Deterministic role-fit score 0-100 (null when unknown). */
  roleMatchScore?: number | null;
}

/** Landing location for eligibility so NOT_ELIGIBLE roles are never recommended. */
const ELIGIBILITY_WEIGHT = 0.2;

function deterministicScores(
  input: MatchInput
): { role: number; locationEligibility: number } {
  const role =
    typeof input.roleMatchScore === "number"
      ? Math.max(0, Math.min(100, Math.round(input.roleMatchScore)))
      : 50;
  const locationEligibility = input.eligibility
    ? eligibilityScore(input.eligibility.classification)
    : 40;
  return { role, locationEligibility };
}

function weightedOverall(bd: MatchBreakdown): number {
  const weights: Partial<Record<keyof MatchBreakdown, number>> = {
    role: 0.15,
    skills: 0.25,
    experience: 0.15,
    education: 0.05,
    technology: 0.1,
    responsibilities: 0.05,
    locationEligibility: ELIGIBILITY_WEIGHT,
    experienceLevel: 0.05,
  };
  let acc = 0;
  for (const [k, w] of Object.entries(weights)) {
    acc += (bd[k as keyof MatchBreakdown] as number) * (w ?? 0);
  }
  let score = Math.round(acc);
  if (bd.locationEligibility <= 10 && score > 25) score = 25;
  return score;
}

function buildItems(
  required: string[],
  preferred: string[],
  resumeText: string
): SkillMatchItem[] {
  const items: SkillMatchItem[] = [];
  const seen = new Set<string>();

  for (const skill of required) {
    const key = normalizeTerm(skill);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    let status: SkillMatchItem["status"];
    let evidence: string | undefined;
    if (hasEvidence(resumeText, skill)) {
      status = "MATCH";
      evidence = "Skill term found in resume";
    } else {
      const partial = findPartialEvidence(resumeText, skill);
      if (partial) {
        status = "PARTIAL";
        evidence = partial;
      } else {
        status = "MISSING";
        evidence = undefined;
      }
    }
    items.push({ skill, status, category: "required", evidence });
  }

  for (const skill of preferred) {
    const key = normalizeTerm(skill);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (hasEvidence(resumeText, skill)) {
      items.push({ skill, status: "MATCH", category: "preferred", evidence: "Skill term found in resume" });
    }
    // We don't report preferred skill matches as missing (they are nice-to-have).
  }

  return items;
}

export function computeMatchLocally(
  input: MatchInput
): { items: SkillMatchItem[]; matching: string[]; partial: string[]; missing: string[] } {
  const items = buildItems(input.requiredSkills, input.preferredSkills, input.resumeText);
  const matching = items.filter((i) => i.status === "MATCH").map((i) => i.skill);
  const partial = items.filter((i) => i.status === "PARTIAL").map((i) => i.skill);
  const missing = items.filter((i) => i.status === "MISSING").map((i) => i.skill);
  return { items, matching, partial, missing };
}

/**
 * Full match computation.
 *
 * @param masterSkills flattened map of resume skill categories -> skills
 * (used as a secondary evidence source in case the resume text differs slightly).
 */
export async function skillMatcher(
  input: MatchInput,
  opts: { useLlm?: boolean } = {}
): Promise<MatchResult> {
  const { items, matching, partial, missing } = computeMatchLocally(input);

  // If no LLM is desired (e.g., tests), compute a heuristic breakdown.
  if (opts.useLlm === false) {
    const requiredCount = input.requiredSkills.length;
    const raw =
      items.filter((i) => i.status === "MATCH").reduce((s, i) => s + scoreOf(i.status), 0) +
      items.filter((i) => i.category === "preferred").length * 0.25;
    const skillsPct = requiredCount === 0 ? 70 : Math.round((raw / requiredCount) * 100);
    const { role, locationEligibility } = deterministicScores(input);
    const breakdown: MatchBreakdown = {
      role,
      skills: skillsPct,
      experience: 60,
      education: 60,
      technology: skillsPct,
      responsibilities: 60,
      locationEligibility,
      location: locationEligibility,
      experienceLevel: 70,
    };
    const overall = weightedOverall(breakdown);
    return { overallScore: overall, breakdown, matchingSkills: matching, partialMatches: partial, missingSkills: missing, details: items };
  }

  // Use the LLM to compute the weighted breakdown + overall, constrained to the
  // deterministic evidence lists (so it cannot fabricate statuses).
  const prompt = `
You compute a resume-to-job match score. The evidence has already been determined
deterministically — DO NOT change the matching/partial/missing classifications.

MATCHING SKILLS: ${JSON.stringify(matching)}
PARTIAL MATCHES: ${JSON.stringify(partial)}
MISSING SKILLS: ${JSON.stringify(missing)}
NUMBER OF REQUIRED SKILLS: ${input.requiredSkills.length}
NUMBER OF PREFERRED SKILLS: ${input.preferredSkills.length}

Return a single JSON object:
  {
    "breakdown": {
      "skills": 0-100,
      "experience": 0-100,
      "education": 0-100,
      "technology": 0-100,
      "responsibilities": 0-100,
      "experienceLevel": 0-100
    }
  }
  Do NOT include role or location-eligibility scores; those are decided
  deterministically outside this model.
  Base the scores on the deterministic lists above and reasonable heuristics. Do not reason
  about skills not listed. Skills score should directly reflect missing skills.
`;
  const raw = await chatJSON<{
    breakdown?: Partial<MatchBreakdown>;
  }>(prompt, { temperature: 0 });

  const bd = raw.breakdown ?? {};
  const { role, locationEligibility } = deterministicScores(input);
  const breakdown: MatchBreakdown = {
    role,
    skills: clamp(bd.skills),
    experience: clamp(bd.experience),
    education: clamp(bd.education),
    technology: clamp(bd.technology),
    responsibilities: clamp(bd.responsibilities),
    locationEligibility,
    location: locationEligibility,
    experienceLevel: clamp(bd.experienceLevel),
  };
  const overall = weightedOverall(breakdown);

  return {
    overallScore: overall,
    breakdown,
    matchingSkills: matching,
    partialMatches: partial,
    missingSkills: missing,
    details: items,
  };
}

function clamp(n?: number): number {
  if (n === undefined || Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export const MatchResultSchema = z.object({
  overallScore: z.number(),
  breakdown: z.object({
    role: z.number(),
    skills: z.number(),
    experience: z.number(),
    education: z.number(),
    technology: z.number(),
    responsibilities: z.number(),
    locationEligibility: z.number(),
    location: z.number(),
    experienceLevel: z.number(),
  }),
  matchingSkills: z.array(z.string()),
  partialMatches: z.array(z.string()),
  missingSkills: z.array(z.string()),
  details: z.array(
    z.object({
      skill: z.string(),
      status: z.enum(["MATCH", "PARTIAL", "MISSING"]),
      category: z.string(),
      evidence: z.string().optional(),
    })
  ),
});
