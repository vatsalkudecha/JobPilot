import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { reanalyzeJob } from "@/services/workflow.service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const result = await reanalyzeJob(params.id);
    return ok(result);
  } catch (e) {
    return err("Analysis failed", 500, (e as Error).message);
  }
}
