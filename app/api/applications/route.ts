import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { listApplications, getDashboardMetrics } from "@/services/analytics.service";
import { runFullAnalysis } from "@/services/workflow.service";
import { checkOllama } from "@/lib/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const apps = await listApplications({
    status: params.get("status") ?? undefined,
    portal: params.get("portal") ?? undefined,
    company: params.get("company") ?? undefined,
    q: params.get("q") ?? undefined,
  });
  return ok({ applications: apps });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const jobId = body?.jobId as string | undefined;
  if (!jobId) return err("jobId is required");

  // Verify Ollama is available before starting a long analysis.
  const ollama = await checkOllama();
  if (!ollama.ok) {
    return err(`AI unavailable. ${ollama.error ?? ""}`, 503);
  }

  try {
    const result = await runFullAnalysis(jobId);
    return ok(result);
  } catch (e) {
    return err("Analysis workflow failed", 500, (e as Error).message);
  }
}
