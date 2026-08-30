import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { getScoutSettings } from "@/services/scout/settings";
import { runScout, listScoutRuns, type ScoutRunMode } from "@/services/scout/service";

export const dynamic = "force-dynamic";

const VALID_MODES: ScoutRunMode[] = ["all", "high_priority", "selected"];

export async function GET() {
  const [settings, runs] = await Promise.all([
    getScoutSettings(),
    listScoutRuns(10),
  ]);
  return ok({
    settings: {
      enabled: settings.enabled,
      cadenceMinutes: settings.cadenceMinutes,
      mode: settings.mode,
      maxAnalysesPerRun: settings.maxAnalysesPerRun,
      lastRunAt: settings.lastRunAt?.toISOString() ?? null,
      nextRunAt: settings.nextRunAt?.toISOString() ?? null,
      running: !!settings.runLockId,
    },
    runs: runs.map((r) => ({
      id: r.id,
      mode: r.mode,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      status: r.status,
      summary: r.summaryJson ? JSON.parse(r.summaryJson) : null,
    })),
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const mode: ScoutRunMode =
    body?.mode && VALID_MODES.includes(body.mode) ? body.mode : "all";
  const sourceIds = Array.isArray(body?.sourceIds)
    ? body.sourceIds.filter((s: unknown): s is string => typeof s === "string")
    : undefined;

  try {
    const result = await runScout({ mode, sourceIds });
    if (result.status === "skipped") {
      return ok(result, { status: 409 });
    }
    return ok(result);
  } catch (e) {
    return err("Scout run failed", 500, (e as Error).message);
  }
}