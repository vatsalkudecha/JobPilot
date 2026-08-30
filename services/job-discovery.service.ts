// Job Discovery — orchestration layer.
//
// This module does NOT contain source-specific fetching/parsing. It selects an
// adapter (services/discovery/adapters/*), normalizes (discovery/normalize),
// dedups (discovery/dedup + jobs.service.findDuplicateJob as the DB authority),
// persists via jobs.service.ingestJob, updates source health, and emits events.
//
// Rules:
//   - Only enabled AND verified sources with an automatable method are contacted.
//   - MANUAL / PUBLIC_PAGE / ASSISTED_BROWSER sources are never contacted and
//     report a "manual" disposition (MANUAL_REQUIRED).
//   - Disabled / unverified sources are never contacted.
//   - No CAPTCHA/bot/auth/rate-limit/robots bypass. No scraping.
//   - Failing sources are tracked via recordSourceCheck; MANUAL_REQUIRED is not
//     a failure and does not increment consecutiveFailures.

import { prisma } from "@/database/client";
import { emit } from "@/lib/events";
import {
  listSources,
  recordSourceCheck,
  decodeTargetRoles,
  isAutoDisabled,
  type SourceRow,
} from "@/services/job-sources.service";
import { ingestJob, recordSeen } from "@/services/jobs.service";
import { getProfile, decodeProfile } from "@/services/profile.service";
import { classifyEligibility } from "@/lib/eligibilityMatch";
import { findMatchingTargetRole } from "@/lib/roleMatch";
import { selectAdapter } from "@/services/discovery";
import {
  dispositionOf,
  dispositionStatus,
  type SourceDisposition,
} from "@/services/discovery";
import { normalizeRawJob, toIngestInput, parseJobsPayload } from "@/services/discovery/normalize";
import { dedupContentHash, buildContentHash, findDuplicate } from "@/services/discovery/dedup";
import { fetchUrlSafe } from "@/services/discovery/http";
import {
  classifyIncoming,
  classifyClosed,
  canDetectClosure,
} from "@/services/scout/classify";
import {
  createSourceScanLog,
  previousSourceScan,
} from "@/services/scout/scanlog";
import type { DiscoveryReportDto, JobSourceCheckDto } from "@/types/api";

export const MIN_RECHECK_MS = 30_000;
export const MAX_JOBS_PER_SOURCE = 50;
const CONCURRENCY_LIMIT = 2;

export interface DiscoveryOptions {
  /** Check all enabled+verified automated sources. */
  mode?: "all" | "high_priority";
  /** Explicit source ids. */
  sourceIds?: string[];
}

/** Pure wrapper around classifyEligibility for the discovery pre-filter. */
export function isEligibleForDiscovery(
  input: { location?: string | null; workMode?: string | null },
  relocationOk = false
): boolean {
  const r = classifyEligibility(
    {
      jobLocation: input.location,
      // Bridge the display form used by the discovery normalizer ("On-site") to
      // the analyzer enum form the eligibility engine compares against ("ON_SITE").
      workMode: toEligibilityWorkMode(input.workMode),
    },
    { baseCountry: "India", relocationOk }
  );
  return r.classification !== "NOT_ELIGIBLE";
}

function toEligibilityWorkMode(workMode?: string | null): string | undefined {
  const v = (workMode ?? "").toLowerCase();
  if (!v) return undefined;
  if (v.includes("remote") || v.includes("from home") || v.includes("wfh")) return "REMOTE";
  if (v.includes("hybrid")) return "HYBRID";
  if (v.includes("on-site") || v.includes("onsite") || v.includes("office")) return "ON_SITE";
  return workMode ?? undefined;
}

/** Pure role filter; empty target list means "accept any role". */
export function passesRoleFilter(role: string, targets: string[]): boolean {
  return targets.length === 0 || findMatchingTargetRole(role, targets).matched;
}

interface CheckContext {
  userTargetRoles?: string[];
  relocationOk?: boolean;
  force?: boolean;
}

/**
 * Perform discovery for a single source and return a compact per-source report.
 * Contact-averse dispositions (manual/disabled/unverified/auto-disabled) are
 * resolved here and reported without ever being contacted.
 */
