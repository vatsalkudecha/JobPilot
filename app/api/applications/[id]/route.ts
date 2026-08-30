import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { getApplication, addNote } from "@/services/application.service";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const app = await getApplication(params.id);
  if (!app) return err("Application not found", 404);

  // Decode JSON fields for convenient consumption.
  const result = {
    ...app,
    job: app.job
      ? {
          ...app.job,
          analysis: app.job.analysis
            ? {
                ...app.job.analysis,
                responsibilities: safeArr(app.job.analysis.responsibilities),
                requiredSkills: safeArr(app.job.analysis.requiredSkills),
                preferredSkills: safeArr(app.job.analysis.preferredSkills),
                keywords: safeArr(app.job.analysis.keywords),
                atsKeywords: safeArr(app.job.analysis.atsKeywords),
                matchResult: app.job.analysis.matchResult
                  ? JSON.parse(app.job.analysis.matchResult)
                  : null,
              }
            : null,
        }
      : null,
    resumeVersion: app.resumeVersion
      ? {
          ...app.resumeVersion,
          changesSummary: app.resumeVersion.changesSummary
            ? JSON.parse(app.resumeVersion.changesSummary)
            : [],
          tailoredData: app.resumeVersion.tailoredData
            ? JSON.parse(app.resumeVersion.tailoredData)
            : null,
        }
      : null,
    interviewPrep: app.interviewPrep
      ? { ...app.interviewPrep, questions: safeArr(app.interviewPrep.questions) }
      : null,
  };

  return ok({ application: result });
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);
  const note = body?.note as string | undefined;
  if (note) {
    await addNote(params.id, note);
  }
  return ok({ ok: true });
}

function safeArr(s: string | null): string[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
