import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/database/client", () => ({
  prisma: {
    job: { findMany: vi.fn() },
    application: { findMany: vi.fn() },
  },
}));
vi.mock("@/services/workflow.service", () => ({
  runFullAnalysis: vi.fn(),
}));

import { prisma } from "@/database/client";
import { runFullAnalysis } from "@/services/workflow.service";
import { collectJobs, listCollectableJobIds } from "@/services/collect.service";
import { onEvent } from "@/lib/events";

// Prisma's strict generic return types don't play well with in-memory mocks;
// type the mocks as plain vi.fn() (any-based) instead.
const mocks = {
  jobFindMany: prisma.job.findMany as unknown as ReturnType<typeof vi.fn>,
  appFindMany: prisma.application.findMany as unknown as ReturnType<typeof vi.fn>,
  runFullAnalysis: runFullAnalysis as unknown as ReturnType<typeof vi.fn>,
};

// Shared in-memory job table: { id, blocked } where blocked means NOT_ELIGIBLE.
let jobs: { id: string; blocked: boolean }[];
let hasAppIds: Set<string>;

function configure(
  rows: { id: string; blocked?: boolean }[],
  hasApp: string[] = []
) {
  jobs = rows.map((r) => ({ id: r.id, blocked: r.blocked ?? false }));
  hasAppIds = new Set(hasApp);
  mocks.jobFindMany.mockImplementation((args: any) => {
    const w = args?.where ?? {};
    if (w.applications) {
      return Promise.resolve(jobs.filter((j) => !hasAppIds.has(j.id)).map((j) => ({ id: j.id })));
    }
    const ids = (w.id?.in as string[]) ?? [];
    const selected = ids.length ? jobs.filter((j) => ids.includes(j.id)) : jobs;
    if (w.analysis?.locationEligibility === "NOT_ELIGIBLE") {
      return Promise.resolve(selected.filter((j) => j.blocked).map((j) => ({ id: j.id })));
    }
    return Promise.resolve(selected.map((j) => ({ id: j.id })));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  jobs = [];
  hasAppIds = new Set();
  mocks.appFindMany.mockResolvedValue([]);
  mocks.runFullAnalysis.mockResolvedValue({ application: { id: "app-x" } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("collectJobs", () => {
  it("collects pending jobs in input order and folds counts", async () => {
    configure([{ id: "j1" }, { id: "j2" }, { id: "j3" }]);
    mocks.runFullAnalysis.mockImplementation(async (jobId: string) => ({
      application: { id: `app-${jobId}` },
    }));

    const summary = await collectJobs(["j1", "j3", "j2", "j3"]);
    expect(summary.collected).toBe(3);
    expect(summary.already).toBe(0);
    expect(summary.failed).toBe(0);
    expect(summary.results.map((r) => r.jobId)).toEqual(["j1", "j3", "j2"]);
    expect(summary.results.map((r) => r.status)).toEqual(["COLLECTED", "COLLECTED", "COLLECTED"]);
    expect(mocks.runFullAnalysis).toHaveBeenCalledTimes(3);
  });

  it("never re-runs a job that already has an application", async () => {
    configure([{ id: "j1" }, { id: "j2" }]);
    mocks.appFindMany.mockResolvedValue([{ jobId: "j1" }]);

    const summary = await collectJobs(["j1", "j2"]);
    expect(summary.results[0]).toMatchObject({ jobId: "j1", status: "EXISTS", ok: true });
    expect(summary.already).toBe(1);
    expect(mocks.runFullAnalysis).toHaveBeenCalledTimes(1);
    expect(mocks.runFullAnalysis).toHaveBeenCalledWith("j2");
  });

  it("reports per-job errors without aborting the batch", async () => {
    configure([{ id: "j1" }, { id: "j2" }]);
    mocks.runFullAnalysis.mockImplementation(async (jobId: string) => {
      if (jobId === "j2") throw new Error("Missing job or master resume.");
      return { application: { id: "app-1" } };
    });

    const summary = await collectJobs(["j1", "j2"]);
    expect(summary.collected).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.results[1]).toMatchObject({ jobId: "j2", status: "ERROR", ok: false });
    expect(summary.results[1].error).toBe("Missing job or master resume.");
  });

  it("reports unknown job ids without crashing", async () => {
    configure([{ id: "j1" }]);
    const summary = await collectJobs(["j1", "ghost"]);
    expect(summary.results[1]).toMatchObject({ jobId: "ghost", status: "ERROR" });
    expect(summary.results[1].error).toBe("Job not found");
  });

  it("emits collection events", async () => {
    configure([{ id: "j1" }]);
    const seen: string[] = [];
    const unsub = onEvent((e) => seen.push(e.type));
    try {
      await collectJobs(["j1"]);
      expect(seen).toContain("job.collection.started");
      expect(seen).toContain("job.collected");
      expect(seen).toContain("job.collection.completed");
    } finally {
      unsub();
    }
  });

  it("returns an empty summary for no ids", async () => {
    const summary = await collectJobs([]);
    expect(summary).toEqual({ collected: 0, already: 0, failed: 0, results: [] });
    expect(mocks.jobFindMany).not.toHaveBeenCalled();
  });
});

describe("listCollectableJobIds", () => {
  it("excludes jobs with existing applications", async () => {
    configure([{ id: "j1" }, { id: "j2" }], ["j1"]);
    const ids = await listCollectableJobIds();
    expect(ids).toEqual(["j2"]);
  });

  it("excludes CLOSED jobs (never collect a posting gone from the source)", async () => {
    mocks.jobFindMany.mockImplementation((args: any) => {
      const w = args?.where ?? {};
      if (w.closedAt === null) {
        return Promise.resolve(jobs.filter((j) => !hasAppIds.has(j.id)).map((j) => ({ id: j.id })));
      }
      return Promise.resolve([]);
    });
    configure([{ id: "j1" }, { id: "j2" }]);
    const ids = await listCollectableJobIds();
    // closedAt: null is now part of the collectable predicate.
    expect(mocks.jobFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ closedAt: null }) })
    );
    expect(ids).toEqual(["j1", "j2"]);
  });

  it("excludes analyzed NOT_ELIGIBLE jobs", async () => {
    configure([{ id: "j1" }, { id: "j2", blocked: true }]);
    const ids = await listCollectableJobIds();
    expect(ids).toEqual(["j1"]);
  });
});