export async function checkSourceNow(
  source: SourceRow,
  ctx: CheckContext = {}
): Promise<JobSourceCheckDto> {
  const base: JobSourceCheckDto = {
    sourceId: source.id,
    name: source.name,
    status: "ok",
    message: "ok",
    jobsFound: 0,
    newJobs: 0,
    duplicates: 0,
    skipped: 0,
    error: null,
  };

  const disposition = dispositionOf(source);
  if (disposition.disposition !== "ok") {
    return {
      ...base,
      status: dispositionStatus(disposition) as JobSourceCheckDto["status"],
      message: dispositionMessage(disposition, source),
    };
  }

  if (!ctx.force && source.lastCheckedAt && Date.now() - source.lastCheckedAt.getTime() < MIN_RECHECK_MS) {
    base.status = "skipped";
    base.message = "Checked recently; skipped to avoid hammering.";
    return base;
  }

  emit("job.discovery.started", {
    sourceId: source.id,
    name: source.name,
    method: source.discoveryMethod,
  });

  const adapter = selectAdapter(source.discoveryMethod);
  if (!adapter || !adapter.supports(source)) {
    const manual = await markManual(source);
    base.status = "manual";
    base.message = manual.message;
    emit("job.discovery.completed", {
      sourceId: source.id,
      status: "manual",
      jobsFound: 0,
      newJobs: 0,
    });
    return base;
  }

  try {
    const result = await adapter.fetch(source);
    if (!result.ok) {
      if (result.reason === "MANUAL_REQUIRED" || result.reason === "UNSUPPORTED") {
        const manual = await markManual(source, result.message);
        base.status = "manual";
        base.message = manual.message;
      } else {
        const failed = await recordSourceCheck(source.id, {
          ok: false,
          error: result.message,
        });
        base.status = "error";
        base.message = result.message;
        base.error = result.message;
        base.jobsFound = failed.jobsFoundLastRun;
      }
      emit("job.discovery.completed", {
        sourceId: source.id,
        status: base.status,
        jobsFound: base.jobsFound,
        newJobs: base.newJobs,
      });
      return base;
    }

    // Role targets: profile preference wins, then source-level overrides.
    const sourceTargets = decodeTargetRoles(source);
    const targets =
      ctx.userTargetRoles && ctx.userTargetRoles.length > 0
        ? ctx.userTargetRoles
        : sourceTargets ?? [];
    const relocationOk = ctx.relocationOk ?? false;

    let newJobs = 0;
    let duplicates = 0;
    let skipped = 0;

    for (const raw of result.jobs.slice(0, MAX_JOBS_PER_SOURCE)) {
      let rawJob;
      try {
        rawJob = normalizeRawJob(raw as unknown as Record<string, unknown>);
      } catch {
        skipped++;
        continue;
      }
      const input = toIngestInput(rawJob, source);

      // Pre-ingest checks: role + location eligibility (NOT_ELIGIBLE rejected).
      if (!passesRoleFilter(input.role, targets)) {
        skipped++;
        continue;
      }
      if (!isEligibleForDiscovery(input, relocationOk)) {
        skipped++;
        continue;
      }

      // Dedup: DB authority decides (source+sourceJobId -> URL -> hash -> similarity).
      const dup = await findDuplicate(input);
      if (dup) {
        duplicates++;
        continue;
      }

      const ingested = await ingestJob(input);
      if (ingested.created && ingested.job) {
        newJobs++;
        emit("job.discovered", {
          jobId: ingested.job.id,
          source: source.name,
          company: input.company,
          role: input.role,
        });
      } else {
        duplicates++;
      }
    }

    const recorded = await recordSourceCheck(source.id, {
      ok: true,
      jobsFound: result.jobs.length,
      newJobs,
    });

    base.status = "ok";
    base.message = `Checked ${source.name}`;
    base.jobsFound = result.jobs.length;
    base.newJobs = newJobs;
    base.duplicates = duplicates;
    base.skipped = skipped;
    base.error = null;
    if (isAutoDisabled(recorded)) {
      base.status = "skipped";
      base.message = recorded.lastError ?? "Source auto-disabled after repeated failures";
      base.error = recorded.lastError;
    }

    emit("job.discovery.completed", {
      sourceId: source.id,
      status: base.status,
      jobsFound: base.jobsFound,
      newJobs: base.newJobs,
    });
    return base;
  } catch (e) {
    const message = (e as Error).message;
    const failed = await recordSourceCheck(source.id, { ok: false, error: message });
    base.status = "error";
    base.message = message;
    base.error = message;
    base.jobsFound = failed.jobsFoundLastRun;
    emit("job.discovery.failed", {
      sourceId: source.id,
      name: source.name,
      error: message,
    });
    return base;
  }
}

