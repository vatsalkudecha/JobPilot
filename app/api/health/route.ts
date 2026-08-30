import { NextResponse } from "next/server";
import { checkOllama } from "@/lib/llm";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  const ollama = await checkOllama();
  return NextResponse.json({
    ok: true,
    status: "ok",
    time: new Date().toISOString(),
    ai: ollama,
    model: config.ollamaModel,
  });
}
