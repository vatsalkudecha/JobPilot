import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mocks are declared via factories that reference no outer variables (vitest
// hoists vi.mock above the module body). The mock fns are imported at the end.
vi.mock("@/services/job-sources.service", () => ({
  listSources: vi.fn(),
  recordSourceCheck: vi.fn(),
  decodeTargetRoles: vi.fn(),
  isAutoDisabled: vi.fn(),
}));
vi.mock("@/services/jobs.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/jobs.service")>();
  return { ...actual, ingestJob: vi.fn() };
});
vi.mock("@/services/discovery/dedup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/discovery/dedup")>();
  return { ...actual, findDuplicate: vi.fn() };
});
vi.mock("@/services/discovery/http", () => ({
  fetchJson: vi.fn(),
  fetchText: vi.fn(),
  fetchUrlSafe: vi.fn(),
  USER_AGENT: "test",
  DEFAULT_TIMEOUT_MS: 100,
  FetchTimeoutError: class extends Error {},
}));
vi.mock("@/services/profile.service", () => ({
  getProfile: vi.fn(),
  decodeProfile: vi.fn(),
}));

// ============================================================================
// Pure logic (no network, no DB). Adapter mapping/gating/normalization/dedup.
// ============================================================================

import {
  selectAdapter,
  normalizeMethod,
  dispositionOf,
  isAutomatableMethod,
} from "@/services/discovery";
import { boardTokenFromUrl, greenhouseJobToRaw } from "@/services/discovery/adapters/greenhouse";
import { leverCompanyFromUrl, leverPostingToRaw } from "@/services/discovery/adapters/lever";
import { isProbablyHtml } from "@/services/discovery/adapters/company-careers";
import { normalizeRawJob, toIngestInput, normalizeWorkMode, stripHtml } from "@/services/discovery/normalize";
import { dedupContentHash, buildContentHash } from "@/services/discovery/dedup";
import { passesRoleFilter, isEligibleForDiscovery, mapLimit } from "@/services/job-discovery.service";
import { onEvent } from "@/lib/events";
import type { SourceRow } from "@/services/job-sources.service";

function source(over: Partial<SourceRow> = {}): SourceRow {
  return {
    id: "s1",
    name: "Acme",
    company: "Acme Co",
    baseUrl: "https://boards.greenhouse.io/acme",
    type: "INTERNATIONAL_PRODUCT",
    country: "United States",
    enabled: true,
    verified: true,
    discoveryMethod: "GREENHOUSE",
    allowedAutomationLevel: "L4",
    targetRoles: null,
    requiresAuth: false,
    hasApi: true,
    notes: null,
    lastCheckedAt: null,
    lastSuccessfulCheckAt: null,
    lastError: null,
    jobsFoundLastRun: 0,
    consecutiveFailures: 0,
    autoDisabledUntil: null,
    ...over,
  } as unknown as SourceRow;
}

describe("adapter selection", () => {
  it("selects the greenhouse adapter for GREENHOUSE", () => {
    expect(selectAdapter("GREENHOUSE")?.method).toBe("GREENHOUSE");
  });
  it("selects the lever adapter for LEVER", () => {
    expect(selectAdapter("LEVER")?.method).toBe("LEVER");
  });
  it("maps OFFICIAL_API and legacy FEED/API to the company-careers adapter", () => {
    expect(selectAdapter("OFFICIAL_API")?.method).toBe("OFFICIAL_API");
    expect(selectAdapter("FEED")?.method).toBe("OFFICIAL_API");
    expect(selectAdapter("API")?.method).toBe("OFFICIAL_API");
  });
  it("returns null for manual/public_page/assisted_browser (never contacted)", () => {
    for (const m of ["MANUAL", "PUBLIC_PAGE", "ASSISTED_BROWSER"]) {
      expect(selectAdapter(m)).toBeNull();
    }
  });
  it("normalizes legacy method names", () => {
    expect(normalizeMethod("feed")).toBe("OFFICIAL_API");
    expect(normalizeMethod("api")).toBe("OFFICIAL_API");
    expect(normalizeMethod("bogus")).toBeNull();
  });
  it("isAutomatableMethod flags only automatable ones", () => {
    expect(isAutomatableMethod("GREENHOUSE")).toBe(true);
    expect(isAutomatableMethod("LEVER")).toBe(true);
    expect(isAutomatableMethod("OFFICIAL_API")).toBe(true);
    expect(isAutomatableMethod("PUBLIC_PAGE")).toBe(false);
    expect(isAutomatableMethod("MANUAL")).toBe(false);
    expect(isAutomatableMethod("ASSISTED_BROWSER")).toBe(false);
  });
});

