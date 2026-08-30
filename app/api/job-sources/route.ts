import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { listSources, decodeTargetRoles } from "@/services/job-sources.service";
import { runDiscovery } from "@/services/job-discovery.service";
import type { JobSourceDto, DiscoveryReportDto } from "@/types/api";

export const dynamic = "force-dynamic";

function toDto(row: Awaited<ReturnType<typeof listSources>>[number]): JobSourceDto {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    baseUrl: row.baseUrl,
    type: row.type,
    country: row.country,
    enabled: row.enabled,
    verified: row.verified,
    discoveryMethod: row.discoveryMethod,
    allowedAutomationLevel: row.allowedAutomationLevel,
    targetRoles: decodeTargetRoles(row),
    requiresAuth: row.requiresAuth,
    hasApi: row.hasApi,
    notes: row.notes,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastSuccessfulCheckAt: row.lastSuccessfulCheckAt?.toISOString() ?? null,
    lastError: row.lastError,
    jobsFoundLastRun: row.jobsFoundLastRun,
    newJobsLastRun: row.newJobsLastRun,
    consecutiveFailures: row.consecutiveFailures,
    autoDisabledUntil: row.autoDisabledUntil?.toISOString() ?? null,
  };
}

export async function GET() {
  const sources = await listSources();
  return ok({ sources: sources.map(toDto) });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const sourceIds = Array.isArray(body?.sourceIds) ? body.sourceIds : undefined;
  const mode: "all" | "high_priority" | undefined =
    body?.mode === "high_priority" ? "high_priority" : undefined;

  try {
    const report: DiscoveryReportDto = await runDiscovery({ mode, sourceIds });
    return ok(report);
  } catch (e) {
    return err("Discovery failed", 500, (e as Error).message);
  }
}