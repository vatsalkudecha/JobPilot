import { prisma } from "@/database/client";
import { skillGapAnalyzer } from "@/ai/skillGapAnalyzer";
import type { SkillGapResult } from "@/types/domain";

/**
 * Aggregated skill-gap analysis across all saved jobs.
 * demand = how often a REQUIRED skill across all jobs is *missing or weak*
 * in the user's skill set. We prioritize skills that are demanded but weak/missing.
 */
export async function computeSkillGaps(useLlm = true): Promise<SkillGapResult[]> {
  // Collect required skills across all analyzed jobs.
  const jobs = await prisma.job.findMany({
    include: { analysis: true, skills: { where: { kind: "REQUIRED" } } },
  });
  const jobDocs = jobs.filter((j) => j.skills.length > 0);

  // User skills with levels.
  const profile = await prisma.userProfile.findFirst();
  const userSkills = profile
    ? await prisma.userSkill.findMany({ where: { profileId: profile.id } })
    : [];

  const levelBySkill = new Map<string, string>();
  for (const us of userSkills) levelBySkill.set(us.skill.toLowerCase(), us.level);

  // Count demand.
  const demand = new Map<string, number>();
  const contextBySkill = new Map<string, string[]>();
  for (const j of jobDocs) {
    for (const s of j.skills) {
      const key = s.skill.toLowerCase();
      demand.set(key, (demand.get(key) ?? 0) + 1);
      const ctx = contextBySkill.get(key) ?? [];
      if (ctx.length < 2) {
        const role = j.role ? `(${j.role})` : "";
        if (!ctx.some((c) => c === role)) ctx.push(role);
      }
      contextBySkill.set(key, ctx);
    }
  }

  let maxDemand = 1;
  for (const v of demand.values()) maxDemand = Math.max(maxDemand, v);

  const rows: SkillGapResult[] = [];
  for (const [skillKey, count] of Array.from(demand.entries())) {
    const level = (levelBySkill.get(skillKey) ?? "Missing") as
      | "Strong"
      | "Medium"
      | "Weak"
      | "Missing";

    // We care about gaps: demanded but not Strong.
    if (level === "Strong") continue;

    const display = skillKey;
    const context = contextBySkill.get(skillKey)?.join(", ") || "";

    if (useLlm) {
      try {
        const enriched = await skillGapAnalyzer({
          skill: display,
          demandCount: count,
          maxDemand,
          currentLevel: level,
          sampleContext: context,
        });
        rows.push(enriched);
        continue;
      } catch {
        // fall through to deterministic row
      }
    }

    const demandLevel = count >= maxDemand * 0.6 ? "High" : count >= maxDemand * 0.3 ? "Medium" : "Low";
    rows.push({
      skill: display,
      demandCount: count,
      demandLevel,
      yourLevel: level,
      whyItMatters: "Appears in your target job descriptions.",
      learningPath: [],
      suggestedProjects: "",
      interviewQuestions: [],
    });
  }

  rows.sort((a, b) => {
    const rank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
    const yourRank: Record<string, number> = { Missing: 0, Weak: 1, Medium: 2, Strong: 3 };
    const da = a.demandLevel as string;
    const db = b.demandLevel as string;
    const ya = a.yourLevel as string;
    const yb = b.yourLevel as string;
    if (b.demandCount !== a.demandCount) return b.demandCount - a.demandCount;
    return (rank[da] ?? 3) - (rank[db] ?? 3) || (yourRank[ya] ?? 3) - (yourRank[yb] ?? 3);
  });

  // Persist for caching / lookup.
  await persistSkillGaps(rows);
  return rows;
}

async function persistSkillGaps(rows: SkillGapResult[]) {
  for (const r of rows) {
    await prisma.skillGap.upsert({
      where: { skill: r.skill },
      update: {
        demandCount: r.demandCount,
        demandLevel: r.demandLevel,
        yourLevel: r.yourLevel,
        whyItMatters: r.whyItMatters,
        learningPath: JSON.stringify(r.learningPath),
        suggestedProjects: r.suggestedProjects,
        interviewQuestions: JSON.stringify(r.interviewQuestions),
      },
      create: {
        skill: r.skill,
        demandCount: r.demandCount,
        demandLevel: r.demandLevel,
        yourLevel: r.yourLevel,
        whyItMatters: r.whyItMatters,
        learningPath: JSON.stringify(r.learningPath),
        suggestedProjects: r.suggestedProjects,
        interviewQuestions: JSON.stringify(r.interviewQuestions),
      },
    });
  }
}

/** Read the most recent persisted skill gaps without recomputing. */
export async function getSkillGaps(): Promise<SkillGapResult[]> {
  const rows = await prisma.skillGap.findMany({ orderBy: { demandCount: "desc" } });
  return rows.map((r) => ({
    skill: r.skill,
    demandCount: r.demandCount,
    demandLevel: r.demandLevel as SkillGapResult["demandLevel"],
    yourLevel: r.yourLevel as SkillGapResult["yourLevel"],
    whyItMatters: r.whyItMatters ?? "",
    learningPath: safeParse(r.learningPath),
    suggestedProjects: r.suggestedProjects ?? "",
    interviewQuestions: safeParse(r.interviewQuestions),
    frequency: r.frequency ?? undefined,
    matchingJobCount: r.matchingJobCount ?? undefined,
    missingJobCount: r.missingJobCount ?? undefined,
    important: r.important ?? undefined,
  }));
}

// ==================================================================
// Job Scout skill intelligence — scoped to RECOMMENDED jobs only.
// ==================================================================

interface ScoutSkillMarker {
  frequency: number;
  matchingJobCount: number;
  missingJobCount: number;
  important: boolean;
}

