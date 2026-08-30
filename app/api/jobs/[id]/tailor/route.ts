import { NextRequest, NextResponse } from "next/server";
import { ok, err } from "@/lib/api";
import { createTailoredVersion } from "@/services/resume-version.service";

export const dynamic = "force-dynamic";

/** Job-scoped "Tailor Resume" (before an application exists), e.g. from Scout. */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id) return err("Missing job id");
  try {
    const result = await createTailoredVersion({ jobId: id, applicationId: null });
    return ok({
      versionId: result.version.id,
      versionLabel: result.version.versionLabel,
      filePath: result.files.pdfPath,
      changes: result.tailored.changes,
    });
  } catch (e) {
    const message = (e as Error).message;
    const status = message.includes("Missing job or master resume") ? 422 : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}