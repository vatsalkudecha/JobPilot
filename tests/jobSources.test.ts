import { describe, it, expect } from "vitest";
import {
  JOB_SOURCES,
  JOB_SOURCE_TYPES,
  validateJobSources,
} from "@/config/job-sources";

describe("job source registry", () => {
  it("is non-empty", () => {
    expect(JOB_SOURCES.length).toBeGreaterThan(0);
  });

  it("validates without duplicates", () => {
    expect(() => validateJobSources(JOB_SOURCES)).not.toThrow();
  });

  it("rejects duplicate ids", () => {
    const dup = [...JOB_SOURCES, { ...JOB_SOURCES[0] }];
    expect(() => validateJobSources(dup)).toThrow();
  });

  it("rejects duplicate companies", () => {
    const dup = [
      JOB_SOURCES[0],
      { ...JOB_SOURCES[0], id: "another-id-xyz", name: "Another Name" },
    ];
    expect(() => validateJobSources(dup)).toThrow();
  });

  it("ships every source safe by default: unverified, disabled, MANUAL discovery", () => {
    for (const s of JOB_SOURCES) {
      expect(s.enabled).toBe(false);
      expect(s.verified).toBe(false);
      expect(s.discoveryMethod).toBe("MANUAL");
      expect(s.allowedAutomationLevel).toBeDefined();
      expect(typeof s.careersUrl).toBe("string");
    }
  });

  it("covers the three required registry profiles", () => {
    const types = new Set(JOB_SOURCES.map((s) => s.sourceType));
    expect(types.has("INDIA_PRODUCT")).toBe(true);
    expect(types.has("INTERNATIONAL_PRODUCT")).toBe(true);
    expect(types.has("REMOTE_FIRST")).toBe(true);
  });

  it("uses only known source types", () => {
    for (const s of JOB_SOURCES) {
      expect(JOB_SOURCE_TYPES).toContain(s.sourceType);
    }
  });

  it("includes known remote-first companies", () => {
    const names = JOB_SOURCES.filter((s) => s.sourceType === "REMOTE_FIRST").map((s) => s.company);
    expect(names).toContain("BrowserStack");
    expect(names).toContain("Postman");
  });
});