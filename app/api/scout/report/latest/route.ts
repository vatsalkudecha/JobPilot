import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import {
  buildScoutReport,
  latestScoutReport,
} from "@/services/scout/report";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await latestScoutReport();
  return ok({ report });
}

/** Regenerate the latest completed run's report (optional LLM gap enrichment). */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const withLlm = body?.withLlm === true;
  try {
    const existing = await latestScoutReport();
    const runId = body?.runId ?? existing?.runId;
    if (!runId) {
      return ok({ report: null, message: "No completed Scout run yet." });
    }
    const report = await buildScoutReport(runId, { withLlm });
    return ok({ report });
  } catch (e) {
    return err("Could not build scout report", 500, (e as Error).message);
  }
}