function dispositionMessage(d: SourceDisposition, source: SourceRow): string {
  switch (d.disposition) {
    case "manual":
      return source.discoveryMethod === "PUBLIC_PAGE"
        ? "Public careers page — import manually from the browser (never scraped)."
        : "Manual / assisted-browser discovery — open the careers page and import manually.";
    case "disabled":
      return "Source is disabled.";
    case "unverified":
      return "Source is not verified — manual discovery only.";
    case "auto_disabled":
      return "Source auto-disabled after repeated failures.";
    default:
      return "ok";
  }
}

/** Record a MANUAL_REQUIRED outcome without counting it as a failure. */
async function markManual(source: SourceRow, reason?: string) {
  const message =
    reason ??
    "This source cannot be reached safely; add its jobs manually from the browser.";
  const updated = await recordSourceCheck(source.id, {
    ok: false,
    error: message,
    manualRequired: true,
  });
  return { message, updated };
}

/**
 * Discover jobs across sources. Only enabled AND verified automated sources are
 * contacted, sequentially or with a small concurrency limit. Every source gets
 * a per-source report; the aggregate report counts are folded from the results.
 */
export async function runDiscovery(options: DiscoveryOptions = {}): Promise<DiscoveryReportDto> {
  const all = await listSources();
  const rows = all.filter((s) => !isAutoDisabled(s));

  let candidates = rows.filter((s) => dispositionOf(s).disposition === "ok");

  if (options.mode === "high_priority") {
    const profile = await getProfile();
    const prefs = decodeProfile(profile ?? {});
    const preferred = new Set(prefs.preferredCompanies.map((c) => c.toLowerCase()));
    candidates = candidates.filter((s) =>
      preferred.has((s.company ?? s.name).toLowerCase())
    );
  } else if (options.sourceIds?.length) {
    const ids = new Set(options.sourceIds);
    candidates = candidates.filter((s) => ids.has(s.id));
  }

  const profile = await getProfile();
  const prefs = decodeProfile(profile ?? {});
  const ctx: CheckContext = {
    userTargetRoles: prefs.targetRoles.length > 0 ? prefs.targetRoles : undefined,
    relocationOk: profile?.relocation ?? false,
  };

  const report: DiscoveryReportDto = {
    newJobs: 0,
    duplicatesSkipped: 0,
    matchedPreferences: 0,
    ignored: 0,
    sourcesUnavailable: 0,
    sourcesChecked: 0,
    perSource: [],
  };

  const perSource = await mapLimit(candidates, CONCURRENCY_LIMIT, async (source) => {
    report.sourcesChecked++;
    const result = await checkSourceNow(source, ctx);
    report.newJobs += result.newJobs;
    report.duplicatesSkipped += result.duplicates;
    report.ignored += result.skipped;
    report.matchedPreferences += result.newJobs;
    return result;
  });
  report.perSource = perSource;

  report.sourcesUnavailable = rows.filter(
    (s) => s.enabled && dispositionOf(s).disposition !== "ok"
  ).length;

  return report;
}

// ==================================================================
// JOB SCOUT incremental mode.
// ==================================================================

export interface ScoutCheckContext extends CheckContext {
  runId?: string | null;
}

function scoutBase(source: SourceRow): JobSourceCheckDto {
  return {
    sourceId: source.id,
    name: source.name,
    status: "ok",
    message: "ok",
    jobsFound: 0,
    newJobs: 0,
    duplicates: 0,
    skipped: 0,
    error: null,
    fullListing: false,
    classified: { new: 0, existing: 0, updated: 0, closed: 0 },
  };
}

/**
 * Incremental scout scan of one source. Same contact-averse rules as normal
 * discovery, but instead of blindly skipping duplicates it classifies them
 * NEW / EXISTING / UPDATED (and detects CLOSED when both surrounding scans
 * were complete listings). Presence in the listing is always recorded so that
 * eligibility/role filtering can never fake a closure.
 */
