// Job Scout — run orchestration (shared by CLI, API and the in-process ticker).
//
// This is the ONLY place allowed to acquire the Scout run lock, write ScoutRun
// audit rows, update the singleton schedule bookkeeping and emit run-level
// events. Source-level discovery/classification lives in job-discovery.service.

import { prisma } from "@/database/client";
import { emit } from "@/lib/events";
import {
  acquireRunLock,
  releaseRunLock,
  getScoutSettings,
  computeNextRunAt,
  SCOUT_SETTINGS_ID,
} from "@/services/scout/settings";
import { runDiscoveryScout } from "@/services/job-discovery.service";
import { getProfile, decodeProfile } from "@/services/profile.service";
import { analyzeJob, analysisContentHash } from "@/services/jobs.service";
import { classifyEligibility } from "@/lib/eligibilityMatch";
import { createNotification } from "@/services/notifications.service";
import {
  applyDeterministicFilters,
  normalizeWorkModePref,
  type ProfileScoutPrefs,
  type WorkModePref,
} from "@/services/scout/filters";
import {
  computeRecommendation,
  profileFingerprint,
  type RecommendationBand,
} from "@/services/scout/recommendation";
import type { JobSourceCheckDto } from "@/types/api";

export type ScoutRunMode = "all" | "high_priority" | "selected";

export interface ScoutRunRequest {
  mode?: ScoutRunMode;
  sourceIds?: string[];
}

export interface ClassifiedTotals {
  new: number;
  existing: number;
  updated: number;
  closed: number;
}

export interface ScoutRunResult {
  runId: string | null;
  mode: ScoutRunMode;
  status: "completed" | "failed" | "skipped";
  newJobs: number;
  duplicatesSkipped: number;
  ignored: number;
  sourcesChecked: number;
  classified: ClassifiedTotals;
  perSource: JobSourceCheckDto[];
  pipeline?: SurvivorSummary;
  message?: string;
}

export interface SurvivorSummary {
  candidates: number;
  filtered: number;
  analyzed: number;
  cached: number;
  recommended: number;
  overBudget: number;
}

function emptyTotals(): ClassifiedTotals {
  return { new: 0, existing: 0, updated: 0, closed: 0 };
}

function fold(acc: ClassifiedTotals, p: JobSourceCheckDto): ClassifiedTotals {
  if (!p.classified) return acc;
  acc.new += p.classified.new;
  acc.existing += p.classified.existing;
  acc.updated += p.classified.updated;
  acc.closed += p.classified.closed;
  return acc;
}

/**
 * Run one Scout pass. Returns instantly "skipped" when another runner holds the
 * lock (running the same pass twice concurrently is never allowed).
 */
export async function runScout(request: ScoutRunRequest = {}): Promise<ScoutRunResult> {
  const mode: ScoutRunMode = request.mode ?? "all";

  const lock = await acquireRunLock();
  if (!lock.acquired) {
    return {
      runId: null,
      mode,
      status: "skipped",
      newJobs: 0,
      duplicatesSkipped: 0,
      ignored: 0,
      sourcesChecked: 0,
      classified: emptyTotals(),
      perSource: [],
      message: lock.reason,
    };
  }

  emit("job.scout.started", { mode, sourceIds: request.sourceIds ?? [] });

  const run = await prisma.scoutRun.create({
    data: {
      mode,
      sourceIds: request.sourceIds?.length ? JSON.stringify(request.sourceIds) : null,
      startedAt: new Date(),
    },
  });

  try {
    const report = await runDiscoveryScout({
      mode: mode === "selected" ? undefined : mode,
      sourceIds: request.sourceIds,
      runId: run.id,
    });
    const classified = report.perSource.reduce(fold, emptyTotals());

    // Deterministic filters -> (cached | analyzed) -> recommendations.
    // Budget caps fresh Ollama calls, never cached reuse.
    const settings = await getScoutSettings();
    const pipeline = await processSurvivors(settings.maxAnalysesPerRun);

    // Scheduled/any scout pass that surfaces fresh high-match work deserves an
    // in-app notification (local only; no email/SMS by default).
    const topCount = await prisma.jobScoutRecommendation.count({
      where: {
        recommendation: { in: ["STRONGLY_RECOMMENDED", "RECOMMENDED"] },
        job: { closedAt: null },
      },
    });
    if (report.newJobs > 0) {
      await createNotification({
        title: `Job Scout found ${report.newJobs} new job${report.newJobs === 1 ? "" : "s"}`,
        message:
          topCount > 0
            ? `${topCount} high-match opportunity${topCount === 1 ? "" : "s"} waiting in your Scout report.`
            : "Run the Scout report for a full breakdown.",
        type: topCount > 0 ? "IMPORTANT" : "INFO",
      });
    } else if (topCount > 0) {
      await createNotification({
        title: "Job Scout matrix refreshed",
        message: `${topCount} high-match opportunity${topCount === 1 ? "" : "s"} still open for you.`,
        type: "INFO",
      });
    }

    const finishedAt = new Date();

    await prisma.scoutRun.update({
      where: { id: run.id },
      data: {
        finishedAt,
        status: "completed",
        summaryJson: JSON.stringify({
          newJobs: report.newJobs,
          duplicatesSkipped: report.duplicatesSkipped,
          ignored: report.ignored,
          sourcesChecked: report.sourcesChecked,
          classified,
          pipeline,
        }),
        perSourceJson: JSON.stringify(report.perSource),
      },
    });

    await bumpSchedule();
    emit("job.scout.completed", {
      runId: run.id,
      newJobs: report.newJobs,
      classified,
      pipeline,
    });

    return {
      runId: run.id,
      mode,
      status: "completed",
      newJobs: report.newJobs,
      duplicatesSkipped: report.duplicatesSkipped,
      ignored: report.ignored,
      sourcesChecked: report.sourcesChecked,
      classified,
      perSource: report.perSource,
      pipeline,
    };
  } catch (e) {
    const message = (e as Error).message;
    const finishedAt = new Date();
    await prisma.scoutRun.update({
      where: { id: run.id },
      data: {
        finishedAt,
        status: "failed",
        summaryJson: JSON.stringify({ error: message }),
      },
    });
    emit("job.scout.failed", { runId: run.id, error: message });
    return {
      runId: run.id,
      mode,
      status: "failed",
      newJobs: 0,
      duplicatesSkipped: 0,
      ignored: 0,
      sourcesChecked: 0,
      classified: emptyTotals(),
      perSource: [],
      message,
    };
  } finally {
    await releaseRunLock(lock.runLockId);
  }
}

