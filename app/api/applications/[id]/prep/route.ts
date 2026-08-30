import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { generatePrep } from "@/services/workflow.service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const result = await generatePrep(params.id);
    return ok({ prep: result });
  } catch (e) {
    return err("Interview prep generation failed", 500, (e as Error).message);
  }
}
