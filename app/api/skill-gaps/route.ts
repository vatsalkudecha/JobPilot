import { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { computeSkillGaps, getSkillGaps } from "@/services/skills.service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const recompute = req.nextUrl.searchParams.get("recompute") === "true";
  const useLlm = req.nextUrl.searchParams.get("llm") !== "false";
  if (recompute) {
    const gaps = await computeSkillGaps(useLlm);
    return ok({ gaps });
  }
  const gaps = await getSkillGaps();
  return ok({ gaps });
}
