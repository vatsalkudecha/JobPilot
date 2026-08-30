import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { recordApplied } from "@/services/workflow.service";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const updated = await recordApplied(params.id);
    return ok({ application: updated });
  } catch (e) {
    return err("Failed to record application", 500, (e as Error).message);
  }
}