describe("source disposition (never contact unsafe sources)", () => {
  it("disabled source is never contacted", () => {
    expect(dispositionOf(source({ enabled: false }))).toEqual({ disposition: "disabled" });
  });
  it("unverified source is never contacted", () => {
    expect(dispositionOf(source({ enabled: true, verified: false }))).toEqual({ disposition: "unverified" });
  });
  it("manual / public page / assisted-browser sources are never contacted", () => {
    expect(dispositionOf(source({ discoveryMethod: "MANUAL" }))).toEqual({ disposition: "manual" });
    expect(dispositionOf(source({ discoveryMethod: "PUBLIC_PAGE" }))).toEqual({ disposition: "manual" });
    expect(dispositionOf(source({ discoveryMethod: "ASSISTED_BROWSER" }))).toEqual({ disposition: "manual" });
  });
  it("auto-disabled source is skipped", () => {
    expect(
      dispositionOf(source({ autoDisabledUntil: new Date(Date.now() + 60_000) }))
    ).toEqual({ disposition: "auto_disabled" });
  });
  it("enabled+verified automatable is ok", () => {
    expect(dispositionOf(source())).toEqual({ disposition: "ok" });
  });
});

describe("greenhouse adapter (pure mapping)", () => {
  it("derives the board token only from the baseUrl", () => {
    expect(boardTokenFromUrl("https://boards-api.greenhouse.io/v1/boards/acme/jobs")).toBe("acme");
    expect(boardTokenFromUrl("https://boards.greenhouse.io/acme")).toBe("acme");
    expect(boardTokenFromUrl("https://careers.acme.example")).toBeNull();
  });
  it("maps a board job to RawJob without fabricating", () => {
    const j = greenhouseJobToRaw({
      id: 42,
      title: "Backend Engineer",
      absolute_url: "https://boards.greenhouse.io/acme/jobs/42",
      location: { name: "Bangalore, India" },
      content: "<p>Build <b>APIs</b></p>",
      updated_at: "2026-08-01T00:00:00Z",
    });
    expect(j.sourceJobId).toBe("42");
    expect(j.role).toBe("Backend Engineer");
    expect(j.location).toBe("Bangalore, India");
    expect(j.description).toBe("Build APIs");
    expect(j.datePosted).toBe("2026-08-01T00:00:00Z");
    expect(j.salaryMin).toBeUndefined();
    expect(j.experienceRequired).toBeUndefined();
  });
  it("extracts compensation metadata when present", () => {
    const j = greenhouseJobToRaw({
      id: "x",
      title: "Engineer",
      metadata: [
        { id: 1, name: "Compensation", value: { min_value: 10, max_value: 20, unit: "USD" } },
      ],
    });
    expect(j.salaryMin).toBe(10);
    expect(j.salaryMax).toBe(20);
    expect(j.salaryCurrency).toBe("USD");
  });
  it("throws when id or title is missing", () => {
    expect(() => greenhouseJobToRaw({ id: "a" } as never)).toThrow();
    expect(() => greenhouseJobToRaw({ title: "b" } as never)).toThrow();
  });
});

