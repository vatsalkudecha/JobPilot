import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { setSourceState, getSource } from "@/services/job-sources.service";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);

  const patch: { enabled?: boolean; verified?: boolean; discoveryMethod?: string } = {};
  if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body?.verified === "boolean") patch.verified = body.verified;
  if (typeof body?.discoveryMethod === "string" && body.discoveryMethod) {
    patch.discoveryMethod = body.discoveryMethod;
  }

  if (Object.keys(patch).length === 0) {
    return err("Nothing to update");
  }
  // Enabling discovery requires verification first (safety rule).
  if (patch.enabled === true && patch.verified !== true) {
    const existing = await getSource(params.id);
    if (!existing) return err("Source not found", 404);
    if (!existing.verified) {
      return err("Source is not verified. Verify it before enabling automated discovery.", 403);
    }
  }

  try {
    const updated = await setSourceState(params.id, patch);
    return ok({ source: updated });
  } catch (e) {
    return err("Failed to update source", 500, (e as Error).message);
  }
}