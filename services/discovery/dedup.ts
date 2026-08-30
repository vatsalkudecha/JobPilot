// Deduplication layer.
//
// Responsibilities are strictly separated:
//   - dedupContentHash()  : pure, deterministic content signature (no DB).
//   - buildContentHash()  : hash only when the source provides a stable id.
//   - findDuplicate()     : DEPENDS on jobs.service.findDuplicateJob — the
//                           database-level duplicate authority. This module
//                           only forwards; it never re-implements DB logic.

import { sha256 } from "@/lib/fileUtils";
import { findDuplicateJob, type IngestJobInput } from "@/services/jobs.service";

interface HashInput {
  company: string;
  role: string;
  location?: string;
}

/** Canonical key normalization used by every hash in the app. */
export function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Content signature for a job: company | role | location. Pure and deterministic.
 * Used for quick pre-ingest comparison and tests.
 */
export function dedupContentHash(input: HashInput): string {
  return sha256(
    [input.company, input.role, input.location ?? ""]
      .map((s) => normalize(s))
      .join("|")
  );
}

/**
 * Hash that also folds in sourceJobId, computed only when a stable source id
 * exists (same rule as the ingester's contentHash column).
 */
export function buildContentHash(input: IngestJobInput): string | undefined {
  if (!input.sourceJobId) return undefined;
  return sha256(
    [
      normalize(input.company),
      normalize(input.role),
      normalize(input.location ?? ""),
      input.sourceJobId,
    ].join("|")
  );
}

/**
 * Ask the database-level authority whether `input` already exists.
 * Priority (kept in jobs.service.findDuplicateJob): source+sourceJobId,
 * canonical jobUrl, contentHash, then company+role+location similarity.
 */
export async function findDuplicate(
  input: IngestJobInput
): Promise<{ id: string } | null> {
  return findDuplicateJob(input);
}

export { sha256 };