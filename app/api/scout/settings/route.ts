import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { getScoutSettings, updateScoutSettings } from "@/services/scout/settings";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body) return err("Invalid body");

  const patch: {
    enabled?: boolean;
    cadenceMinutes?: number;
    mode?: "all" | "high_priority" | "selected";
    maxAnalysesPerRun?: number;
  } = {};

  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (body.cadenceMinutes !== undefined) {
    const v = Number(body.cadenceMinutes);
    if (!Number.isFinite(v) || v < 15 || v > 10080) {
      return err("cadenceMinutes must be between 15 and 10080");
    }
    patch.cadenceMinutes = Math.round(v);
  }
  if (body.mode === "all" || body.mode === "high_priority" || body.mode === "selected") {
    patch.mode = body.mode;
  }
  if (body.maxAnalysesPerRun !== undefined) {
    const v = Number(body.maxAnalysesPerRun);
    if (!Number.isFinite(v) || v < 0 || v > 50) {
      return err("maxAnalysesPerRun must be between 0 and 50");
    }
    patch.maxAnalysesPerRun = Math.round(v);
  }

  try {
    const settings = await updateScoutSettings(patch);
    return ok({
      enabled: settings.enabled,
      cadenceMinutes: settings.cadenceMinutes,
      mode: settings.mode,
      maxAnalysesPerRun: settings.maxAnalysesPerRun,
      lastRunAt: settings.lastRunAt?.toISOString() ?? null,
      nextRunAt: settings.nextRunAt?.toISOString() ?? null,
      running: !!settings.runLockId,
    });
  } catch (e) {
    return err("Could not update Scout settings", 500, (e as Error).message);
  }
}

export async function GET() {
  const settings = await getScoutSettings();
  return ok({
    enabled: settings.enabled,
    cadenceMinutes: settings.cadenceMinutes,
    mode: settings.mode,
    maxAnalysesPerRun: settings.maxAnalysesPerRun,
    lastRunAt: settings.lastRunAt?.toISOString() ?? null,
    nextRunAt: settings.nextRunAt?.toISOString() ?? null,
    running: !!settings.runLockId,
  });
}