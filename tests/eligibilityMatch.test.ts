import { describe, it, expect } from "vitest";
import { classifyEligibility, eligibilityScore, ELIGIBILITY_VALUES } from "@/lib/eligibilityMatch";
import { isEligibility } from "@/types/domain";

const BASE = { baseCountry: "India", relocationOk: false };

describe("classifyEligibility (India base)", () => {
  it("example: Bangalore, India -> ELIGIBLE", () => {
    const r = classifyEligibility({ jobLocation: "Bangalore, India" }, BASE);
    expect(r.classification).toBe("ELIGIBLE");
  });

  it("example: Remote India -> ELIGIBLE", () => {
    const r = classifyEligibility({ jobLocation: "Remote India" }, BASE);
    expect(r.classification).toBe("ELIGIBLE");
  });

  it("example: Remote Worldwide -> ELIGIBLE", () => {
    const r = classifyEligibility({ jobLocation: "Remote Worldwide" }, BASE);
    expect(r.classification).toBe("ELIGIBLE");
    expect(r.reason).toMatch(/worldwide/i);
  });

  it("example: Remote, EMEA -> POSSIBLY_ELIGIBLE", () => {
    const r = classifyEligibility({ jobLocation: "Remote, EMEA" }, BASE);
    expect(r.classification).toBe("POSSIBLY_ELIGIBLE");
  });

  it("example: Remote US only -> NOT_ELIGIBLE (reason present)", () => {
    const r = classifyEligibility({ jobLocation: "Remote, US only" }, BASE);
    expect(r.classification).toBe("NOT_ELIGIBLE");
    expect(r.reason).toContain("US");
  });

  it("example: London, UK (on-site) -> NOT_ELIGIBLE without relocation pref", () => {
    const r = classifyEligibility(
      { jobLocation: "London, UK", workMode: "ON_SITE" },
      BASE
    );
    expect(r.classification).toBe("NOT_ELIGIBLE");
    expect(r.reason).toMatch(/not eligible from India|restricted/i);
  });

  it("example: London, UK + relocation ok -> POSSIBLY_ELIGIBLE", () => {
    const r = classifyEligibility(
      { jobLocation: "London, UK", workMode: "ON_SITE" },
      { baseCountry: "India", relocationOk: true }
    );
    expect(r.classification).toBe("POSSIBLY_ELIGIBLE");
  });

  it("example: bare Remote -> UNKNOWN (India eligibility not stated)", () => {
    const r = classifyEligibility({ jobLocation: "Remote", workMode: "REMOTE" }, BASE);
    expect(r.classification).toBe("UNKNOWN");
    expect(r.reason).toMatch(/not stated/i);
  });

  it("never infers; empty posting -> UNKNOWN", () => {
    const r = classifyEligibility({}, BASE);
    expect(r.classification).toBe("UNKNOWN");
  });

  it("does not use company HQ data", () => {
    const r = classifyEligibility(
      { jobLocation: "Remote, US only", countryRestrictedTo: null },
      BASE
    );
    expect(r.classification).toBe("NOT_ELIGIBLE");
  });

  it("respects allowedCountries / worldwideRemote fields from JD analysis", () => {
    const r = classifyEligibility(
      { jobLocation: "Remote", worldwideRemote: true },
      BASE
    );
    expect(r.classification).toBe("ELIGIBLE");
  });

  it("scores align to 100/70/40/10", () => {
    expect(eligibilityScore("ELIGIBLE")).toBe(100);
    expect(eligibilityScore("POSSIBLY_ELIGIBLE")).toBe(70);
    expect(eligibilityScore("UNKNOWN")).toBe(40);
    expect(eligibilityScore("NOT_ELIGIBLE")).toBe(10);
  });

  it("ELIGIBILITY_VALUES match the domain type", () => {
    for (const e of ELIGIBILITY_VALUES) expect(isEligibility(e)).toBe(true);
  });
});