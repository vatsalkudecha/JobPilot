import { describe, it, expect } from "vitest";

import {
  normalizeWorkModePref,
  jobWorkMode,
  companyDisallowed,
  companyPreferred,
  roleTargetMatches,
  isRemoteCapable,
  passesLocationFilter,
  passesWorkModeFilter,
  passesSalaryFilter,
  applyDeterministicFilters,
  type ProfileScoutPrefs,
  type ScoutJobView,
} from "@/services/scout/filters";

const PREF = (over: Partial<ProfileScoutPrefs> = {}): ProfileScoutPrefs => ({
  targetRoles: [],
  preferredTech: [],
  preferredCompanies: [],
  excludedCompanies: [],
  preferredLocations: [],
  workModes: [],
  minSalary: null,
  maxSalary: null,
  relocationOk: false,
  ...over,
});

const JOB = (over: Partial<ScoutJobView> = {}): ScoutJobView => ({
  role: "Backend Engineer",
  company: "Acme",
  location: "Bengaluru, India",
  workMode: "Remote",
  salaryMin: null,
  salaryMax: null,
  closedAt: null,
  ...over,
});

describe("normalizeWorkModePref", () => {
  it("maps remote variants to remote", () => {
    expect(normalizeWorkModePref("Remote")).toBe("remote");
    expect(normalizeWorkModePref(" Work from home")).toBe("remote");
    expect(normalizeWorkModePref("WFH")).toBe("remote");
  });

  it("maps hybrid and on-site variants", () => {
    expect(normalizeWorkModePref("Hybrid")).toBe("hybrid");
    expect(normalizeWorkModePref("On-site")).toBe("on-site");
    expect(normalizeWorkModePref("Onsite")).toBe("on-site");
    expect(normalizeWorkModePref("Office")).toBe("on-site");
  });

  it("is undefined when the signal is unknown", () => {
    expect(normalizeWorkModePref("")).toBeUndefined();
    expect(normalizeWorkModePref("Tuesday")).toBeUndefined();
  });
});

describe("jobWorkMode", () => {
  it("derives the job work mode from a stored string", () => {
    expect(jobWorkMode("Hybrid")).toBe("hybrid");
    expect(jobWorkMode(null)).toBeUndefined();
  });
});

describe("companyDisallowed", () => {
  it("allows when there are no exclusions", () => {
    expect(companyDisallowed("Acme", [])).toBe(false);
  });

  it("matches exclusions against a normalized company name", () => {
    expect(companyDisallowed("Acme Inc.", ["acme"])).toBe(true);
    expect(companyDisallowed("Acme Inc.", ["ACME!"] )).toBe(true);
  });

  it("rejects empty company strings", () => {
    expect(companyDisallowed("", ["acme"])).toBe(false);
    expect(companyDisallowed("   ", ["acme"])).toBe(false);
  });
});

describe("companyPreferred", () => {
  it("is unconstrained when no preference is set", () => {
    expect(companyPreferred("Acme", [])).toBe(true);
  });

  it("is true only when a preferred company matches", () => {
    expect(companyPreferred("Acme Labs", ["acme"])).toBe(true);
    expect(companyPreferred("Globex", ["acme"])).toBe(false);
  });
});

describe("roleTargetMatches", () => {
  it("is unconstrained when no target roles are set", () => {
    expect(roleTargetMatches("Anything", [])).toBe(true);
  });

  it("matches semantically against target roles", () => {
    expect(roleTargetMatches("Senior Backend Engineer", ["Backend Engineer"])).toBe(true);
    expect(roleTargetMatches("Frontend Engineer", ["Backend Engineer"])).toBe(false);
  });
});

describe("location filter", () => {
  it("passes when there is no location preference", () => {
    expect(passesLocationFilter(JOB(), PREF())).toBe(true);
  });

  it("passes remote-capable jobs regardless of listed city", () => {
    const prefs = PREF({ preferredLocations: ["Bengaluru"] });
    expect(passesLocationFilter(JOB({ location: "Mumbai, India", workMode: "Remote" }), prefs)).toBe(true);
  });

  it("passes jobs whose location contains a preferred city", () => {
    const prefs = PREF({ preferredLocations: ["bengaluru"] });
    expect(passesLocationFilter(JOB({ workMode: "On-site" }), prefs)).toBe(true);
  });

  it("filters on-site jobs outside preferred cities", () => {
    const prefs = PREF({ preferredLocations: ["Bengaluru"] });
    expect(
      passesLocationFilter(JOB({ location: "Mumbai, India", workMode: "On-site" }), prefs)
    ).toBe(false);
  });

  it("passes jobs with no location signal (still possibly remote)", () => {
    const prefs = PREF({ preferredLocations: ["Bengaluru"] });
    expect(passesLocationFilter(JOB({ location: null, workMode: null }), prefs)).toBe(true);
  });
});