/**
 * Aggregate REQUIRED/PREFERRED/PRESENT skills across the jobs the Scout is
 * currently recommending (any persisted recommendation that is not
 * NOT_RECOMMENDED). Produces honest market numbers:
 *   - frequency        : share of relevant jobs listing the skill
 *   - matchingJobCount : relevant jobs where the skill is matched (PRESENT)
 *   - missingJobCount  : relevant jobs REQUIRING it where you are Missing/Weak
 *   - important        : required in a meaningful share of relevant jobs
 * Enrichment (why-it-matters, learning path) uses the LLM only when asked;
 * scheduled scans should call with useLlm=false.
 */
export async function computeScoutSkillGaps(useLlm = true): Promise<SkillGapResult[]> {
  const recs = await prisma.jobScoutRecommendation.findMany({
    where: { recommendation: { not: "NOT_RECOMMENDED" } },
    select: { jobId: true },
  });
  const ids = recs.map((r) => r.jobId);
  if (ids.length === 0) return [];

  const jobs = await prisma.job.findMany({
    where: { id: { in: ids }, closedAt: null },
    include: { skills: true },
  });
  const relevantCount = jobs.length || 1;

  const profile = await prisma.userProfile.findFirst();
  const userSkills = profile
    ? await prisma.userSkill.findMany({ where: { profileId: profile.id } })
    : [];
  const userLevel = new Map(userSkills.map((us) => [us.skill.toLowerCase(), us.level]));

  const listing = new Map<string, number>();
  const matched = new Map<string, number>();
  const missing = new Map<string, number>();
  const contexts = new Map<string, string[]>();

  for (const j of jobs) {
    const pair = j.role ? `(${j.role})` : "";
    for (const s of j.skills) {
      const key = s.skill.toLowerCase();
      listing.set(key, (listing.get(key) ?? 0) + 1);
      if (s.kind === "PRESENT") matched.set(key, (matched.get(key) ?? 0) + 1);
      if (s.kind === "REQUIRED") {
        const lvl = userLevel.get(key);
        if (!lvl || lvl === "Missing" || lvl === "Weak") {
          missing.set(key, (missing.get(key) ?? 0) + 1);
        }
        const ctx = contexts.get(key) ?? [];
        if (ctx.length < 2 && !ctx.includes(pair)) ctx.push(pair);
        contexts.set(key, ctx);
      }
    }
  }

  let maxDemand = 1;
  for (const v of listing.values()) maxDemand = Math.max(maxDemand, v);

  const rows: SkillGapResult[] = [];
  for (const [key, count] of Array.from(listing.entries())) {
    const matchingCount = matched.get(key) ?? 0;
    const missingCount = missing.get(key) ?? 0;
    const frequency = Number((count / relevantCount).toFixed(2));
    const important = missingCount >= Math.round(relevantCount * 0.2) || frequency >= 0.5;
    // Only meaningful gaps deserve the "top gaps" list: important OR missing.
    if (!important && missingCount === 0) continue;

    const level = (userLevel.get(key) ?? "Missing") as
      | "Strong"
      | "Medium"
      | "Weak"
      | "Missing";
    if (level === "Strong") continue;

    const marker: ScoutSkillMarker = {
      frequency,
      matchingJobCount: matchingCount,
      missingJobCount: missingCount,
      important,
    };
    const base: SkillGapResult = {
      skill: key,
      demandCount: count,
      demandLevel: count >= maxDemand * 0.6 ? "High" : count >= maxDemand * 0.3 ? "Medium" : "Low",
      yourLevel: level,
      whyItMatters: "Required in a meaningful share of your recommended jobs.",
      learningPath: [],
      suggestedProjects: "",
      interviewQuestions: [],
      ...marker,
    };

    if (useLlm) {
      try {
        const enriched = await skillGapAnalyzer({
          skill: key,
          demandCount: count,
          maxDemand,
          currentLevel: level,
          sampleContext: contexts.get(key)?.join(", ") ?? "",
        });
        rows.push({ ...enriched, ...marker } as SkillGapResult);
        continue;
      } catch {
        // deterministic fallback below
      }
    }
    rows.push(base);
  }

  rows.sort((a, b) => {
    const mb = (b.missingJobCount ?? 0) - (a.missingJobCount ?? 0);
    if (mb !== 0) return mb;
    if (b.demandCount !== a.demandCount) return b.demandCount - a.demandCount;
    return (b.frequency ?? 0) - (a.frequency ?? 0);
  });

  for (const r of rows) {
    await prisma.skillGap.upsert({
      where: { skill: r.skill },
      update: {
        demandCount: r.demandCount,
        demandLevel: r.demandLevel,
        yourLevel: r.yourLevel,
        whyItMatters: r.whyItMatters,
        learningPath: JSON.stringify(r.learningPath),
        suggestedProjects: r.suggestedProjects,
        interviewQuestions: JSON.stringify(r.interviewQuestions),
        frequency: r.frequency ?? null,
        matchingJobCount: r.matchingJobCount ?? null,
        missingJobCount: r.missingJobCount ?? null,
        important: r.important ?? null,
      },
      create: {
        skill: r.skill,
        demandCount: r.demandCount,
        demandLevel: r.demandLevel,
        yourLevel: r.yourLevel,
        whyItMatters: r.whyItMatters,
        learningPath: JSON.stringify(r.learningPath),
        suggestedProjects: r.suggestedProjects,
        interviewQuestions: JSON.stringify(r.interviewQuestions),
        frequency: r.frequency ?? null,
        matchingJobCount: r.matchingJobCount ?? null,
        missingJobCount: r.missingJobCount ?? null,
        important: r.important ?? null,
      },
    });
  }

  return rows;
}

function safeParse(s: string | null): string[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
