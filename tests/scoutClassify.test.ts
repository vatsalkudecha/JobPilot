import { describe, it, expect } from "vitest";

import {
  classifyIncoming,
  classifyClosed,
  canDetectClosure,
  isScoutClassification,
} from "@/services/scout/classify";

describe("classifyIncoming", () => {
  it("is NEW when nothing was previously stored", () => {
    expect(classifyIncoming({ existingContentHash: null, incomingContentHash: "a" })).toBe("NEW");
    expect(classifyIncoming({ existingContentHash: undefined, incomingContentHash: "a" })).toBe("NEW");
  });

  it("is EXISTING when content is identical to what we tracked", () => {
    expect(
      classifyIncoming({ existingContentHash: "abc", incomingContentHash: "abc" })
    ).toBe("EXISTING");
  });

  it("is UPDATED when the posting content changed", () => {
    expect(
      classifyIncoming({ existingContentHash: "abc", incomingContentHash: "def" })
    ).toBe("UPDATED");
  });
});

describe("classifyClosed", () => {
  const fullMatrix = (over: Partial<Parameters<typeof classifyClosed>[0]> = {}) =>
    classifyClosed({
      previousFullListing: true,
      currentFullListing: true,
      inPreviousScan: true,
      inCurrentScan: false,
      wasAlreadyClosed: false,
      ...over,
    });

  it("closes a tracked job absent from two complete listings", () => {
    expect(fullMatrix()).toBe(true);
  });

  it("never closes on a partial previous listing (incomplete => no closure)", () => {
    expect(fullMatrix({ previousFullListing: false })).toBe(false);
  });

  it("never closes on a partial current listing", () => {
    expect(fullMatrix({ currentFullListing: false })).toBe(false);
  });

  it("never closes a job absent from the previous scan (first sighting rules)", () => {
    expect(fullMatrix({ inPreviousScan: false })).toBe(false);
  });

  it("does not close a job that is still present", () => {
    expect(fullMatrix({ inCurrentScan: true })).toBe(false);
  });

  it("is idempotent for already-closed jobs", () => {
    expect(fullMatrix({ wasAlreadyClosed: true })).toBe(false);
  });
});

describe("canDetectClosure", () => {
  it("is true only when both scans were complete listings", () => {
    expect(canDetectClosure(true, true)).toBe(true);
    expect(canDetectClosure(true, false)).toBe(false);
    expect(canDetectClosure(false, true)).toBe(false);
    expect(canDetectClosure(false, false)).toBe(false);
  });
});

describe("isScoutClassification", () => {
  it("accepts the four classification values and rejects others", () => {
    for (const c of ["NEW", "EXISTING", "UPDATED", "CLOSED"]) {
      expect(isScoutClassification(c)).toBe(true);
    }
    expect(isScoutClassification("FOO")).toBe(false);
    expect(isScoutClassification("new")).toBe(false);
  });
});