/** Application statuses that mean a job is no longer an open scout target. */
const SETTLED_APPLICATION_STATUSES = new Set([
  "READY_TO_APPLY",
  "APPLYING",
  "APPLIED",
  "REJECTED",
  "INTERVIEW",
  "OFFER",
  "WITHDRAWN",
  "SKIPPED",
]);

function safeParseArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function eligibilityWorkMode(workMode?: string | null): string | undefined {
  const wm = normalizeWorkModePref(workMode ?? "");
  if (wm === "remote") return "REMOTE";
  if (wm === "hybrid") return "HYBRID";
  if (wm === "on-site") return "ON_SITE";
  return workMode ?? undefined;
}

/**
 * Post-discovery survivor pipeline:
 *   1. deterministic filters (no AI)
 *   2. settled-application exclusion
 *   3. analysis cache check (analyzedContentHash) — identical input never
 *      re-analyzed, so unchanged jobs cost zero Ollama calls
 *   4. fresh analysis only while `budget` remains (maxAnalysesPerRun)
 *   5. deterministic recommendation persisted per (job, profileFingerprint)
 */
async function processSurvivors(
  budget: number
): Promise<SurvivorSummary> {
  const summary: SurvivorSummary = {
    candidates: 0,
    filtered: 0,
    analyzed: 0,
    cached: 0,
    recommended: 0,
    overBudget: 0,
  };

  const profile = await getProfile();
  const decoded = decodeProfile(profile ?? {});
  const prefs: ProfileScoutPrefs = {
    targetRoles: decoded.targetRoles,
    preferredTech: decoded.preferredTech,
    preferredCompanies: decoded.preferredCompanies,
    excludedCompanies: decoded.excludeCompanies,
    preferredLocations: decoded.preferredLocations,
    workModes: decoded.workModes
      .map((w: string) => normalizeWorkModePref(w))
      .filter((x: WorkModePref | undefined): x is WorkModePref => !!x),
    minSalary: profile?.minSalary ?? null,
    maxSalary: profile?.maxSalary ?? null,
    relocationOk: profile?.relocation ?? false,
  };
  const fingerprint = profileFingerprint({
    targetRoles: prefs.targetRoles,
    preferredTech: prefs.preferredTech,
    preferredCompanies: prefs.preferredCompanies,
    excludedCompanies: prefs.excludedCompanies,
    preferredLocations: prefs.preferredLocations,
    workModes: prefs.workModes,
    minSalary: prefs.minSalary,
    maxSalary: prefs.maxSalary,
    relocationOk: prefs.relocationOk,
  });

  const candidates = await prisma.job.findMany({
    where: { lastClassification: { in: ["NEW", "UPDATED"] }, closedAt: null },
    include: {
      analysis: true,
      applications: { select: { status: true } },
    },
  });
  summary.candidates = candidates.length;

  let analysesUsed = 0;

  for (const job of candidates) {
    // Settled applications are no longer "jobs for you" in scout terms.
    const settled = job.applications.some((a) =>
      SETTLED_APPLICATION_STATUSES.has(a.status)
    );

    const filter = applyDeterministicFilters(
      {
        role: job.role,
        company: job.company,
        location: job.location,
        workMode: job.workMode,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        closedAt: job.closedAt,
      },
      prefs
    );

    if (settled || !filter.accepted) {
      summary.filtered++;
      continue;
    }

    // Analysis cache: identical input => reuse stored analysis, zero Ollama cost.
    const inputHash = analysisContentHash({
      jobDescriptionRaw: job.jobDescriptionRaw,
      role: job.role,
      company: job.company,
      location: job.location,
      workMode: job.workMode,
    });
    const cached = job.analysis && job.analysis.analyzedContentHash === inputHash;

    if (!cached) {
      if (analysesUsed >= budget) {
        summary.overBudget++;
        continue;
      }
      try {
        await analyzeJob(job.id);
        analysesUsed++;
        summary.analyzed++;
      } catch {
        // No master resume / Ollama unavailable: leave for the next run.
        continue;
      }
    } else {
      summary.cached++;
    }

    const refreshed = await prisma.job.findUnique({
      where: { id: job.id },
      include: { analysis: true, applications: { select: { status: true } } },
    });
    if (!refreshed || !refreshed.analysis) continue;

    const matchResult = JSON.parse(
      refreshed.analysis.matchResult ?? "null"
    ) as {
      overallScore: number;
      matchingSkills: string[];
      partialMatches: string[];
      missingSkills: string[];
    } | null;

    const eligibility = classifyEligibility(
      {
        jobLocation: refreshed.location,
        workMode: eligibilityWorkMode(refreshed.workMode),
      },
      { baseCountry: "India", relocationOk: prefs.relocationOk }
    );

    const rec = computeRecommendation({
      overallScore: matchResult?.overallScore ?? 0,
      eligibility: eligibility.classification,
      eligibilityConfirmed: false,
      matchingSkills: matchResult?.matchingSkills ?? [],
      partialMatches: matchResult?.partialMatches ?? [],
      missingSkills: matchResult?.missingSkills ?? [],
      requiredSkills: safeParseArray(refreshed.analysis.requiredSkills),
      preferredTech: prefs.preferredTech,
      preferredCompanyHit: prefs.preferredCompanies.some(
        (c) => c.trim().length > 0 &&
          refreshed.company.toLowerCase().includes(c.trim().toLowerCase())
      ),
      targetRoleHit: prefs.targetRoles.length === 0 || eligibility.classification === "ELIGIBLE", // role handled by filters
      relocationOk: prefs.relocationOk,
      salaryMin: refreshed.salaryMin,
      salaryMax: refreshed.salaryMax,
    });

    await persistRecommendation(refreshed.id, fingerprint, inputHash, rec);
    summary.recommended++;
  }

  return summary;
}

