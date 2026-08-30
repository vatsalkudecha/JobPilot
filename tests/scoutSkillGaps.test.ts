import { describe, it, expect, vi, beforeEach } from "vitest";

// Offline skill-gap tests. prisma is mocked; the analyzer is mocked so the
// LLM path is exercised deterministically; all aggregation is pure.
vi.mock("@/database/client", () => ({
  prisma: {
    jobScoutRecommendation: { findMany: vi.fn() },
    job: { findMany: vi.fn() },
    userProfile: { findFirst: vi.fn() },
    userSkill: { findMany: vi.fn() },
    skillGap: { upsert: vi.fn() },
  },
}));
vi.mock("@/ai/skillGapAnalyzer", () => ({
  skillGapAnalyzer: vi.fn(),
}));

import { prisma } from "@/database/client";
import { skillGapAnalyzer } from "@/ai/skillGapAnalyzer";
import { computeScoutSkillGaps } from "@/services/skills.service";

const mocks = {
  recFindMany: prisma.jobScoutRecommendation.findMany as unknown as ReturnType<typeof vi.fn>,
  jobFindMany: prisma.job.findMany as unknown as ReturnType<typeof vi.fn>,
  profileFindFirst: prisma.userProfile.findFirst as unknown as ReturnType<typeof vi.fn>,
  userSkillFindMany: prisma.userSkill.findMany as unknown as ReturnType<typeof vi.fn>,
  gapUpsert: prisma.skillGap.upsert as unknown as ReturnType<typeof vi.fn>,
  skillGapAnalyzer: skillGapAnalyzer as unknown as ReturnType<typeof vi.fn>,
};

const skill = (name: string, kind: string, role = "Backend Engineer") => ({
  id: `${name}-${kind}`,
  jobId: "j",
  skill: name,
  kind,
  category: "other",
  important: kind !== "PREFERRED",
});