describe("lever adapter (pure mapping)", () => {
  it("derives the company slug from typical Lever URLs", () => {
    expect(leverCompanyFromUrl("https://api.lever.co/v0/postings/acme")).toBe("acme");
    expect(leverCompanyFromUrl("https://jobs.lever.co/acme")).toBe("acme");
    expect(leverCompanyFromUrl(null)).toBeNull();
  });
  it("maps a posting, using descriptionPlain (no HTML parsing needed)", () => {
    const p = leverPostingToRaw({
      id: "abc-123",
      text: "Fullstack Developer",
      hostedUrl: "https://jobs.lever.co/acme/abc-123",
      categories: { location: "Remote" },
      workplaceType: "Remote",
      descriptionPlain: "Join us",
      createdAt: 1710000000000,
    });
    expect(p.role).toBe("Fullstack Developer");
    expect(p.location).toBe("Remote");
    expect(p.workMode).toBe("Remote");
    expect((p.datePosted as Date).toISOString()).toBe(new Date(1710000000000).toISOString());
    expect(p.description).toBe("Join us");
  });
  it("throws when id or text is missing", () => {
    expect(() => leverPostingToRaw({ id: "" } as never)).toThrow();
    expect(() => leverPostingToRaw({ text: "" } as never)).toThrow();
  });
});

describe("company-careers adapter gate", () => {
  it("detects HTML so it is never scraped", () => {
    expect(isProbablyHtml("<!doctype html><html>...")).toBe(true);
    expect(isProbablyHtml("<html><body></body></html>")).toBe(true);
    expect(isProbablyHtml('{"jobs": []}')).toBe(false);
    expect(isProbablyHtml("[1,2]")).toBe(false);
  });
});

describe("normalization (no fabricated values)", () => {
  it("keeps unknown experience as Unknown", () => {
    const r = normalizeRawJob({ title: "Engineer", id: "1", location: "Remote" });
    expect(r.experienceRequired).toBe("Unknown");
  });
  it("infers remote work mode from text", () => {
    expect(normalizeWorkMode("Fully Remote")).toBe("Remote");
    expect(normalizeWorkMode("Working from home")).toBe("Remote");
    expect(normalizeWorkMode("Hybrid")).toBe("Hybrid");
    expect(normalizeWorkMode("On-site")).toBe("On-site");
    expect(normalizeWorkMode("Rome, Italy")).toBeUndefined();
  });
  it("strips HTML deterministically", () => {
    expect(stripHtml("<p>A &amp; B</p>")).toBe("A & B");
  });
  it("maps to the ingester shape with Unknown sentinels", () => {
    const input = toIngestInput(
      normalizeRawJob({ title: "Backend Engineer", id: "j1", location: "Bangalore, India" }),
      source()
    );
    expect(input.company).toBe("Acme Co");
    expect(input.salaryMin).toBeUndefined();
    expect(input.datePosted).toBeUndefined();
    expect(input.experienceRequired).toBe("Unknown");
  });
});

describe("dedup (clear separation: pure hash vs DB authority)", () => {
  it("dedupContentHash is deterministic and normalization-insensitive", () => {
    const a = dedupContentHash({ company: "Acme", role: "Backend Engineer", location: "Remote" });
    const b = dedupContentHash({ company: "  ACME  ", role: "backend engineer", location: " remote " });
    expect(a).toBe(b);
    expect(a.length).toBe(64);
  });
  it("buildContentHash stays undefined without a stable source id", () => {
    expect(buildContentHash({ company: "A", role: "B", jobDescriptionRaw: "c" } as never)).toBeUndefined();
  });
});

describe("role filtering (semantic, existing implementation)", () => {
  it("accepts any role when no targets are configured", () => {
    expect(passesRoleFilter("Anything at all", [])).toBe(true);
  });
  it("matches SDE II against Software Engineer", () => {
    expect(passesRoleFilter("Software Development Engineer II", ["Software Engineer"])).toBe(true);
  });
  it("rejects unrelated roles", () => {
    expect(passesRoleFilter("Accountant", ["Backend Engineer"])).toBe(false);
  });
});

describe("location eligibility integration (existing implementation)", () => {
  it("keeps India-eligible jobs", () => {
    expect(isEligibleForDiscovery({ location: "Bangalore, India" })).toBe(true);
    expect(isEligibleForDiscovery({ location: "Remote India", workMode: "Remote" })).toBe(true);
    expect(isEligibleForDiscovery({ location: "Remote Worldwide", workMode: "Remote" })).toBe(true);
  });
  it("blocks NOT_ELIGIBLE jobs (US-only remote)", () => {
    expect(isEligibleForDiscovery({ location: "Remote, US only", workMode: "Remote" })).toBe(false);
    expect(isEligibleForDiscovery({ location: "London, UK", workMode: "On-site" })).toBe(false);
  });
  it("does not block UNKNOWN jobs (those need user confirm later, not here)", () => {
    expect(isEligibleForDiscovery({ location: "Remote", workMode: "Remote" })).toBe(true);
  });
});

