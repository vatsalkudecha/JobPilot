import { prisma } from "@/database/client";
import { startOfWeek, startOfMonth, startOfDay } from "date-fns";
import { classifyLocation, type LocationBucket } from "@/lib/locationMatch";
import { isEligibility, type Eligibility } from "@/types/domain";

/**
 * Dashboard analytics. All metrics are computed from the local database.
 */

export interface ScoutMetrics {
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  /** Open jobs with a STRONGLY_RECOMMENDED/RECOMMENDED recommendation. */
  jobsForYouToday: number;
  /** NEW/UPDATED jobs seen today by an incremental scout scan. */
  newJobsToday: number;
  updatedToday: number;
  closedToday: number;
  /** Meaningful (important or missing-in-high-share) skill gaps. */
  skillGaps: number;
}

export interface DashboardMetrics {
  totalJobs: number;
  applications: number;
  applied: number;
  applicationsThisWeek: number;
  applicationsThisMonth: number;
  interviews: number;
  offers: number;
  rejections: number;
  pending: number;
  applicationRate: number;
  interviewRate: number;
  offerRate: number;
  averageMatchScore: number;
  averageDaysToResponse: number;
  topCompanies: { name: string; count: number }[];
  topPortals: { name: string; count: number }[];
  byStatus: { status: string; count: number }[];
  scout: ScoutMetrics;
}

export async function getDashboardMetrics(): Promise<DashboardMetrics> {
  const now = new Date();
  const wk = startOfWeek(now);
  const mo = startOfMonth(now);

  const [jobs, apps, appliedThisWeek, appliedThisMonth, byStatus, matchScores, appliedApps] =
    await Promise.all([
      prisma.job.count(),
      prisma.application.count(),
      prisma.application.count({ where: { status: "APPLIED", dateApplied: { gte: wk } } }),
      prisma.application.count({ where: { status: "APPLIED", dateApplied: { gte: mo } } }),
      prisma.application.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.application.findMany({ where: { matchScore: { not: null } }, select: { matchScore: true } }),
      prisma.application.findMany({
        where: { status: "APPLIED" },
        select: { dateApplied: true },
        orderBy: { dateApplied: "desc" },
      }),
    ]);

  const count = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
  const applied = count("APPLIED");
  const interviews = count("INTERVIEW");
  const offers = count("OFFER");
  const rejections = count("REJECTED");
  const pending =
    count("DISCOVERED") +
    count("ANALYZING") +
    count("MATCHED") +
    count("RESUME_READY") +
    count("REVIEW_REQUIRED") +
    count("READY_TO_APPLY") +
    count("APPLYING");

  const avgMatch =
    matchScores.length === 0
      ? 0
      : Math.round(
          matchScores.reduce((s, a) => s + (a.matchScore ?? 0), 0) / matchScores.length
        );

  const avgDays = await computeAvgDaysToResponse();

  const [topCompanies, topPortals] = await Promise.all([
    prisma.application.groupBy({
      by: ["jobId"],
      _count: { _all: true },
    }),
    prisma.application.groupBy({ by: ["portal"], _count: { _all: true } }),
  ]);

  const companyRows = await Promise.all(
    topCompanies
      .sort((a, b) => (b._count._all ?? 0) - (a._count._all ?? 0))
      .slice(0, 8)
      .map(async (r) => {
        const job = await prisma.job.findUnique({ where: { id: r.jobId }, select: { company: true } });
        return { name: job?.company ?? "Unknown", count: r._count._all ?? 0 };
      })
  );

  return {
    totalJobs: jobs,
    applications: apps,
    applied,
    applicationsThisWeek: appliedThisWeek,
    applicationsThisMonth: appliedThisMonth,
    interviews,
    offers,
    rejections,
    pending,
    applicationRate: apps === 0 ? 0 : Math.round((applied / apps) * 100),
    interviewRate: applied === 0 ? 0 : Math.round((interviews / applied) * 100),
    offerRate: applied === 0 ? 0 : Math.round((offers / applied) * 100),
    averageMatchScore: avgMatch,
    averageDaysToResponse: avgDays,
    topCompanies: companyRows,
    topPortals: topPortals
      .filter((p) => p.portal)
      .map((p) => ({ name: p.portal!, count: p._count._all ?? 0 }))
      .sort((a, b) => b.count - a.count),
    byStatus: byStatus.map((b) => ({ status: b.status, count: b._count._all ?? 0 })),
    scout: await getScoutMetrics(),
  };
}

