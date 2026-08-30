import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { uploadMasterResume, getMasterResume } from "@/services/resume.service";
import { getProfile } from "@/services/profile.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const resume = await getMasterResume();
  const profile = await getProfile();
  const parsed = resume?.parsedData ? JSON.parse(resume.parsedData) : null;
  return ok({
    resume: resume ? { ...resume, parsedData: undefined } : null,
    hasResume: !!resume,
    parsed,
    profile,
  });
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return err("No file provided (expected multipart form field 'file').");
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileName = file.name;

    const result = await uploadMasterResume({ fileName, buffer });
    return ok({
      resume: result.resume,
      parsed: result.parsed,
      textPreview: result.text.slice(0, 500),
    });
  } catch (e) {
    return err("Resume processing failed", 500, (e as Error).message);
  }
}
