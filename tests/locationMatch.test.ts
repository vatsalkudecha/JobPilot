import { describe, it, expect } from "vitest";
import { classifyLocation, LOCATION_BUCKETS } from "@/lib/locationMatch";

describe("classifyLocation", () => {
  it("classifies on-site India roles", () => {
    const sig = classifyLocation("Bangalore, India");
    expect(sig.buckets).toContain("INDIA");
    expect(sig.india).toBe(true);
    expect(sig.countries).toContain("India");
  });

  it("classifies Remote India", () => {
    const sig = classifyLocation("Remote India");
    expect(sig.buckets).toContain("REMOTE_INDIA");
    expect(sig.remote).toBe(true);
  });

  it("classifies Remote Worldwide", () => {
    const sig = classifyLocation("Remote Worldwide");
    expect(sig.buckets).toContain("REMOTE_WORLDWIDE");
    expect(sig.worldwide).toBe(true);
  });

  it("classifies Remote EMEA", () => {
    const sig = classifyLocation("Remote, EMEA");
    expect(sig.buckets).toContain("REMOTE_EMEA");
    expect(sig.regions).toContain("EMEA");
  });

  it("detects US-only restrictions", () => {
    const sig = classifyLocation("Remote, US only");
    expect(sig.restrictedTo).toBe("US");
    expect(sig.buckets).toContain("REMOTE_US");
  });

  it("classifies an on-site UK location as OTHER", () => {
    const sig = classifyLocation("London, UK", "On-site");
    expect(sig.buckets).toContain("OTHER");
    expect(sig.countries).toContain("United Kingdom");
  });

  it("treats bare Remote as remote with no region", () => {
    const sig = classifyLocation("Remote");
    expect(sig.remote).toBe(true);
    expect(sig.regions.length).toBe(0);
    expect(sig.countries.length).toBe(0);
  });

  it("recognizes Indian city names as India evidence (Bangalore == Bengaluru)", () => {
    expect(classifyLocation("Bengaluru").india).toBe(true);
    expect(classifyLocation("Bangalore").india).toBe(true);
    expect(classifyLocation("Mumbai").india).toBe(true);
    expect(classifyLocation("Hyderabad, Telangana").india).toBe(true);
    expect(classifyLocation("Remote in Bengaluru").india).toBe(true);
    for (const loc of ["Bengaluru", "Bangalore", "Hyderabad, Telangana"]) {
      expect(classifyLocation(loc).buckets).toContain("INDIA");
    }
  });

  it("keeps foreign locations unclassified as India", () => {
    expect(classifyLocation("London, UK").india).toBeUndefined();
    expect(classifyLocation("Chicago").india).toBeUndefined();
  });

  it("exposes a stable bucket list", () => {
    expect(LOCATION_BUCKETS).toEqual([
      "INDIA",
      "REMOTE_INDIA",
      "REMOTE_WORLDWIDE",
      "REMOTE_EMEA",
      "REMOTE_EUROPE",
      "REMOTE_APAC",
      "REMOTE_US",
      "REMOTE_INTERNATIONAL",
      "OTHER",
    ]);
  });

  it("does not use company HQ; empty input is OTHER/unknown", () => {
    const sig = classifyLocation(undefined, undefined);
    expect(sig.buckets).toEqual(["OTHER"]);
    expect(sig.remote).toBeUndefined();
    expect(sig.india).toBeUndefined();
  });
});