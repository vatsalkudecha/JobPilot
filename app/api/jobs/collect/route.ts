import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { collectJobs, listCollectableJobIds } from "@/services/collect.service";
import { checkOllama } from "@/lib/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Batch-collect jobs into candidate Applications.
 * Body: { jobIds?: string[], mode?: "new" } — mode "new" auto-selects all
 * pending eligible jobs (no existing Application, not NOT_ELIGIBLE).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    jobIds?: unknown;
    mode?: unknown;
  } | null;

  const mode = typeof body?.mode === "string" ? body.mode : undefined;
  const jobIds: string[] = Array.isArray(body?.jobIds)
    ? (body.jobIds as unknown[]).filter((x): x is string => typeof x === "string")
    : [];

  let ids: string[];
  if (mode === "new") {
    ids = await listCollectableJobIds();
  } else {
    ids = jobIds;
  }
  if (ids.length === 0) return err("No jobs to collect");

  const ollama = await checkOllama();
  if (!ollama.ok) {
    return err(`AI unavailable. ${ollama.error ?? ""}`, 503);
  }

  try {
    const summary = await collectJobs(ids);
    return ok(summary);
  } catch (e) {
    return err("Collection failed", 500, (e as Error).message);
  }
}