describe("mapLimit (controlled concurrency)", () => {
  it("processes in order and respects the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBeLessThanOrEqual(2);
  });
});

// ============================================================================
// Orchestrator wiring (successful discovery, duplicates, events) — DB/service
// modules mocked, only the real event bus and orchestrator used.
// ============================================================================

import {
  listSources,
  recordSourceCheck,
  decodeTargetRoles,
  isAutoDisabled,
} from "@/services/job-sources.service";
import { ingestJob } from "@/services/jobs.service";
import { fetchJson, fetchText } from "@/services/discovery/http";
import { findDuplicate } from "@/services/discovery/dedup";
import { getProfile, decodeProfile } from "@/services/profile.service";
import { checkSourceNow, runDiscovery } from "@/services/job-discovery.service";

const mocks = {
  listSources: vi.mocked(listSources),
  recordSourceCheck: vi.mocked(recordSourceCheck),
  decodeTargetRoles: vi.mocked(decodeTargetRoles),
  isAutoDisabled: vi.mocked(isAutoDisabled),
  ingestJob: vi.mocked(ingestJob),
  fetchJson: vi.mocked(fetchJson),
  fetchText: vi.mocked(fetchText),
  findDuplicate: vi.mocked(findDuplicate),
  getProfile: vi.mocked(getProfile),
  decodeProfile: vi.mocked(decodeProfile),
};