describe("work-mode filter", () => {
  it("passes when no preference is set", () => {
    expect(passesWorkModeFilter(JOB(), PREF())).toBe(true);
  });

  it("passes a job that matches the preferred mode", () => {
    expect(passesWorkModeFilter(JOB({ workMode: "Hybrid" }), PREF({ workModes: ["hybrid"] }))).toBe(true);
  });

  it("filters a job whose mode clearly contradicts the preference", () => {
    expect(
      passesWorkModeFilter(JOB({ workMode: "On-site" }), PREF({ workModes: ["remote"] }))
    ).toBe(false);
  });

  it("passes unknown work modes instead of dropping them", () => {
    expect(passesWorkModeFilter(JOB({ workMode: null }), PREF({ workModes: ["remote"] }))).toBe(true);
  });
});

describe("salary filter", () => {
  it("passes when no salary preference is set", () => {
    expect(passesSalaryFilter(JOB(), PREF())).toBe(true);
    expect(passesSalaryFilter(JOB({ salaryMax: 50 }), PREF())).toBe(true);
  });

  it("respects a minimum on the advertised max", () => {
    const prefs = PREF({ minSalary: 100_000 });
    expect(passesSalaryFilter(JOB({ salaryMax: 80_000 }), prefs)).toBe(false);
    expect(passesSalaryFilter(JOB({ salaryMax: 120_000 }), prefs)).toBe(true);
  });

  it("respects a maximum on the advertised min", () => {
    const prefs = PREF({ maxSalary: 100_000 });
    expect(passesSalaryFilter(JOB({ salaryMin: 150_000 }), prefs)).toBe(false);
    expect(passesSalaryFilter(JOB({ salaryMin: 80_000 }), prefs)).toBe(true);
  });

  it("never rejects on missing salary signal", () => {
    expect(passesSalaryFilter(JOB(), PREF({ minSalary: 100_000 }))).toBe(true);
    expect(passesSalaryFilter(JOB(), PREF({ maxSalary: 100_000 }))).toBe(true);
  });
});

describe("applyDeterministicFilters", () => {
  it("rejects on the hard veto (excluded company) before anything else", () => {
    const r = applyDeterministicFilters(JOB(), PREF({ excludedCompanies: ["acme"] }));
    expect(r.accepted).toBe(false);
    expect(r.skippedFor[0]).toContain("excluded");
  });

  it("rejects when the role does not match target roles", () => {
    const r = applyDeterministicFilters(
      JOB({ role: "Barista" }),
      PREF({ targetRoles: ["Backend Engineer"] })
    );
    expect(r.accepted).toBe(false);
    expect(r.skippedFor[0]).toContain("Role");
  });

  it("rejects on location preference", () => {
    const r = applyDeterministicFilters(
      JOB({ location: "Mumbai, India", workMode: "On-site" }),
      PREF({ preferredLocations: ["Bengaluru"] })
    );
    expect(r.accepted).toBe(false);
    expect(r.skippedFor[0]).toContain("Location");
  });

  it("rejects on conflicting work mode", () => {
    const r = applyDeterministicFilters(
      JOB({ workMode: "On-site" }),
      PREF({ workModes: ["remote"] })
    );
    expect(r.accepted).toBe(false);
  });

  it("rejects on salary floor", () => {
    const r = applyDeterministicFilters(
      JOB({ salaryMax: 40_000 }),
      PREF({ minSalary: 100_000 })
    );
    expect(r.accepted).toBe(false);
    expect(r.skippedFor[0]).toContain("Salary");
  });

  it("rejects closed jobs", () => {
    const r = applyDeterministicFilters(JOB({ closedAt: new Date() }), PREF());
    expect(r.accepted).toBe(false);
    expect(r.skippedFor[0]).toContain("closed");
  });

  it("accepts a fully matching job with no respected order violations", () => {
    const r = applyDeterministicFilters(JOB(), PREF({ preferredCompanies: ["acme"] }));
    expect(r.accepted).toBe(true);
    expect(r.skippedFor).toEqual([]);
  });

  it("is remote-capable only for explicit remote jobs", () => {
    expect(isRemoteCapable(JOB({ workMode: "Remote" }))).toBe(true);
    expect(isRemoteCapable(JOB({ workMode: "On-site" }))).toBe(false);
  });
});