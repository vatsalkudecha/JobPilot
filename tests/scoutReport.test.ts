import { describe, it, expect, vi, beforeEach } from "vitest";

// Offline report tests: prisma + skills.service are mocked; everything else is
// pure. The report must shape/persist opportunities WITHOUT touching Ollama.
vi.mock("@/database/client", () => ({
  prisma: {
    scoutRun: { findUnique: vi.fn() },
    jobScoutRecommendation: { findMany: vi.fn() },
    scoutReport: { upsert: vi.fn(), findFirst: vi.fn() },
  },
}));
vi.mock("@/services/skills.service", () => ({
  computeScoutSkillGaps: vi.fn(),
}));

import { prisma } from "@/database/client";
import { computeScoutSkillGaps } from "@/services/skills.service";
import { buildScoutReport, latestScoutReport } from "@/services/scout/report";

const mocks = {
  runFindUnique: prisma.scoutRun.findUnique as unknown as ReturnType<typeof vi.fn>,
  recFindMany: prisma.jobScoutRecommendation.findMany as unknown as ReturnType<typeof vi.fn>,
  reportUpsert: prisma.scoutReport.upsert as unknown as ReturnType<typeof vi.fn>,
  reportFindFirst: prisma.scoutReport.findFirst as unknown as ReturnType<typeof vi.fn>,
  computeScoutSkillGaps: computeScoutSkillGaps as unknown as ReturnType<typeof vi.fn>,
};

function runRow(over: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    mode: "all",
    status: "completed",
    summaryJson: JSON.stringify({ newJobs: 2, pipeline: { recommended: 1 } }),
    startedAt: new Date("2026-08-29T09:00:00Z"),
    finishedAt: new Date("2026-08-29T09:01:00Z"),
    ...over,
  };
}

function recRow(over: Record<string, unknown> = {}) {
  return {
    id: "rec-1",
    jobId: "job-1",
    profileFingerprint: "fp",
    jobContentHash: "h",
    recommendation: "RECOMMENDED",
    overallScore: 74,
    whyThisJobMatches: JSON.stringify(["It is squarely in a target role."]),
    strengths: JSON.stringify(["Role matches your target roles."]),
    partialMatches: JSON.stringify([]),
    missingSkills: JSON.stringify(["Kubernetes"]),
    importantRequirements: JSON.stringify(["Docker"]),
    potentialConcerns: JSON.stringify([]),
    aiGenerated: false,
    job: {
      id: "job-1",
      company: "Acme",
      role: "Backend Engineer",
      location: "Bengaluru, India",
      workMode: "Remote",
      salaryMin: 1_200_000,
      salaryMax: 2_000_000,
      jobUrl: "https://example.com/job/1",
    },
    ...over,
  } as Record<string, unknown>;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("buildScoutReport", () => {
  it("rejects unknown runs", async () => {
    mocks.runFindUnique.mockResolvedValue(null);
    await expect(buildScoutReport("nope")).rejects.toThrow("not found");
  });

  it("rejects runs that are not completed", async () => {
    mocks.runFindUnique.mockResolvedValue(runRow({ status: "running" }));
    await expect(buildScoutReport("run-1")).rejects.toThrow("still running");
    mocks.runFindUnique.mockResolvedValue(runRow({ status: "failed" }));
    await expect(buildScoutReport("run-1")).rejects.toThrow("failed");
  });

  it("persists and returns opportunities for non-NOT_RECOMMENDED recommendations", async () => {
    mocks.runFindUnique.mockResolvedValue(runRow());
    mocks.recFindMany.mockResolvedValue([
      recRow({ jobId: "job-1", recommendation: "RECOMMENDED", overallScore: 74 }),
      recRow({
        id: "rec-2",
        jobId: "job-2",
        recommendation: "CONSIDER",
        overallScore: 50,
        job: {
          id: "job-2",
          company: "Globex",
          role: "Data Scientist",
          location: null,
          workMode: "On-site",
          salaryMin: null,
          salaryMax: null,
          jobUrl: null,
        },
      }),
    ]);
    mocks.computeScoutSkillGaps.mockResolvedValue([]);
    mocks.reportUpsert.mockResolvedValue({ runId: "run-1" });

    const report = await buildScoutReport("run-1");

    expect(report.periodLabel).toMatch(/^JOB SCOUT —/);
    expect(report.opportunities).toHaveLength(2);
    // Band-aware sort: RECOMMENDED before CONSIDER even when scores differ.
    expect(report.opportunities[0].jobId).toBe("job-1");
    expect(report.opportunities[0].recommendation).toBe("RECOMMENDED");
    expect(report.opportunities[1].recommendation).toBe("CONSIDER");
    expect(report.opportunities[0].company).toBe("Acme");
    expect(report.opportunities[0].missingSkills).toEqual(["Kubernetes"]);
    expect(report.opportunities[0].eligibility).toBeTypeOf("string");

    expect(mocks.reportUpsert).toHaveBeenCalledTimes(1);
    const createArg = mocks.reportUpsert.mock.calls[0][0].create;
    const opps = JSON.parse(createArg.opportunitiesJson);
    expect(opps.map((o: { jobId: string }) => o.jobId)).toEqual(["job-1", "job-2"]);
    expect(JSON.parse(createArg.summaryJson)).toEqual({ newJobs: 2, pipeline: { recommended: 1 } });
  });

  it("runs skill-gap enrichment only when explicitly requested", async () => {
    mocks.runFindUnique.mockResolvedValue(runRow());
    mocks.recFindMany.mockResolvedValue([]);
    mocks.computeScoutSkillGaps.mockResolvedValue([]);
    mocks.reportUpsert.mockResolvedValue({});

    await buildScoutReport("run-1"); // scheduled default: cheap
    expect(mocks.computeScoutSkillGaps).toHaveBeenCalledWith(false);

    await buildScoutReport("run-1", { withLlm: true });
    expect(mocks.computeScoutSkillGaps).toHaveBeenLastCalledWith(true);
  });

  it("returns an empty report when nothing is recommended", async () => {
    mocks.runFindUnique.mockResolvedValue(runRow());
    mocks.recFindMany.mockResolvedValue([]);
    mocks.computeScoutSkillGaps.mockResolvedValue([]);
    mocks.reportUpsert.mockResolvedValue({});

    const report = await buildScoutReport("run-1");
    expect(report.opportunities).toEqual([]);
    expect(report.topGaps).toEqual([]);
  });
});

describe("latestScoutReport", () => {
  it("returns null when no report exists yet", async () => {
    mocks.reportFindFirst.mockResolvedValue(null);
    expect(await latestScoutReport()).toBeNull();
  });

  it("maps the latest persisted row", async () => {
    mocks.reportFindFirst.mockResolvedValue({
      runId: "run-9",
      periodLabel: "JOB SCOUT — 30 AUG 2026",
      generatedAt: new Date("2026-08-30T05:00:00Z"),
      summaryJson: JSON.stringify({ newJobs: 3 }),
      opportunitiesJson: JSON.stringify([{ jobId: "x" }]),
      topGapsJson: JSON.stringify([{ skill: "Kubernetes" }]),
    });
    const report = await latestScoutReport();
    expect(report?.runId).toBe("run-9");
    expect(report?.topGaps).toEqual([{ skill: "Kubernetes" }]);
    expect(report?.opportunities).toEqual([{ jobId: "x" }]);
  });
});