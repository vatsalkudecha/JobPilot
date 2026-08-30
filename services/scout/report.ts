// Daily Scout report builder. Persists one ScoutReport snapshot per running
// ScoutRun; historical reports remain stable independent of later re-analysis.

import { prisma } from "@/database/client";
import { classifyEligibility } from "@/lib/eligibilityMatch";
import { computeScoutSkillGaps } from "@/services/skills.service";
import {
  RECOMMENDATION_ORDER,
  type RecommendationBand,
} from "@/services/scout/recommendation";

export interface ScoutOpportunityDto {
  jobId: string;
  company: string;
  role: string;
  location: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  jobUrl: string | null;
  recommendation: RecommendationBand;
  overallScore: number;
  whyThisJobMatches: string[];
  strengths: string[];
  missingSkills: string[];
  potentialConcerns: string[];
  eligibility: string;
}

export interface ScoutReportDto {
  runId: string;
  generatedAt: string;
  periodLabel: string;
  summary: Record<string, unknown>;
  opportunities: ScoutOpportunityDto[];
  topGaps: Array<Record<string, unknown>>;
}

function periodLabel(date: Date): string {
  const d = date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return `JOB SCOUT — ${d.toUpperCase().replace(/,/g, "")}`;
}

function safeParseArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function toEligibilityWorkMode(workMode?: string | null): string | undefined {
  const v = (workMode ?? "").toLowerCase();
  if (v.includes("remote")) return "REMOTE";
  if (v.includes("hybrid")) return "HYBRID";
  if (v.includes("on-site") || v.includes("onsite")) return "ON_SITE";
  return workMode ?? undefined;
}

const BAND_RANK = new Map(RECOMMENDATION_ORDER.map((b, i) => [b, i]));

/**
 * Build (and persist) the report for a completed run. Skill-gap enrichment is
 * LLM-assisted only when `withLlm` is set — scheduled scans default to cheap.
 */
export async function buildScoutReport(
  runId: string,
  opts: { withLlm?: boolean } = {}
): Promise<ScoutReportDto> {
  const run = await prisma.scoutRun.findUnique({ where: { id: runId } });
  if (!run) throw new Error("Scout run not found");
  if (run.status !== "completed") {
    throw new Error(
      run.status === "failed" ? "Scout run failed; no report." : "Scout run is still running."
    );
  }

  const summary = run.summaryJson
    ? (JSON.parse(run.summaryJson) as Record<string, unknown>)
    : {};

  const recs = await prisma.jobScoutRecommendation.findMany({
    where: { recommendation: { not: "NOT_RECOMMENDED" } },
    orderBy: { overallScore: "desc" },
    include: { job: true },
  });
  recs.sort(
    (a, b) =>
      (BAND_RANK.get(a.recommendation as RecommendationBand) ?? 3) -
      (BAND_RANK.get(b.recommendation as RecommendationBand) ?? 3)
  );

  const opportunities: ScoutOpportunityDto[] = recs.map((r) => {
    const e = classifyEligibility(
      {
        jobLocation: r.job.location,
        workMode: toEligibilityWorkMode(r.job.workMode),
      },
      { baseCountry: "India" }
    );
    return {
      jobId: r.jobId,
      company: r.job.company,
      role: r.job.role,
      location: r.job.location,
      workMode: r.job.workMode,
      salaryMin: r.job.salaryMin,
      salaryMax: r.job.salaryMax,
      jobUrl: r.job.jobUrl,
      recommendation: r.recommendation as RecommendationBand,
      overallScore: r.overallScore ?? 0,
      whyThisJobMatches: safeParseArray(r.whyThisJobMatches),
      strengths: safeParseArray(r.strengths),
      missingSkills: safeParseArray(r.missingSkills),
      potentialConcerns: safeParseArray(r.potentialConcerns),
      eligibility: e.classification,
    };
  });

  const topGaps = (await computeScoutSkillGaps(opts.withLlm ?? false)).map(
    ({ skill, demandCount, demandLevel, yourLevel, frequency, missingJobCount, matchingJobCount, important, whyItMatters }) => ({
      skill,
      demandCount,
      demandLevel,
      yourLevel,
      frequency,
      missingJobCount,
      matchingJobCount,
      important,
      whyItMatters,
    })
  );

  const generatedAt = new Date();
  await prisma.scoutReport.upsert({
    where: { runId },
    update: {
      generatedAt,
      summaryJson: JSON.stringify(summary),
      opportunitiesJson: JSON.stringify(opportunities),
      topGapsJson: JSON.stringify(topGaps),
    },
    create: {
      runId,
      generatedAt,
      periodLabel: periodLabel(generatedAt),
      summaryJson: JSON.stringify(summary),
      opportunitiesJson: JSON.stringify(opportunities),
      topGapsJson: JSON.stringify(topGaps),
    },
  });

  return {
    runId,
    generatedAt: generatedAt.toISOString(),
    periodLabel: periodLabel(generatedAt),
    summary,
    opportunities,
    topGaps,
  };
}

export async function latestScoutReport(): Promise<ScoutReportDto | null> {
  const row = await prisma.scoutReport.findFirst({
    orderBy: { generatedAt: "desc" },
  });
  if (!row) return null;
  return {
    runId: row.runId,
    generatedAt: row.generatedAt.toISOString(),
    periodLabel: row.periodLabel,
    summary: JSON.parse(row.summaryJson),
    opportunities: JSON.parse(row.opportunitiesJson),
    topGaps: JSON.parse(row.topGapsJson),
  };
}