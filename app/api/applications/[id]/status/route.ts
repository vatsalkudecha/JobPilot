import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { transitionTo } from "@/services/application.service";
import { guardReadyToApply } from "@/services/workflow.service";
import { isStatus } from "@/services/application/state";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);
  const status = body?.status as string | undefined;
  if (!status || !isStatus(status)) return err("Valid target status is required");

  try {
    // Moving a job into the application workflow requires eligibility approval.
    if (status === "READY_TO_APPLY") {
      await guardReadyToApply(params.id, { eligibilityConfirmed: body?.eligibilityConfirmed === true });
    }
    const updated = await transitionTo(params.id, status);
    return ok({ application: updated });
  } catch (e) {
    return err("Status transition failed", 400, (e as Error).message);
  }
}
