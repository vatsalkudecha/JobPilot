import { describe, it, expect } from "vitest";

import {
  recommendationBand,
  computeRecommendation,
  profileFingerprint,
  RECOMMENDATION_ORDER,
  type RecommendationInput,
} from "@/services/scout/recommendation";

const INPUT = (over: Partial<RecommendationInput> = {}): RecommendationInput => ({
  overallScore: 70,
  eligibility: "ELIGIBLE",
  matchingSkills: ["React", "Node.js"],
  partialMatches: ["TypeScript"],
  missingSkills: ["Kubernetes"],
  requiredSkills: ["Kubernetes"],
  preferredTech: ["React"],
  relocationOk: true,
  ...over,
});

describe("recommendationBand (deterministic, no AI)", () => {
  it("hard-vetoes NOT_ELIGIBLE regardless of score", () => {
    expect(
      recommendationBand({ overallScore: 95, eligibility: "NOT_ELIGIBLE" })
    ).toBe("NOT_RECOMMENDED");
  });

  it("caps unconfirmed POSSIBLY_ELIGIBLE/UNKNOWN at CONSIDER", () => {
    expect(
      recommendationBand({ overallScore: 90, eligibility: "POSSIBLY_ELIGIBLE" })
    ).toBe("CONSIDER");
    expect(
      recommendationBand({ overallScore: 90, eligibility: "UNKNOWN" })
    ).toBe("CONSIDER");
    expect(
      recommendationBand({ overallScore: 30, eligibility: "UNKNOWN" })
    ).toBe("CONSIDER");
  });

  it("lets a user confirmation lift POSSIBLY_ELIGIBLE", () => {
    expect(
      recommendationBand({ overallScore: 80, eligibility: "POSSIBLY_ELIGIBLE", eligibilityConfirmed: true })
    ).toBe("STRONGLY_RECOMMENDED");
  });

  it("bands ELIGIBLE by score", () => {
    expect(recommendationBand({ overallScore: 75, eligibility: "ELIGIBLE" })).toBe("STRONGLY_RECOMMENDED");
    expect(recommendationBand({ overallScore: 74, eligibility: "ELIGIBLE" })).toBe("RECOMMENDED");
    expect(recommendationBand({ overallScore: 60, eligibility: "ELIGIBLE" })).toBe("RECOMMENDED");
    expect(recommendationBand({ overallScore: 59, eligibility: "ELIGIBLE" })).toBe("CONSIDER");
    expect(recommendationBand({ overallScore: 45, eligibility: "ELIGIBLE" })).toBe("CONSIDER");
    expect(recommendationBand({ overallScore: 44, eligibility: "ELIGIBLE" })).toBe("NOT_RECOMMENDED");
  });
});

describe("computeRecommendation", () => {
  it("narrates strengths from matched evidence", () => {
    const out = computeRecommendation(INPUT());
    expect(out.strengths).toEqual(
      expect.arrayContaining([expect.stringContaining("You match 2 key skills")])
    );
    expect(out.strengths).toEqual(
      expect.arrayContaining([expect.stringContaining("eligible for you")])
    );
  });

  it("flags unhit required skills as concerns", () => {
    const out = computeRecommendation(INPUT());
    expect(out.potentialConcerns).toEqual(
      expect.arrayContaining([expect.stringContaining("required skill")])
    );
  });

  it("mentions explicit confirmation instead of eligibility for confirmed statuses", () => {
    const out = computeRecommendation(INPUT({ eligibility: "POSSIBLY_ELIGIBLE", eligibilityConfirmed: true }));
    expect(out.strengths).toEqual(
      expect.arrayContaining([expect.stringContaining("confirmed")])
    );
    expect(out.potentialConcerns).not.toEqual(
      expect.arrayContaining([expect.stringContaining("needs your confirmation")])
    );
  });

  it("flags unconfirmed eligibility as a concern but stays CONSIDER", () => {
    const out = computeRecommendation(INPUT({ eligibility: "UNKNOWN", overallScore: 95 }));
    expect(out.recommendation).toBe("CONSIDER");
    expect(out.potentialConcerns).toEqual(
      expect.arrayContaining([expect.stringContaining("could not be confirmed")])
    );
  });

  it("mentions role and company preference signals when present", () => {
    const out = computeRecommendation(
      INPUT({ targetRoleHit: true, preferredCompanyHit: true })
    );
    expect(out.strengths).toEqual(
      expect.arrayContaining([expect.stringContaining("Role and company align")])
    );
    expect(out.whyThisJobMatches).toEqual(
      expect.arrayContaining([
        expect.stringContaining("target role"),
        expect.stringContaining("company you prefer"),
      ])
    );
  });

  it("limits missing skills impact to the strongest few", () => {
    const missing = ["a", "b", "c", "d", "e", "f", "g"];
    const out = computeRecommendation(INPUT({ missingSkills: missing }));
    expect(out.missingSkills.length).toBeLessThanOrEqual(5);
  });

  it("produces a stable why-message for a plain match", () => {
    const out = computeRecommendation(INPUT({ matchingSkills: ["React"] }));
    expect(out.whyThisJobMatches).toEqual(
      expect.arrayContaining([expect.stringContaining("Strong coverage")])
    );
  });

  it("adds a salary concern when max is below min", () => {
    const out = computeRecommendation(INPUT({ salaryMin: 300_000, salaryMax: 200_000 }));
    expect(out.potentialConcerns).toEqual(
      expect.arrayContaining([expect.stringContaining("salary")])
    );
  });
});

describe("profileFingerprint", () => {
  const prefs = {
    targetRoles: ["Backend Engineer"],
    preferredTech: ["Node.js"],
    preferredCompanies: ["Acme"],
    excludedCompanies: [],
    preferredLocations: ["Bengaluru"],
    workModes: ["remote"],
    minSalary: 100_000,
    maxSalary: null,
    relocationOk: true,
  };

  it("is stable for identical inputs", () => {
    expect(profileFingerprint(prefs)).toBe(profileFingerprint({ ...prefs }));
  });

  it("changes when a preference changes", () => {
    expect(profileFingerprint(prefs)).not.toBe(
      profileFingerprint({ ...prefs, relocationOk: false })
    );
    expect(profileFingerprint(prefs)).not.toBe(
      profileFingerprint({ ...prefs, targetRoles: ["Data Scientist"] })
    );
  });

  it("is order-sensitive within lists (cache key must invalidate)", () => {
    expect(profileFingerprint(prefs)).not.toBe(
      profileFingerprint({ ...prefs, preferredTech: ["React", "Node.js"] })
    );
  });

  it("RECOMMENDATION_ORDER lists high-to-low", () => {
    expect(RECOMMENDATION_ORDER[0]).toBe("STRONGLY_RECOMMENDED");
    expect(RECOMMENDATION_ORDER[3]).toBe("NOT_RECOMMENDED");
  });
});