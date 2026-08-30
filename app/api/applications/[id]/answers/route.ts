import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { prepareAnswers } from "@/services/workflow.service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);
  const questions = body?.questions as
    | { fieldName: string; fieldType: "field" | "question"; question?: string }[]
    | undefined;
  if (!Array.isArray(questions)) return err("questions[] is required");

  try {
    const answers = await prepareAnswers(params.id, questions);
    return ok({ answers });
  } catch (e) {
    return err("Failed to prepare answers", 500, (e as Error).message);
  }
}
