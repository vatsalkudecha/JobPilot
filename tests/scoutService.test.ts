import { describe, it, expect, vi, beforeEach } from "vitest";

// Offline Scout run orchestration tests. Every dependency except the pure
// helpers (classifyEligibility, decodeProfile, analysisContentHash, the
// deterministic filters/recommendation engine and sha256) is mocked, which lets
// us assert the run lock, the audit trail, the cache-reuse rule and the AI
// budget without ever calling Ollama or the network.
vi.mock("@/database/client", () => ({
  prisma: {
    scoutRun: { create: vi.fn(), update: vi.fn() },
    job: { findMany: vi.fn(), findUnique: vi.fn() },
    jobScoutRecommendation: { count: vi.fn(), upsert: vi.fn() },
    scoutSettings: { update: vi.fn() },
  },
}));
vi.mock("@/services/scout/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/scout/settings")>();
  return {
    ...actual,
    acquireRunLock: vi.fn(),
    releaseRunLock: vi.fn(),
    getScoutSettings: vi.fn(),
  };
});
vi.mock("@/services/job-discovery.service", () => ({
  runDiscoveryScout: vi.fn(),
}));
vi.mock("@/services/profile.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/profile.service")>();
  return { ...actual, getProfile: vi.fn() };
});
vi.mock("@/services/jobs.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/jobs.service")>();
  return { ...actual, analyzeJob: vi.fn() };
});
vi.mock("@/services/notifications.service", () => ({
  createNotification: vi.fn(),
}));

import { prisma } from "@/database/client";
import {
  acquireRunLock,
  releaseRunLock,
  getScoutSettings,
} from "@/services/scout/settings";
import { runDiscoveryScout } from "@/services/job-discovery.service";
import { analyzeJob, analysisContentHash } from "@/services/jobs.service";
import { createNotification } from "@/services/notifications.service";
import { runScout } from "@/services/scout/service";

const mocks = {
  runCreate: prisma.scoutRun.create as unknown as ReturnType<typeof vi.fn>,
  runUpdate: prisma.scoutRun.update as unknown as ReturnType<typeof vi.fn>,
  jobFindMany: prisma.job.findMany as unknown as ReturnType<typeof vi.fn>,
  jobFindUnique: prisma.job.findUnique as unknown as ReturnType<typeof vi.fn>,
  recCount: prisma.jobScoutRecommendation.count as unknown as ReturnType<typeof vi.fn>,
  recUpsert: prisma.jobScoutRecommendation.upsert as unknown as ReturnType<typeof vi.fn>,
  settingsUpdate: prisma.scoutSettings.update as unknown as ReturnType<typeof vi.fn>,
  acquireLock: acquireRunLock as unknown as ReturnType<typeof vi.fn>,
  releaseLock: releaseRunLock as unknown as ReturnType<typeof vi.fn>,
  scoutSettings: getScoutSettings as unknown as ReturnType<typeof vi.fn>,
  discovery: runDiscoveryScout as unknown as ReturnType<typeof vi.fn>,
  analyzeJob: analyzeJob as unknown as ReturnType<typeof vi.fn>,
  notify: createNotification as unknown as ReturnType<typeof vi.fn>,
};

interface JobFixture {
  id: string;
  role: string;
  company: string;
  location: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  lastClassification: string;
  closedAt: Date | null;
  jobDescriptionRaw: string;
  analysis: {
    analyzedContentHash: string | null;
    matchResult?: string | null;
    requiredSkills?: string | null;
  } | null;
  applications: { status: string }[];
  [k: string]: unknown;
}

const OK_ANALYSIS = {
  overallScore: 80,
  matchingSkills: ["React", "Node.js"],
  partialMatches: [],
  missingSkills: [],
};

