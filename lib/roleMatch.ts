// Semantic role matching for job filtering.
//
// Deterministic, token-based: a candidate role matches a target role when every
// significant token of the (normalized) target appears in the candidate. Seniority
// and level tokens ("Senior", "II", "L5"...) are ignored, and common abbreviations
// ("SDE", "SWE", "Fullstack") are expanded. Never guesses beyond evidence.

const SENIORITY_TOKENS = new Set([
  "senior", "sr", "junior", "jr", "staff", "lead", "principal", "intern",
  "internship", "entry", "mid", "associate", "graduate", "trainee", "apprentice",
  "i", "ii", "iii", "iv", "v", "vi",
]);

const TOKEN_ALIASES: Record<string, string> = {
  sde: "software development engineer",
  swe: "software engineer",
  sdet: "software development engineer in test",
  qa: "quality assurance engineer",
  qae: "quality assurance engineer",
  ui: "user interface",
  ux: "user experience",
  fe: "front end",
  be: "back end",
  fullstack: "full stack",
};

function normalizeRole(role: string): string {
  let out = role.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const [alias, phrase] of Object.entries(TOKEN_ALIASES)) {
    out = out.replace(new RegExp(`\\b${alias}\\b`, "g"), ` ${phrase} `);
  }
  return out.replace(/\s+/g, " ").trim();
}

function tokenSet(role: string): Set<string> {
  const normalized = normalizeRole(role);
  const tokens = normalized.split(" ").filter(Boolean).filter((t) => {
    if (SENIORITY_TOKENS.has(t)) return false;
    if (t.startsWith("l") && /^l\d+$/.test(t)) return false;
    if (t.startsWith("sde") && /^sde-?\d*$/.test(t)) return false;
    return true;
  });
  return new Set(tokens);
}

/**
 * True when `role` semantically matches the single target `targetRole`.
 * Example: "Software Development Engineer II" matches "Software Engineer".
 */
export function roleMatches(role: string, targetRole: string): boolean {
  const target = tokenSet(targetRole);
  if (target.size === 0) return false;
  const candidate = tokenSet(role);
  if (candidate.size === 0) return false;
  for (const t of target) {
    if (!candidate.has(t)) return false;
  }
  return true;
}

export interface RoleMatchResult {
  matched: boolean;
  target?: string;
}

/** Find the first entry in `targets` that semantically matches `role`. */
export function findMatchingTargetRole(
  role: string,
  targets: string[]
): RoleMatchResult {
  for (const target of targets) {
    if (roleMatches(role, target)) return { matched: true, target };
  }
  return { matched: false };
}

/**
 * A 0-100 role-fit score for match scoring. Strong match on a known target role
 * scores high; weaker token overlap scores lower; no evidence is neutral-low.
 */
export function scoreRoleMatch(role: string, targets: string[]): number {
  if (targets.length === 0) return 50;
  const exact = findMatchingTargetRole(role, targets);
  if (exact.matched) return 90;

  const cand = tokenSet(role);
  if (cand.size === 0) return 30;
  let best = 0;
  for (const target of targets) {
    const t = tokenSet(target);
    if (t.size === 0) continue;
    let overlap = 0;
    for (const tok of t) if (cand.has(tok)) overlap++;
    const ratio = overlap / t.size;
    best = Math.max(best, ratio);
  }
  const score = Math.round(best * 60) + 20; // 20-80 for partial overlap
  return Math.max(25, Math.min(80, score));
}

export const DEFAULT_TARGET_ROLES = [
  "Backend Engineer",
  "Backend Developer",
  "Software Engineer",
  "Software Developer",
  "Full Stack Engineer",
  "Full Stack Developer",
  "Software Development Engineer",
  "SDE",
];