const jobRow = (id: string, skills: ReturnType<typeof skill>[]) => ({
  id,
  role: "Backend Engineer",
  closedAt: null,
  skills,
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("computeScoutSkillGaps (no LLM)", () => {
  it("returns [] when nothing is recommended (never hits the LLM)", async () => {
    mocks.recFindMany.mockResolvedValue([]);
    const out = await computeScoutSkillGaps(true);
    expect(out).toEqual([]);
    expect(mocks.skillGapAnalyzer).not.toHaveBeenCalled();
    expect(mocks.gapUpsert).not.toHaveBeenCalled();
  });

  it("aggregates frequency / missing / matching counts from recommended jobs", async () => {
    mocks.recFindMany.mockResolvedValue([{ jobId: "j1" }, { jobId: "j2" }]);
    mocks.jobFindMany.mockResolvedValue([
      jobRow("j1", [skill("react", "PRESENT"), skill("docker", "REQUIRED"), skill("grafana", "PREFERRED")]),
      jobRow("j2", [skill("react", "REQUIRED"), skill("kubernetes", "REQUIRED")]),
    ]);
    mocks.profileFindFirst.mockResolvedValue({ id: "p1" });
    mocks.userSkillFindMany.mockResolvedValue([
      { id: "us1", profileId: "p1", skill: "react", level: "Medium" },
    ]);
    mocks.gapUpsert.mockResolvedValue({});

    const out = await computeScoutSkillGaps(false);

    const bySkill = new Map(out.map((r) => [r.skill, r]));
    const react = bySkill.get("react")!;
    const docker = bySkill.get("docker")!;
    const kubernetes = bySkill.get("kubernetes")!;

    // react: 2 listings, 1 matched, never missing (Medium level) -> high share.
    expect(react.frequency).toBe(1);
    expect(react.matchingJobCount).toBe(1);
    expect(react.missingJobCount).toBe(0);
    expect(react.important).toBe(true);
    expect(react.demandLevel).toBe("High");

    // docker/kubernetes: REQUIRED with the user Missing -> genuine gaps.
    expect(docker.missingJobCount).toBe(1);
    expect(kubernetes.missingJobCount).toBe(1);
    expect(docker.frequency).toBe(0.5);
    expect(docker.important).toBe(true);

    // Sorted by missing count first, then demand.
    expect(out[0].missingJobCount).toBeGreaterThan(0);
    expect(out[0].skill).toBe("docker"); // both missing=1; stable sort keeps docker first
    const order = out.map((r) => r.skill);
    expect(order.indexOf("react")).toBeLessThan(order.indexOf("grafana")); // higher demand first
    expect(order[order.length - 1]).toBe("grafana");

    // Persisted with the market numbers.
    expect(mocks.gapUpsert).toHaveBeenCalledTimes(out.length);
    const upserted = mocks.gapUpsert.mock.calls.map((c) => c[0].create);
    const dockerPersisted = upserted.find((u: { skill: string }) => u.skill === "docker");
    expect(dockerPersisted.frequency).toBe(0.5);
    expect(dockerPersisted.missingJobCount).toBe(1);
    expect(dockerPersisted.important).toBe(true);
  });

  it("skips skills that are neither important nor missing", async () => {
    // 5 recommended jobs; one niche PREFERRED skill appears once.
    mocks.recFindMany.mockResolvedValue([{ jobId: "j1" }, { jobId: "j2" }, { jobId: "j3" }, { jobId: "j4" }, { jobId: "j5" }]);
    const jobs = ["j1", "j2", "j3", "j4", "j5"].map((id) =>
      jobRow(id, id === "j1" ? [skill("cobol", "PREFERRED")] : [skill("react", "PRESENT")])
    );
    mocks.jobFindMany.mockResolvedValue(jobs);
    mocks.profileFindFirst.mockResolvedValue(null);
    mocks.gapUpsert.mockResolvedValue({});

    const out = await computeScoutSkillGaps(false);

    const cobol = out.find((r) => r.skill === "cobol");
    expect(cobol).toBeUndefined();
    // react is PRESENT for everyone -> frequency 1.0 -> important -> kept.
    expect(out.map((r) => r.skill)).toContain("react");
  });

  it("drops skills the user already masters (Strong)", async () => {
    mocks.recFindMany.mockResolvedValue([{ jobId: "j1" }]);
    mocks.jobFindMany.mockResolvedValue([jobRow("j1", [skill("react", "REQUIRED")])]);
    mocks.profileFindFirst.mockResolvedValue({ id: "p1" });
    mocks.userSkillFindMany.mockResolvedValue([
      { id: "us1", profileId: "p1", skill: "react", level: "Strong" },
    ]);
    mocks.gapUpsert.mockResolvedValue({});

    const out = await computeScoutSkillGaps(false);
    expect(out).toEqual([]);
    expect(mocks.gapUpsert).not.toHaveBeenCalled();
  });

  it("enriches with the LLM only when requested, keeping market markers", async () => {
    mocks.recFindMany.mockResolvedValue([{ jobId: "j1" }]);
    mocks.jobFindMany.mockResolvedValue([jobRow("j1", [skill("rust", "REQUIRED")])]);
    mocks.profileFindFirst.mockResolvedValue(null);
    mocks.gapUpsert.mockResolvedValue({});
    mocks.skillGapAnalyzer.mockResolvedValue({
      skill: "rust",
      demandCount: 1,
      demandLevel: "High",
      yourLevel: "Missing",
      whyItMatters: "Rust is used across your recommended stack.",
      learningPath: ["Course A", "Course B"],
      suggestedProjects: "Build a CLI tool.",
      interviewQuestions: [{ question: "Ownership?", answer: "..." }],
    });

    const out = await computeScoutSkillGaps(true);

    expect(mocks.skillGapAnalyzer).toHaveBeenCalledTimes(1);
    expect(mocks.skillGapAnalyzer).toHaveBeenCalledWith(
      expect.objectContaining({ skill: "rust", currentLevel: "Missing" })
    );
    expect(out[0].whyItMatters).toContain("recommended stack");
    // Deterministic markers survive enrichment.
    expect(out[0].frequency).toBe(1);
    expect(out[0].missingJobCount).toBe(1);
  });
});