function jobRow(id: string, over: Partial<JobFixture> = {}): JobFixture {
  return {
    id,
    role: "Backend Engineer",
    company: "Acme",
    location: "Bengaluru, India",
    workMode: "Remote",
    salaryMin: 1_200_000,
    salaryMax: 2_400_000,
    lastClassification: "NEW",
    closedAt: null,
    jobDescriptionRaw: `description for ${id}`,
    analysis: null,
    applications: [],
    ...over,
  };
}

function hashOf(job: JobFixture): string {
  return analysisContentHash({
    jobDescriptionRaw: job.jobDescriptionRaw,
    role: job.role,
    company: job.company,
    location: job.location,
    workMode: job.workMode,
  });
}

function analysisRow(job: JobFixture): JobFixture["analysis"] {
  return {
    analyzedContentHash: hashOf(job),
    matchResult: JSON.stringify(OK_ANALYSIS),
    requiredSkills: JSON.stringify(["React"]),
  };
}

function discoveryReport(over: Record<string, unknown> = {}) {
  return {
    newJobs: 1,
    duplicatesSkipped: 0,
    matchedPreferences: 0,
    ignored: 0,
    sourcesUnavailable: 0,
    sourcesChecked: 1,
    perSource: [
      {
        sourceId: "s1",
        name: "Greenhouse",
        status: "ok",
        message: "ok",
        jobsFound: 1,
        newJobs: 1,
        duplicates: 0,
        skipped: 0,
        fullListing: true,
        classified: { new: 1, existing: 0, updated: 0, closed: 0 },
      },
    ],
    ...over,
  } as ReturnType<typeof runDiscoveryScout> extends Promise<infer T> ? T : never;
}

