// Job collection — turn discovered/pending jobs into candidate Applications.
//
// This is the bridge between discovery (ingested Jobs) and the application
// workflow. It runs the existing, gated pipeline (analyzeJob -> tailored
// resume -> REVIEW_REQUIRED) for a batch of jobs, with controlled concurrency.
//
// Guarantees:
//   - A job that already has an Application is never re-processed (EXISTS).
//   - NOT_ELIGIBLE jobs never enter the workflow (runFullAnalysis SKIPs them).
//   - No job is ever auto-submitted; applications stop at REVIEW_REQUIRED and
//     the user must review + approve (eligibility gating still applies).
//   - AI is only invoked on the human-selected / eligible "new" set.

import { prisma } from "@/database/client";
import { emit } from "@/lib/events";
import { runFullAnalysis } from "@/services/workflow.service";
import { mapLimit } from "@/services/job-discovery.service";

export interface CollectJobResult {
  jobId: string;
  ok: boolean;
  status: "COLLECTED" | "EXISTS" | "ERROR";
  applicationId?: string | null;
  error?: string | null;
}

export interface CollectSummary {
  collected: number;
  already: number;
  failed: number;
  results: CollectJobResult[];
}

/**
 * Batch-collect a set of job ids into candidate Applications.
 * Result order follows the input jobIds order. Existing applications are
 * reported (EXISTS) but never re-run; each pending job runs through
 * runFullAnalysis under a small concurrency limit.
 */
export async function collectJobs(
  jobIds: string[],
  opts: { concurrency?: number } = {}
): Promise<CollectSummary> {
  const ids = [...new Set(jobIds.filter(Boolean))];
  if (ids.length === 0) {
    return { collected: 0, already: 0, failed: 0, results: [] };
  }

  emit("job.collection.started", { jobIds: ids });

  const jobs = await prisma.job.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  const existing = await prisma.application.findMany({
    where: { jobId: { in: ids } },
    select: { jobId: true },
  });
  const hasApp = new Set(existing.map((e) => e.jobId));

  const pendingIds = jobs.map((j) => j.id).filter((id) => !hasApp.has(id));

  const perJob = await mapLimit(
    pendingIds,
    opts.concurrency ?? 2,
    async (jobId): Promise<CollectJobResult> => {
      try {
        const res = await runFullAnalysis(jobId);
        emit("job.collected", {
          jobId,
          applicationId: res.application?.id ?? null,
        });
        return {
          jobId,
          ok: true,
          status: "COLLECTED",
          applicationId: res.application?.id ?? null,
          error: null,
        };
      } catch (e) {
        return {
          jobId,
          ok: false,
          status: "ERROR",
          applicationId: null,
          error: (e as Error).message,
        };
      }
    }
  );

  const byId = new Map<string, CollectJobResult>();
  for (const j of jobs) {
    if (hasApp.has(j.id)) {
      byId.set(j.id, { jobId: j.id, ok: true, status: "EXISTS", applicationId: null, error: null });
    }
  }
  for (const r of perJob) byId.set(r.jobId, r);

  const results = ids.map(
    (id) =>
      byId.get(id) ?? {
        jobId: id,
        ok: false,
        status: "ERROR" as const,
        applicationId: null,
        error: "Job not found",
      }
  );

  const summary: CollectSummary = {
    collected: results.filter((r) => r.status === "COLLECTED").length,
    already: results.filter((r) => r.status === "EXISTS").length,
    failed: results.filter((r) => r.status === "ERROR").length,
    results,
  };

  emit("job.collection.completed", summary);
  return summary;
}

/**
 * Ids of jobs that should be collected next: no existing Application and (if
 * analyzed) not NOT_ELIGIBLE. Un-analyzed jobs are included — analysis is what
 * establishes eligibility, and runFullAnalysis blocks NOT_ELIGIBLE safely.
 */
export async function listCollectableJobIds(): Promise<string[]> {
  const withoutApp = await prisma.job.findMany({
    where: { applications: { none: {} }, closedAt: null },
    select: { id: true },
  });
  const ids = withoutApp.map((j) => j.id);
  if (ids.length === 0) return ids;

  const blocked = await prisma.job.findMany({
    where: {
      id: { in: ids },
      analysis: { locationEligibility: "NOT_ELIGIBLE" },
    },
    select: { id: true },
  });
  const blockedIds = new Set(blocked.map((b) => b.id));
  return ids.filter((id) => !blockedIds.has(id));
}