export async function checkSourceScout(
  source: SourceRow,
  ctx: ScoutCheckContext = {}
): Promise<JobSourceCheckDto> {
  const base = scoutBase(source);

  const disposition = dispositionOf(source);
  if (disposition.disposition !== "ok") {
    return {
      ...base,
      status: dispositionStatus(disposition) as JobSourceCheckDto["status"],
      message: dispositionMessage(disposition, source),
    };
  }

  if (!ctx.force && source.lastCheckedAt && Date.now() - source.lastCheckedAt.getTime() < MIN_RECHECK_MS) {
    base.status = "skipped";
    base.message = "Checked recently; skipped to avoid hammering.";
    return base;
  }

  emit("job.scout.source.started", {
    sourceId: source.id,
    name: source.name,
    method: source.discoveryMethod,
  });

  const adapter = selectAdapter(source.discoveryMethod);
  if (!adapter || !adapter.supports(source)) {
    const manual = await markManual(source);
    base.status = "manual";
    base.message = manual.message;
    emit("job.scout.source.failed", {
      sourceId: source.id,
      name: source.name,
      error: manual.message,
    });
    return base;
  }

  try {
    const result = await adapter.fetch(source);
    if (!result.ok) {
      if (result.reason === "MANUAL_REQUIRED" || result.reason === "UNSUPPORTED") {
        const manual = await markManual(source, result.message);
        base.status = "manual";
        base.message = manual.message;
      } else {
        const failed = await recordSourceCheck(source.id, {
          ok: false,
          error: result.message,
        });
        base.status = "error";
        base.message = result.message;
        base.error = result.message;
        base.jobsFound = failed.jobsFoundLastRun;
      }
      emit("job.scout.source.failed", {
        sourceId: source.id,
        name: source.name,
        status: base.status,
        error: base.error ?? base.message,
      });
      return base;
    }

    // Only sources that explicitly prove a COMPLETE listing (Greenhouse/Lever
    // board APIs) may take part in CLOSED detection.
    const fullListing = result.fullListing === true;
    const previous = await previousSourceScan(source.id);
    const previousFullListing = previous?.fullListing === true;
    const previousIds = new Set(previous?.jobIds ?? []);

    const sourceTargets = decodeTargetRoles(source);
    const targets =
      ctx.userTargetRoles && ctx.userTargetRoles.length > 0
        ? ctx.userTargetRoles
        : sourceTargets ?? [];
    const relocationOk = ctx.relocationOk ?? false;

    const seenIds = new Set<string>();
    let newJobs = 0;
    let existing = 0;
    let updated = 0;
    let duplicates = 0;
    let skipped = 0;

    for (const raw of result.jobs.slice(0, MAX_JOBS_PER_SOURCE)) {
      let rawJob;
      try {
        rawJob = normalizeRawJob(raw as unknown as Record<string, unknown>);
      } catch {
        skipped++;
        continue;
      }
      const input = toIngestInput(rawJob, source);

      const dup = await findDuplicate(input);
      if (dup) {
        const tracked = await prisma.job.findFirst({
          where: { id: dup.id, source: input.source },
          select: { id: true, contentHash: true },
        });
        if (!tracked) {
          duplicates++;
          continue;
        }
        // Record presence immediately: a tracked job present in the listing is
        // open, regardless of current eligibility/role filters.
        seenIds.add(tracked.id);

        if (!passesRoleFilter(input.role, targets)) {
          skipped++;
          continue;
        }
        if (!isEligibleForDiscovery(input, relocationOk)) {
          skipped++;
          continue;
        }

        const incomingHash = input.sourceJobId
          ? buildContentHash(input) ?? ""
          : "";
        const cls = classifyIncoming({
          existingContentHash: tracked.contentHash,
          incomingContentHash: incomingHash,
        });
        if (cls === "UPDATED") {
          await recordSeen(tracked.id, { classification: "UPDATED", updates: input });
          updated++;
          emit("job.discovered", {
            jobId: tracked.id,
            source: source.name,
            company: input.company,
            role: input.role,
            classification: "UPDATED",
          });
        } else {
          await recordSeen(tracked.id, { classification: "EXISTING" });
          existing++;
        }
      } else {
        if (!passesRoleFilter(input.role, targets)) {
          skipped++;
          continue;
        }
        if (!isEligibleForDiscovery(input, relocationOk)) {
          skipped++;
          continue;
        }
        const ingested = await ingestJob(input);
        if (ingested.created && ingested.job) {
          seenIds.add(ingested.job.id);
          await prisma.job.update({
            where: { id: ingested.job.id },
            data: { lastClassification: "NEW" },
          });
          newJobs++;
          emit("job.discovered", {
            jobId: ingested.job.id,
            source: source.name,
            company: input.company,
            role: input.role,
            classification: "NEW",
          });
        } else {
          duplicates++;
        }
      }
    }

    // CLOSED: tracked (non-closed) rows of this source absent from a full
    // listing, and present in the previous full listing.
    let closed = 0;
    if (canDetectClosure(previousFullListing, fullListing)) {
      const trackedRows = await prisma.job.findMany({
        where: { source: source.name, closedAt: null },
        select: { id: true },
      });
      for (const t of trackedRows) {
        if (seenIds.has(t.id)) continue;
        if (
          classifyClosed({
            previousFullListing,
            currentFullListing: fullListing,
            inPreviousScan: previousIds.has(t.id),
            inCurrentScan: false,
            wasAlreadyClosed: false,
          })
        ) {
          await prisma.job.update({
            where: { id: t.id },
            data: { closedAt: new Date(), lastCheckedAt: new Date(), lastClassification: "CLOSED" },
          });
          closed++;
          emit("job.closed", { jobId: t.id, source: source.name });
        }
      }
    }

    await createSourceScanLog({
      sourceId: source.id,
      sourceName: source.name,
      runId: ctx.runId,
      fullListing,
      jobIds: Array.from(seenIds),
    });

    const recorded = await recordSourceCheck(source.id, {
      ok: true,
      jobsFound: result.jobs.length,
      newJobs: newJobs + updated,
    });

    base.status = "ok";
    base.message = `Scanned ${source.name}`;
    base.jobsFound = result.jobs.length;
    base.newJobs = newJobs + updated;
    base.duplicates = duplicates + existing;
    base.skipped = skipped;
    base.error = null;
    base.fullListing = fullListing;
    base.classified = { new: newJobs, existing, updated, closed };
    if (isAutoDisabled(recorded)) {
      base.status = "skipped";
      base.message = recorded.lastError ?? "Source auto-disabled after repeated failures";
      base.error = recorded.lastError;
    }

    emit("job.scout.source.completed", {
      sourceId: source.id,
      status: base.status,
      jobsFound: base.jobsFound,
      newJobs: base.newJobs,
      classified: base.classified,
      fullListing,
    });
    return base;
  } catch (e) {
    const message = (e as Error).message;
    const failed = await recordSourceCheck(source.id, { ok: false, error: message });
    base.status = "error";
    base.message = message;
    base.error = message;
    base.jobsFound = failed.jobsFoundLastRun;
    emit("job.scout.source.failed", {
      sourceId: source.id,
      name: source.name,
      error: message,
    });
    return base;
  }
}