// Wire every mock for a normal completed run over `candidates`.
function wireCompletedRun(candidates: JobFixture[], opts: { budget: number; topCount?: number }) {
  mocks.acquireLock.mockResolvedValue({ acquired: true, runLockId: "lock-1" });
  mocks.releaseLock.mockResolvedValue(undefined);
  mocks.scoutSettings.mockResolvedValue({
    enabled: false,
    cadenceMinutes: 1440,
    lastRunAt: null,
    maxAnalysesPerRun: opts.budget,
  });
  mocks.discovery.mockResolvedValue(discoveryReport());
  mocks.runCreate.mockResolvedValue({ id: "run-1" });
  mocks.runUpdate.mockResolvedValue({});
  mocks.settingsUpdate.mockResolvedValue({});
  mocks.recCount.mockResolvedValue(opts.topCount ?? 0);
  mocks.recUpsert.mockResolvedValue({});
  mocks.analyzeJob.mockResolvedValue(undefined);
  mocks.notify.mockResolvedValue({});

  mocks.jobFindMany.mockImplementation(() => Promise.resolve([...candidates]));
  mocks.jobFindUnique.mockImplementation((args: { where: { id: string } }) => {
    const job = candidates.find((c) => c.id === args.where.id);
    if (!job) return Promise.resolve(null);
    // After a fresh analysis the row carries a matching hash + result.
    const fresh = { ...job, analysis: job.analysis ?? analysisRow(job) };
    return Promise.resolve({ ...fresh, analysis: analysisRow(fresh) });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("runScout lock", () => {
  it("returns skipped without touching sources when another runner holds the lock", async () => {
    mocks.acquireLock.mockResolvedValue({
      acquired: false,
      reason: "A Scout run is already in progress.",
    });

    const result = await runScout();

    expect(result.status).toBe("skipped");
    expect(result.runId).toBeNull();
    expect(result.message).toContain("already in progress");
    expect(mocks.runCreate).not.toHaveBeenCalled();
    expect(mocks.discovery).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("always releases the lock (completed path)", async () => {
    wireCompletedRun([], { budget: 10 });

    const result = await runScout({ mode: "all" });

    expect(result.status).toBe("completed");
    expect(mocks.releaseLock).toHaveBeenCalledWith("lock-1");
  });
});

describe("runScout pipeline (survivors)", () => {
  it("reuses cached analyses at zero Ollama cost and caps fresh analyses by budget", async () => {
    const jA = jobRow("jA", { analysis: analysisRow(jobRow("jA")) }); // cached
    const jB = jobRow("jB", {
      analysis: { analyzedContentHash: "STALE-HASH" }, // fresh, but valid
    });
    const jC = jobRow("jC", { analysis: null }); // fresh, over budget
    wireCompletedRun([jA, jB, jC], { budget: 1 });

    const result = await runScout({ mode: "high_priority" });

    expect(result.status).toBe("completed");
    expect(result.runId).toBe("run-1");
    expect(result.classified).toEqual({ new: 1, existing: 0, updated: 0, closed: 0 });
    expect(result.sourcesChecked).toBe(1);
    expect(result.pipeline).toEqual({
      candidates: 3,
      filtered: 0,
      cached: 1,
      analyzed: 1,
      recommended: 2,
      overBudget: 1,
    });

    // Only the fresh, in-budget job reaches Ollama.
    expect(mocks.analyzeJob).toHaveBeenCalledTimes(1);
    expect(mocks.analyzeJob).toHaveBeenCalledWith("jB");
    // Cache hits never call analyzeJob.
    expect(mocks.analyzeJob).not.toHaveBeenCalledWith("jA");

    // One recommendation persisted per surviving job (per profile fingerprint).
    expect(mocks.recUpsert).toHaveBeenCalledTimes(2);
    const upserted = mocks.recUpsert.mock.calls.map((c) => c[0]);
    expect(upserted.map((u) => u.create.jobId).sort()).toEqual(["jA", "jB"]);
    expect(upserted.every((u) => u.create.jobContentHash && u.create.profileFingerprint)).toBe(true);

    // Scheduler bookkeeping + audit trail.
    expect(mocks.settingsUpdate).toHaveBeenCalledTimes(1); // bumpSchedule
    expect(mocks.runUpdate).toHaveBeenCalledTimes(1);
  });

  it("filters settled applications and closed jobs out of the pipeline", async () => {
    const settled = jobRow("settled", {
      applications: [{ status: "APPLIED" }],
      analysis: analysisRow(jobRow("settled", {})),
    });
    const closed = jobRow("closed", { closedAt: new Date(), analysis: null });
    const live = jobRow("live", { analysis: null });
    wireCompletedRun([settled, closed, live], { budget: 0 });

    const result = await runScout({ mode: "all" });

    expect(result.pipeline).toEqual({
      candidates: 3,
      filtered: 2,
      cached: 0,
      analyzed: 0,
      recommended: 0,
      overBudget: 1,
    });
    expect(mocks.analyzeJob).not.toHaveBeenCalled();
    expect(mocks.recUpsert).not.toHaveBeenCalled();
  });

  it("creates an IMPORTANT notification when a new job surfaces alongside open top recs", async () => {
    const jA = jobRow("jA", { analysis: analysisRow(jobRow("jA")) });
    wireCompletedRun([jA], { budget: 10, topCount: 2 });

    const result = await runScout();

    expect(result.status).toBe("completed");
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    const call = mocks.notify.mock.calls[0][0];
    expect(call.type).toBe("IMPORTANT");
    expect(call.title).toContain("1 new job");
  });

  it("marks a run failed but still releases the lock when discovery throws", async () => {
    mocks.acquireLock.mockResolvedValue({ acquired: true, runLockId: "lock-1" });
    mocks.scoutSettings.mockResolvedValue({ enabled: false, maxAnalysesPerRun: 10 });
    mocks.runCreate.mockResolvedValue({ id: "run-fail" });
    mocks.runUpdate.mockResolvedValue({});
    mocks.releaseLock.mockResolvedValue(undefined);
    mocks.discovery.mockRejectedValue(new Error("network down"));

    const result = await runScout();

    expect(result.status).toBe("failed");
    expect(result.message).toBe("network down");
    expect(mocks.runUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "run-fail" }),
        data: expect.objectContaining({ status: "failed" }),
      })
    );
    expect(mocks.releaseLock).toHaveBeenCalledWith("lock-1");
  });
});