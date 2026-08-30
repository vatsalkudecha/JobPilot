// Job Source Registry — DB-backed runtime source of truth.
//
// `config/job-sources.ts` only seeds initial records. All runtime state lives in
// the `Portal` table: enabled/verified toggles, discovery metadata, and health
// bookkeeping.

import { prisma } from "@/database/client";
import { emit } from "@/lib/events";
import { JOB_SOURCES, validateJobSources } from "@/config/job-sources";
import type { Prisma } from "@prisma/client";

export type SourceRow = Prisma.PortalGetPayload<{}>;

const REQUIRED_SCOPE = [
  "manual",
  "linkedin",
  "naukri",
  "indeed",
  "company careers",
] as const;

/** Upsert the registry config into the DB, preserving existing runtime state. */
export async function seedSourcesFromConfig(): Promise<number> {
  let created = 0;
  for (const s of validateJobSources(JOB_SOURCES)) {
    const existing = await prisma.portal.findUnique({ where: { name: s.company } });
    if (existing) {
      // Merge baseline metadata but never overwrite runtime toggles/health.
      await prisma.portal.update({
        where: { name: s.company },
        data: {
          company: s.company,
          baseUrl: s.careersUrl || existing.baseUrl,
          type: s.sourceType,
          country: s.country,
          discoveryMethod: existing.discoveryMethod === "MANUAL" ? s.discoveryMethod : existing.discoveryMethod,
          allowedAutomationLevel: s.allowedAutomationLevel,
          targetRoles: JSON.stringify(s.targetRoles),
          notes: s.notes ?? existing.notes,
        },
      });
    } else {
      await prisma.portal.create({
        data: {
          name: s.company,
          company: s.company,
          baseUrl: s.careersUrl || null,
          type: s.sourceType,
          country: s.country,
          enabled: s.enabled,
          verified: s.verified,
          discoveryMethod: s.discoveryMethod,
          allowedAutomationLevel: s.allowedAutomationLevel,
          targetRoles: JSON.stringify(s.targetRoles),
          notes: s.notes,
        },
      });
      created++;
    }
  }
  return created;
}

export async function listSources(): Promise<SourceRow[]> {
  return prisma.portal.findMany({ orderBy: [{ enabled: "desc" }, { name: "asc" }] });
}

export async function getSource(id: string): Promise<SourceRow | null> {
  return prisma.portal.findUnique({ where: { id } });
}

/** Runtime toggle — the DB is the source of truth. */
export async function setSourceState(
  id: string,
  patch: Partial<{
    enabled: boolean;
    verified: boolean;
    discoveryMethod: string;
    allowedAutomationLevel: string;
    targetRoles: string[];
  }>
): Promise<SourceRow> {
  const targetRoles = patch.targetRoles ? JSON.stringify(patch.targetRoles) : undefined;
  const { targetRoles: _ignored, ...rest } = patch;
  const updated = await prisma.portal.update({
    where: { id },
    data: { ...rest, ...(targetRoles !== undefined ? { targetRoles } : {}) },
  });
  emit("source.updated", { sourceId: id, name: updated.name });
  return updated;
}

export async function isRegistrySource(name: string): Promise<boolean> {
  if (REQUIRED_SCOPE.some((x) => x === name.toLowerCase())) return false;
  const row = await prisma.portal.findUnique({ where: { name } });
  return !!row?.company;
}

/** Whether this source may actually be contacted for automated discovery. */
const AUTOMATABLE_METHODS = new Set([
  "OFFICIAL_API",
  "GREENHOUSE",
  "LEVER",
  "FEED",
  "API",
]);

export function canAutoCheck(source: SourceRow): boolean {
  return (
    source.enabled &&
    source.verified &&
    AUTOMATABLE_METHODS.has(source.discoveryMethod) &&
    !source.autoDisabledUntil
  );
}

export function isAutoDisabled(source: SourceRow): boolean {
  return !!source.autoDisabledUntil && source.autoDisabledUntil.getTime() > Date.now();
}

/**
 * Record the outcome of a discovery run for a source. Repeated failures
 * auto-disable the source so we never keep hammering a failing website.
 * `manualRequired` records a MANUAL_REQUIRED outcome: lastCheckedAt is updated,
 * but it is NOT a failure (does not increment consecutiveFailures).
 */
export async function recordSourceCheck(
  id: string,
  input: {
    ok: boolean;
    jobsFound?: number;
    newJobs?: number;
    error?: string;
    manualRequired?: boolean;
  }
): Promise<SourceRow> {
  const existing = await prisma.portal.findUnique({ where: { id } });
  if (!existing) throw new Error("Source not found");

  const manualRequired = input.manualRequired === true;
  const consecutiveFailures = input.ok
    ? 0
    : existing.consecutiveFailures + (manualRequired ? 0 : 1);
  const autoDisabledUntil =
    input.ok || manualRequired || consecutiveFailures < 3
      ? null
      : new Date(Date.now() + 24 * 60 * 60 * 1000);

  const updated = await prisma.portal.update({
    where: { id },
    data: {
      lastCheckedAt: new Date(),
      lastSuccessfulCheckAt: input.ok ? new Date() : existing.lastSuccessfulCheckAt,
      lastError: input.ok ? null : input.error ?? (manualRequired ? "Manual required" : "Check failed"),
      jobsFoundLastRun: input.ok ? (input.jobsFound ?? 0) : existing.jobsFoundLastRun,
      newJobsLastRun: input.ok ? (input.newJobs ?? 0) : existing.newJobsLastRun,
      consecutiveFailures,
      autoDisabledUntil,
      ...(autoDisabledUntil ? { enabled: false } : {}),
    },
  });

  emit("job.source.checked", {
    sourceId: id,
    ok: input.ok,
    manualRequired,
    jobsFound: input.jobsFound ?? 0,
    autoDisabled: !!autoDisabledUntil,
  });
  if (autoDisabledUntil) {
    emit("source.updated", { sourceId: id, name: updated.name, autoDisabled: true });
  }
  return updated;
}

export function decodeTargetRoles(source: SourceRow): string[] {
  if (!source.targetRoles) return [];
  try {
    const v = JSON.parse(source.targetRoles);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Convenience: (re)seed + list in one call, used by seed and tests. */
export async function syncRegistry() {
  await seedSourcesFromConfig();
  return listSources();
}