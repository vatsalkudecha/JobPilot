// Scout singleton configuration + cross-process run locking.
//
// Scheduling is strictly opt-in (enabled = false by default). The run lock is
// the single guard shared by every entry point (CLI, /api/scout/run, and the
// in-process ticker) so a manual run and a scheduled run can never race.

import { prisma } from "@/database/client";
import { randomUUID } from "crypto";

export interface ScoutSettingsInput {
  enabled?: boolean;
  cadenceMinutes?: number;
  mode?: "all" | "high_priority" | "selected";
  maxAnalysesPerRun?: number;
}

export const SCOUT_SETTINGS_ID = "scout";
export const SCOUT_DEFAULTS = {
  enabled: false,
  cadenceMinutes: 1440, // once a day
  mode: "all" as const,
  maxAnalysesPerRun: 10,
};

/** Fixed row id singleton. Creates defaults on first access. */
export async function getScoutSettings() {
  return prisma.scoutSettings.upsert({
    where: { id: SCOUT_SETTINGS_ID },
    update: {},
    create: {
      id: SCOUT_SETTINGS_ID,
      enabled: SCOUT_DEFAULTS.enabled,
      cadenceMinutes: SCOUT_DEFAULTS.cadenceMinutes,
      mode: SCOUT_DEFAULTS.mode,
      maxAnalysesPerRun: SCOUT_DEFAULTS.maxAnalysesPerRun,
    },
  });
}

export async function updateScoutSettings(patch: ScoutSettingsInput) {
  // Only compute nextRunAt when it is not already set and scheduling gets
  // enabled, or when cadence changes and a run has happened before.
  const existing = await getScoutSettings();
  const data: Record<string, unknown> = {};
  if (patch.enabled !== undefined) data.enabled = patch.enabled;
  if (patch.cadenceMinutes !== undefined) data.cadenceMinutes = patch.cadenceMinutes;
  if (patch.mode !== undefined) data.mode = patch.mode;
  if (patch.maxAnalysesPerRun !== undefined) {
    data.maxAnalysesPerRun = Math.max(0, Math.min(50, patch.maxAnalysesPerRun));
  }

  const cadence = (patch.cadenceMinutes ?? existing.cadenceMinutes) * 60_000;
  const nextEnabled = patch.enabled ?? existing.enabled;
  const lastRunAt = existing.lastRunAt;

  if (nextEnabled && !existing.nextRunAt) {
    data.nextRunAt = computeNextRunAt(lastRunAt ?? new Date(), cadence, new Date());
  } else if (nextEnabled && patch.cadenceMinutes !== undefined && lastRunAt) {
    data.nextRunAt = computeNextRunAt(lastRunAt, cadence, new Date());
  }

  const updated = await prisma.scoutSettings.update({
    where: { id: SCOUT_SETTINGS_ID },
    data,
  });
  return updated;
}

/** next run = last run + cadence; without a past run, one cadence ahead of now. */
export function computeNextRunAt(
  lastRunAt: Date | null,
  cadenceMs: number,
  now: Date = new Date()
): Date {
  const base = lastRunAt ?? now;
  const candidate = new Date(base.getTime() + cadenceMs);
  return candidate > now ? candidate : new Date(now.getTime() + cadenceMs);
}

// ------------------------------------------------------------------
// Run locking (shared across CLI / API / ticker)
// ------------------------------------------------------------------

const LOCK_TTL_MS = 6 * 60 * 60 * 1000; // rescue a stale lock after 6h

export interface RunLock {
  acquired: boolean;
  runLockId?: string;
  reason?: string;
}

/** Attempt to acquire the Scout run lock. Exactly one runner may hold it. */
export async function acquireRunLock(now: Date = new Date()): Promise<RunLock> {
  const settings = await getScoutSettings();
  if (settings.runLockId && settings.runLockAt) {
    const stale = now.getTime() - settings.runLockAt.getTime() > LOCK_TTL_MS;
    if (!stale) {
      return { acquired: false, reason: "A Scout run is already in progress." };
    }
  }
  const runLockId = randomUUID();
  await prisma.scoutSettings.update({
    where: { id: SCOUT_SETTINGS_ID },
    data: { runLockAt: now, runLockId },
  });
  return { acquired: true, runLockId };
}

export async function releaseRunLock(runLockId?: string): Promise<void> {
  const settings = await getScoutSettings();
  if (runLockId && settings.runLockId !== runLockId) return; // lock has moved on
  await prisma.scoutSettings.update({
    where: { id: SCOUT_SETTINGS_ID },
    data: { runLockAt: null, runLockId: null },
  });
}