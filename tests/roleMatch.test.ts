import { describe, it, expect } from "vitest";
import {
  roleMatches,
  findMatchingTargetRole,
  scoreRoleMatch,
  DEFAULT_TARGET_ROLES,
} from "@/lib/roleMatch";

describe("roleMatches", () => {
  it("matches SDE II to Software Engine Engineer target", () => {
    expect(roleMatches("Software Development Engineer II", "Software Engineer")).toBe(true);
  });

  it("matches fullstack variants", () => {
    expect(roleMatches("Fullstack Developer", "Full Stack Developer")).toBe(true);
    expect(roleMatches("Full Stack Developer", "Fullstack Developer")).toBe(true);
  });

  it("rejects unrelated roles", () => {
    expect(roleMatches("Accountant", "Software Engineer")).toBe(false);
    expect(roleMatches("Product Manager", "Backend Engineer")).toBe(false);
  });

  it("ignores seniority/level noise", () => {
    expect(roleMatches("Senior Backend Engineer L5", "Backend Engineer")).toBe(true);
    expect(roleMatches("Staff SDE III", "Software Development Engineer")).toBe(true);
  });

  it("findMatchingTargetRole returns the first match", () => {
    const r = findMatchingTargetRole("Backend Engineer", DEFAULT_TARGET_ROLES);
    expect(r.matched).toBe(true);
    expect(r.target).toBe("Backend Engineer");
  });
});

describe("scoreRoleMatch", () => {
  it("scores exact target matches high", () => {
    const s = scoreRoleMatch("Senior Backend Engineer", ["Backend Engineer"]);
    expect(s).toBeGreaterThanOrEqual(85);
  });

  it("scores no-target case neutrally", () => {
    expect(scoreRoleMatch("Anything", [])).toBe(50);
  });

  it("scores unrelated roles low", () => {
    const s = scoreRoleMatch("Barista", ["Backend Engineer", "Software Engineer"]);
    expect(s).toBeLessThan(35);
  });
});