async function persistRecommendation(
  jobId: string,
  fingerprint: string,
  jobContentHash: string,
  rec: {
    overallScore: number;
    recommendation: RecommendationBand;
    whyThisJobMatches: string[];
    strengths: string[];
    partialMatches: string[];
    missingSkills: string[];
    importantRequirements: string[];
    potentialConcerns: string[];
  }
) {
  const arrival = await prisma.jobScoutRecommendation.upsert({
    where: { jobId_profileFingerprint: { jobId, profileFingerprint: fingerprint } },
    update: {
      overallScore: rec.overallScore,
      recommendation: rec.recommendation,
      whyThisJobMatches: JSON.stringify(rec.whyThisJobMatches),
      strengths: JSON.stringify(rec.strengths),
      missingSkills: JSON.stringify(rec.missingSkills),
      partialMatches: JSON.stringify(rec.partialMatches),
      importantRequirements: JSON.stringify(rec.importantRequirements),
      potentialConcerns: JSON.stringify(rec.potentialConcerns),
      aiGenerated: false,
      jobContentHash,
      updatedAt: new Date(),
    },
    create: {
      jobId,
      profileFingerprint: fingerprint,
      jobContentHash,
      overallScore: rec.overallScore,
      recommendation: rec.recommendation,
      whyThisJobMatches: JSON.stringify(rec.whyThisJobMatches),
      strengths: JSON.stringify(rec.strengths),
      missingSkills: JSON.stringify(rec.missingSkills),
      partialMatches: JSON.stringify(rec.partialMatches),
      importantRequirements: JSON.stringify(rec.importantRequirements),
      potentialConcerns: JSON.stringify(rec.potentialConcerns),
      aiGenerated: false,
    },
  });
  void arrival;
}

/** After a run: stamp lastRunAt and roll nextRunAt forward (only when enabled). */
async function bumpSchedule(): Promise<void> {
  const settings = await getScoutSettings();
  const cadenceMs = (settings.cadenceMinutes || 1440) * 60_000;
  const now = new Date();
  await prisma.scoutSettings.update({
    where: { id: SCOUT_SETTINGS_ID },
    data: {
      lastRunAt: now,
      nextRunAt: settings.enabled ? computeNextRunAt(now, cadenceMs, now) : null,
    },
  });
}

/** Most recent runs, newest first (for the Scout page / API). */
export async function listScoutRuns(limit = 20) {
  return prisma.scoutRun.findMany({ orderBy: { createdAt: "desc" }, take: limit });
}