/**
 * Run an incremental scout pass across sources. Candidates, mode filtering and
 * concurrency mirror runDiscovery; classification replaces skipping.
 */
export async function runDiscoveryScout(
  options: DiscoveryOptions & { runId?: string | null } = {}
): Promise<DiscoveryReportDto> {
  const all = await listSources();
  const rows = all.filter((s) => !isAutoDisabled(s));

  let candidates = rows.filter((s) => dispositionOf(s).disposition === "ok");

  if (options.mode === "high_priority") {
    const profile = await getProfile();
    const prefs = decodeProfile(profile ?? {});
    const preferred = new Set(prefs.preferredCompanies.map((c) => c.toLowerCase()));
    candidates = candidates.filter((s) =>
      preferred.has((s.company ?? s.name).toLowerCase())
    );
  } else if (options.sourceIds?.length) {
    const ids = new Set(options.sourceIds);
    candidates = candidates.filter((s) => ids.has(s.id));
  }

  const profile = await getProfile();
  const prefs = decodeProfile(profile ?? {});
  const ctx: ScoutCheckContext = {
    userTargetRoles: prefs.targetRoles.length > 0 ? prefs.targetRoles : undefined,
    relocationOk: profile?.relocation ?? false,
    runId: options.runId ?? null,
  };

  const report: DiscoveryReportDto = {
    newJobs: 0,
    duplicatesSkipped: 0,
    matchedPreferences: 0,
    ignored: 0,
    sourcesUnavailable: 0,
    sourcesChecked: 0,
    perSource: [],
  };

  const perSource = await mapLimit(candidates, CONCURRENCY_LIMIT, async (source) => {
    report.sourcesChecked++;
    const result = await checkSourceScout(source, ctx);
    report.newJobs += result.newJobs;
    report.duplicatesSkipped += result.duplicates;
    report.ignored += result.skipped;
    report.matchedPreferences += result.newJobs;
    return result;
  });
  report.perSource = perSource;

  report.sourcesUnavailable = rows.filter(
    (s) => s.enabled && dispositionOf(s).disposition !== "ok"
  ).length;

  return report;
}

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await fn(items[idx]);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

export { normalizeRawJob, toIngestInput, parseJobsPayload, dedupContentHash, fetchUrlSafe };
export const _internal = { normalizeRawJob, toIngestInput, parseJobsPayload }; // tested surface