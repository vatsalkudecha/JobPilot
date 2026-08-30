import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { approveApplication } from "@/services/workflow.service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);
  try {
    const updated = await approveApplication(params.id, {
      eligibilityConfirmed: body?.eligibilityConfirmed === true,
    });
    return ok({ application: updated });
  } catch (e) {
    return err("Approval failed", 500, (e as Error).message);
  }
}
