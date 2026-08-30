import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { ingestJob } from "@/services/jobs.service";
import { listJobs } from "@/services/analytics.service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const jobs = await listJobs({
    status: params.get("status") ?? undefined,
    q: params.get("q") ?? undefined,
    location: params.get("location") ?? undefined,
    eligibility: params.get("eligibility") ?? undefined,
  });
  return ok({ jobs });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return err("Invalid body");
  const { company, role, jobDescriptionRaw } = body as {
    company?: string;
    role?: string;
    jobDescriptionRaw?: string;
  };
  if (!company || !role || !jobDescriptionRaw) {
    return err("company, role, and jobDescriptionRaw are required");
  }

  try {
    const result = await ingestJob({
      source: (body as { source?: string }).source ?? "Manual",
      sourceJobId: (body as { sourceJobId?: string }).sourceJobId,
      jobUrl: (body as { jobUrl?: string }).jobUrl,
      company,
      companyUrl: (body as { companyUrl?: string }).companyUrl,
      role,
      location: (body as { location?: string }).location,
      workMode: (body as { workMode?: string }).workMode,
      salaryMin: (body as { salaryMin?: number }).salaryMin,
      salaryMax: (body as { salaryMax?: number }).salaryMax,
      salaryCurrency: (body as { salaryCurrency?: string }).salaryCurrency,
      experienceRequired: (body as { experienceRequired?: string }).experienceRequired,
      datePosted: body.datePosted ? new Date(body.datePosted as string) : undefined,
      jobDescriptionRaw,
    });

    if (result.duplicate) return ok({ ...result, duplicate: true });
    return ok(result);
  } catch (e) {
    return err("Failed to ingest job", 500, (e as Error).message);
  }
}
