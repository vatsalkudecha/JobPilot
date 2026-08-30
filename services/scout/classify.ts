// Pure incremental-discovery classification. No DB, no HTTP, no AI.
//
//   NEW      — never seen before (no prior stored content hash)
//   EXISTING — seen before with identical content
//   UPDATED  — seen before but the content changed
//   CLOSED   — previously tracked job absent from a COMPLETE listing;
//              only allowed when both the previous and the current scan
//              for the source retrieved the full listing.
//
// Classification never decides policy (eligibility, safety). It only reasons
// about content identity.

export type ScoutClassification = "NEW" | "EXISTING" | "UPDATED" | "CLOSED";

export const SCOUT_CLASSIFICATIONS: readonly ScoutClassification[] = [
  "NEW",
  "EXISTING",
  "UPDATED",
  "CLOSED",
];

export function isScoutClassification(s: string): s is ScoutClassification {
  return (SCOUT_CLASSIFICATIONS as readonly string[]).includes(s);
}

export interface IncomingContentProps {
  existingContentHash: string | null | undefined;
  incomingContentHash: string;
}

/**
 * NEW when nothing was previously stored; EXISTING when hashes match;
 * UPDATED when the incoming content differs from what we tracked.
 */
export function classifyIncoming(props: IncomingContentProps): ScoutClassification {
  if (!props.existingContentHash) return "NEW";
  return props.existingContentHash === props.incomingContentHash
    ? "EXISTING"
    : "UPDATED";
}

/**
 * CLOSED is only ever computed for a job that we previously tracked, using the
 * two most recent COMPLETE scans of its source:
 *   - the previous scan must have been a full listing containing the job, and
 *   - the current scan must be a full listing that no longer contains it.
 *
 * Anything partial (API failure, timeout, MANUAL_REQUIRED, pagination limits)
 * makes this return false — an incomplete listing can never close jobs.
 */
export function classifyClosed(input: {
  previousFullListing: boolean;
  currentFullListing: boolean;
  inPreviousScan: boolean;
  inCurrentScan: boolean;
  wasAlreadyClosed: boolean;
}): boolean {
  if (input.wasAlreadyClosed) return false; // idempotent; nothing to recompute
  if (!input.inPreviousScan) return false;
  if (!input.previousFullListing || !input.currentFullListing) return false;
  return !input.inCurrentScan;
}

/** A scan may only produce CLOSED candidates when it was complete. */
export function canDetectClosure(
  previousFullListing: boolean,
  currentFullListing: boolean
): boolean {
  return previousFullListing && currentFullListing;
}