/** Job Scout headline numbers for the dashboard (historical snapshots intact). */
export async function getScoutMetrics(): Promise<ScoutMetrics> {
  const dayStart = startOfDay(new Date());

  const [settings, topMatches, classifiedToday, closedToday, gaps] = await Promise.all([
    prisma.scoutSettings.findUnique({ where: { id: "scout" } }),
    prisma.jobScoutRecommendation.count({
      where: {
        recommendation: { in: ["STRONGLY_RECOMMENDED", "RECOMMENDED"] },
        job: { closedAt: null },
      },
    }),
    prisma.job.groupBy({
      by: ["lastClassification"],
      where: { lastCheckedAt: { gte: dayStart } },
      _count: { _all: true },
    }),
    prisma.job.count({ where: { lastClassification: "CLOSED", lastCheckedAt: { gte: dayStart } } }),
    prisma.skillGap.count({ where: { important: true } }),
  ]);

  const classified = (c: string) =>
    classifiedToday.find((r) => r.lastClassification === c)?._count._all ?? 0;

  return {
    enabled: settings?.enabled ?? false,
    lastRunAt: settings?.lastRunAt?.toISOString() ?? null,
    nextRunAt: settings?.nextRunAt?.toISOString() ?? null,
    jobsForYouToday: topMatches,
    newJobsToday: classified("NEW"),
    updatedToday: classified("UPDATED"),
    closedToday,
    skillGaps: gaps,
  };
}

async function computeAvgDaysToResponse(): Promise<number> {
  const apps = await prisma.application.findMany({
    where: { status: { in: ["INTERVIEW", "OFFER", "REJECTED"] } },
    include: { events: { orderBy: { createdAt: "asc" } } },
  });
  let totalDays = 0;
  let total = 0;
  for (const a of apps) {
    const appliedEvt = a.events.find((e) => e.type === "APPLIED");
    const responseEvt = a.events.find((e) =>
      ["INTERVIEW", "OFFER", "REJECTED"].includes(e.type)
    );
    if (!appliedEvt || !responseEvt) continue;
    const days =
      (responseEvt.createdAt.getTime() - appliedEvt.createdAt.getTime()) /
      (1000 * 60 * 60 * 24);
    totalDays += days;
    total++;
  }
  return total === 0 ? 0 : Math.round(totalDays / total);
}

/** Recent applications joined with job info, for tables. */
export async function listApplications(params: {
  status?: string;
  portal?: string;
  company?: string;
  q?: string;
}) {
  const where: Record<string, unknown> = {};
  if (params.status) where.status = params.status;

  const jobsFilter: Record<string, unknown> = {};
  if (params.portal) where.portal = params.portal;
  if (params.company) jobsFilter.company = { contains: params.company };
  if (params.q) {
    jobsFilter.OR = [
      { company: { contains: params.q } },
      { role: { contains: params.q } },
      { location: { contains: params.q } },
    ];
  }
  if (Object.keys(jobsFilter).length) where.job = jobsFilter;

  return prisma.application.findMany({
    where,
    include: {
      job: true,
      resumeVersion: true,
      events: { orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

/** All jobs for the Jobs section. */
export async function listJobs(
  params: { status?: string; q?: string; location?: string; eligibility?: string } = {}
) {
  const where: Record<string, unknown> = {};
  if (params.status) where.status = params.status;
  if (params.q) {
    where.OR = [
      { company: { contains: params.q } },
      { role: { contains: params.q } },
      { location: { contains: params.q } },
    ];
  }

  const jobs = await prisma.job.findMany({
    where,
    include: { analysis: true, applications: true },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  let result = jobs;

  if (params.eligibility) {
    const e = params.eligibility.toUpperCase();
    if (isEligibility(e)) {
      result = result.filter((j) => j.analysis?.locationEligibility === e);
    }
  }

  if (params.location) {
    const bucket = params.location as LocationBucket;
    result = result.filter((j) =>
      classifyLocation(j.location, j.workMode).buckets.includes(bucket)
    );
  }

  return result;
}
