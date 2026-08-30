import { describe, it, expect } from "vitest";
import {
  normalizeRawJob,
  toIngestInput,
  dedupContentHash,
  _internal,
} from "@/services/job-discovery.service";
import type { SourceRow } from "@/services/job-sources.service";

function source(): SourceRow {
  return {
    id: "s1",
    name: "Acme API",
    company: "Acme",
    baseUrl: "https://acme.example/jobs.json",
    type: "INTERNATIONAL_PRODUCT",
    country: "United States",
    enabled: true,
    verified: true,
    discoveryMethod: "API",
    allowedAutomationLevel: "L4",
    targetRoles: null,
    requiresAuth: false,
    hasApi: true,
    notes: null,
    lastCheckedAt: null,
    lastSuccessfulCheckAt: null,
    lastError: null,
    jobsFoundLastRun: null,
    consecutiveFailures: 0,
    autoDisabledUntil: null,
  } as unknown as SourceRow;
}

describe("normalizeRawJob", () => {
  it("maps common field names", () => {
    const j = normalizeRawJob({
      title: "Backend Engineer",
      id: "job-1",
      location: "Bangalore, India",
      workplaceType: "on-site",
      description: "Build APIs",
    });
    expect(j.role).toBe("Backend Engineer");
    expect(j.sourceJobId).toBe("job-1");
    expect(j.location).toBe("Bangalore, India");
    expect(j.workMode).toBe("On-site");
    expect(j.description).toBe("Build APIs");
  });

  it("throws when role or id missing instead of inventing", () => {
    expect(() => normalizeRawJob({ location: "Remote" })).toThrow();
    expect(() => normalizeRawJob({ title: "Engineer" })).toThrow();
  });

  it("keeps unknown experience rather than guessing", () => {
    const j = normalizeRawJob({ title: "Engineer", id: "x", description: "" });
    expect(j.experienceRequired).toBe("Unknown");
  });

  it("parses streaming payload keys", () => {
    expect(_internal.parseJobsPayload(JSON.stringify({ jobs: [{ id: "a" }] }))).toHaveLength(1);
    expect(_internal.parseJobsPayload(JSON.stringify([{ id: "a" }]))).toHaveLength(1);
    expect(_internal.parseJobsPayload("{}")).toHaveLength(0);
  });
});

describe("toIngestInput", () => {
  it("maps to ingester shape without fabricating missing values", () => {
    const input = toIngestInput(
      normalizeRawJob({ title: "Backend Engineer", id: "j1", location: "Remote" }),
      source()
    );
    expect(input.company).toBe("Acme");
    expect(input.source).toBe("Acme API");
    expect(input.role).toBe("Backend Engineer");
    expect(input.salaryMin).toBeUndefined();
    expect(input.datePosted).toBeUndefined();
    expect(input.experienceRequired).toBe("Unknown");
  });
});

describe("dedupContentHash", () => {
  it("is deterministic and case-insensitive", () => {
    const a = dedupContentHash({ company: "Acme", role: "Backend Engineer", location: "Remote" });
    const b = dedupContentHash({ company: "  ACME  ", role: "backend engineer", location: " remote " });
    expect(a).toBe(b);
    expect(a.length).toBe(64);
  });
});