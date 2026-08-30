import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { getSource } from "@/services/job-sources.service";
import { checkSourceNow } from "@/services/job-discovery.service";

export const dynamic = "force-dynamic";

/**
 * Check Now — performs real discovery for one source (including disposition
 * reporting for disabled/unverified/manual sources, which are never contacted).
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const sourceId = body?.sourceId as string | undefined;
  if (!sourceId) return err("sourceId is required");

  const source = await getSource(sourceId);
  if (!source) return err("Source not found", 404);

  try {
    const result = await checkSourceNow(source, { force: true });
    return ok(result);
  } catch (e) {
    return err("Check failed", 500, (e as Error).message);
  }
}