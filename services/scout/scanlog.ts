// SourceScanLog helpers — evidence of what a scan actually retrieved.
//
// CLOSED classification is only ever allowed when BOTH the previous and the
// current scan of a source were COMPLETE listings (fullListing = true). This
// module persists the seen job-row ids per scan so closure can be computed
// against the previous snapshot rather than assumed.

import { prisma } from "@/database/client";

export interface ScanSnapshot {
  id: string;
  sourceId: string;
  sourceName: string;
  runId: string | null;
  fullListing: boolean;
  jobIds: string[];
  createdAt: Date;
}

export function decodeJobIds(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function createSourceScanLog(input: {
  sourceId: string;
  sourceName: string;
  runId?: string | null;
  fullListing: boolean;
  jobIds: string[];
}): Promise<ScanSnapshot> {
  const row = await prisma.sourceScanLog.create({
    data: {
      sourceId: input.sourceId,
      sourceName: input.sourceName,
      runId: input.runId ?? null,
      fullListing: input.fullListing,
      jobIds: JSON.stringify(input.jobIds),
    },
  });
  return { ...row, jobIds: decodeJobIds(row.jobIds) };
}

/** The most recent COMPLETE scan recorded for a source (used for closure). */
export async function previousSourceScan(sourceId: string): Promise<ScanSnapshot | null> {
  // Prefer the newest full listing; that is the only snapshot closure may rely on.
  const row = await prisma.sourceScanLog.findFirst({
    where: { sourceId, fullListing: true },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return null;
  return { ...row, jobIds: decodeJobIds(row.jobIds) };
}