const greenhouseFixture = {
  id: 7,
  title: "Backend Engineer",
  absolute_url: "https://boards.greenhouse.io/acme/jobs/7",
  location: { name: "Bangalore, India" },
  content: "<p>Node API work</p>",
  updated_at: "2026-08-01T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();

  mocks.decodeTargetRoles.mockReturnValue([]);
  mocks.isAutoDisabled.mockReturnValue(false);
  mocks.getProfile.mockResolvedValue(null);
  mocks.decodeProfile.mockReturnValue({
    targetRoles: [],
    preferredTech: [],
    preferredLocations: [],
    workModes: [],
    preferredCompanies: [],
    excludeCompanies: [],
    jobPortals: [],
    preferredCompanyCountries: [],
  } as never);
  mocks.recordSourceCheck.mockImplementation(
    async (_id: string, input: { ok: boolean; jobsFound?: number; error?: string }) => ({
      ...source(),
      lastCheckedAt: new Date(),
      lastSuccessfulCheckAt: input.ok ? new Date() : null,
      lastError: input.ok ? null : (input.error ?? null),
      jobsFoundLastRun: input.ok ? (input.jobsFound ?? 0) : 0,
      consecutiveFailures: input.ok ? 0 : 1,
      autoDisabledUntil: null,
    })
  );
  mocks.fetchJson.mockResolvedValue({ jobs: [greenhouseFixture] });
  mocks.fetchText.mockResolvedValue("");
  mocks.ingestJob.mockResolvedValue({
    job: { id: "job-1", role: "Backend Engineer", company: "Acme Co" } as never,
    created: true,
    duplicate: false,
  } as never);
  mocks.findDuplicate.mockResolvedValue(null);
  mocks.listSources.mockResolvedValue([
    source(),
    source({ id: "pub", discoveryMethod: "OFFICIAL_API", baseUrl: "https://api.acme.example/jobs" }),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("orchestrator checks", () => {
  it("reports disabled/unverified/manual sources without ever fetching", async () => {
    const disabled = await checkSourceNow(source({ id: "b", enabled: false }), { force: true });
    expect(disabled.status).toBe("disabled");
    expect(mocks.fetchJson).not.toHaveBeenCalled();

    const unverified = await checkSourceNow(source({ id: "c", verified: false }), { force: true });
    expect(unverified.status).toBe("unverified");
    expect(mocks.fetchJson).not.toHaveBeenCalled();

    const manual = await checkSourceNow(
      source({ id: "d", discoveryMethod: "PUBLIC_PAGE" }),
      { force: true }
    );
    expect(manual.status).toBe("manual");
    expect(mocks.fetchJson).not.toHaveBeenCalled();
  });

  it("performs real discovery: fetch -> normalize -> ingest -> health -> events", async () => {
    const seen: string[] = [];
    const unsub = onEvent((e) => seen.push(e.type));
    try {
      const result = await checkSourceNow(source(), { force: true });
      expect(result.status).toBe("ok");
      expect(result.jobsFound).toBe(1);
      expect(result.newJobs).toBe(1);
      expect(result.duplicates).toBe(0);
      expect(mocks.fetchJson).toHaveBeenCalledTimes(1);
      expect(mocks.ingestJob).toHaveBeenCalledTimes(1);
      expect(mocks.recordSourceCheck).toHaveBeenCalledWith("s1", expect.objectContaining({ ok: true }));
      expect(seen).toContain("job.discovery.started");
      expect(seen).toContain("job.discovered");
      expect(seen).toContain("job.discovery.completed");
    } finally {
      unsub();
    }
  });

  it("counts duplicates on a repeated discovery run (no new jobs)", async () => {
    mocks.findDuplicate.mockResolvedValue({ id: "dup" });
    const first = await checkSourceNow(source(), { force: true });
    expect(first.newJobs).toBe(0);
    expect(first.duplicates).toBe(1);
    expect(mocks.ingestJob).not.toHaveBeenCalled();
  });

  it("treats adapter network errors as failures (status error, health updated)", async () => {
    mocks.fetchJson.mockRejectedValue(new Error("unreachable"));
    const failed = await checkSourceNow(source(), { force: true });
    expect(failed.status).toBe("error");
    expect(failed.error).toBeTruthy();
    expect(mocks.recordSourceCheck).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({ ok: false })
    );
  });

  it("treats HTML endpoints as MANUAL_REQUIRED, not failures", async () => {
    mocks.fetchText.mockResolvedValue("<!doctype html><html>...");
    const result = await checkSourceNow(
      { ...source({ id: "s2", discoveryMethod: "OFFICIAL_API" }) },
      { force: true }
    );
    expect(result.status).toBe("manual");
    expect(mocks.recordSourceCheck).toHaveBeenCalledWith(
      "s2",
      expect.objectContaining({ manualRequired: true })
    );
  });

  it("runDiscovery only contacts ok sources and folds the report", async () => {
    mocks.listSources.mockResolvedValue([
      source(),
      source({ id: "b", enabled: false, verified: true }),
      source({ id: "c", enabled: true, verified: false }),
      source({ id: "d", discoveryMethod: "PUBLIC_PAGE" }),
    ]);
    const report = await runDiscovery({ mode: "all" });
    expect(mocks.fetchJson).toHaveBeenCalledTimes(1);
    expect(report.sourcesChecked).toBe(1);
    expect(report.newJobs).toBe(1);
    expect(report.duplicatesSkipped).toBe(0);
    expect(report.ignored).toBe(0);
    expect(report.sourcesUnavailable).toBe(2); // c (unverified+enabled) and d (manual)
    expect(report.perSource).toHaveLength(1);
  });

  it("skips jobs that fail role or eligibility pre-filters", async () => {
    mocks.fetchJson.mockResolvedValue({
      jobs: [
        greenhouseFixture, // Backend Engineer @ Bangalore, India → kept
        { id: 8, title: "Accountant", absolute_url: "https://x/8", content: "" }, // role filtered
        {
          id: 9,
          title: "Backend Engineer II",
          absolute_url: "https://x/9",
          location: { name: "Remote, US only" },
          content: "",
        }, // eligibility filtered
      ],
    });
    mocks.decodeTargetRoles.mockReturnValue(["Backend Engineer"]);
    const result = await checkSourceNow(source(), { force: true });
    expect(result.status).toBe("ok");
    expect(result.newJobs).toBe(1);
    expect(result.skipped).toBe(2);
    expect(mocks.ingestJob).toHaveBeenCalledTimes(1);
  });
});