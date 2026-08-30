import { prisma } from "@/database/client";
import {
  createApplicationForJob,
  transitionTo,
  getApplication,
  upsertAnswers,
  addDocument,
  addEvent,
  saveInterviewPrep,
} from "@/services/application.service";
import { analyzeJob } from "@/services/jobs.service";
import { createTailoredVersion } from "@/services/resume-version.service";
import { coverLetterGenerator } from "@/ai/coverLetterGenerator";
import { interviewPrepGenerator } from "@/ai/interviewPrepGenerator";
import { applicationQuestionAnswerer } from "@/ai/applicationQuestionAnswerer";
import type { ParsedResume, Eligibility } from "@/types/domain";
import { getMasterResume } from "@/services/resume.service";
import fs from "fs";
import path from "path";
import { config } from "@/lib/config";
import { sha256 } from "@/lib/fileUtils";
import { emit } from "@/lib/events";

export const COVER_LETTER_DIR = "cover-letters";

/** Throw if the job cannot legally enter the application workflow. */
export async function assertApplicationEligible(jobId: string): Promise<{
  classification: Eligibility;
  reason: string | null;
}> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { analysis: true },
  });
  if (!job) throw new Error("Job not found");
  const classification: Eligibility =
    (job.analysis?.locationEligibility as Eligibility | null) ?? "UNKNOWN";
  if (classification === "NOT_ELIGIBLE") {
    throw new Error(
      `Job is NOT eligible: ${job.analysis?.eligibilityReason ?? "geographically restricted position."}`
    );
  }
  return {
    classification,
    reason: job.analysis?.eligibilityReason ?? null,
  };
}

/**
 * Run the full automated analysis for a job and produce an Application.
 * Steps: analyze JD -> match -> tailor resume -> mark REVIEW_REQUIRED.
 * Returns the application id and results.
 */
export async function runFullAnalysis(jobId: string) {
  const { match, eligibility } = await analyzeJob(jobId);

  const app = await createApplicationForJob(jobId);

  // NOT_ELIGIBLE jobs never enter the application workflow.
  if (eligibility.classification === "NOT_ELIGIBLE") {
    await addEvent(app.id, "SKIPPED", "Blocked from workflow: job is not eligible (location).");
    await transitionTo(app.id, "SKIPPED");
    emit("application.updated", { applicationId: app.id });
    return {
      application: await getApplication(app.id),
      match,
      version: null,
      skippedEligibility: true,
      eligibility: eligibility.classification,
    };
  }

  await transitionTo(app.id, "MATCHED");

  const version = await createTailoredVersion({
    applicationId: app.id,
    jobId,
  });

  await transitionTo(app.id, "RESUME_READY");

  // Generate cover letter.
  const master = await getMasterResume();
  const parsed: ParsedResume = master?.parsedData ? JSON.parse(master.parsedData) : null;
  const job = await prisma.job.findUnique({ where: { id: jobId } });

  if (parsed && job) {
    try {
      const letter = await coverLetterGenerator({
        fullName: parsed.personal.name,
        resume: JSON.stringify(parsed),
        jobRole: job.role,
        company: job.company,
        jobDescriptionRaw: job.jobDescriptionRaw,
        matching: match.matchingSkills,
        summarizingPoints: [],
      });
      await storeCoverLetter(app.id, letter.body);
    } catch (e) {
      console.error("Cover letter generation skipped:", (e as Error).message);
    }
  }

  // Update match score snapshot.
  await prisma.application.update({
    where: { id: app.id },
    data: { matchScore: match.overallScore },
  });

  await transitionTo(app.id, "REVIEW_REQUIRED");
  emit("application.updated", { applicationId: app.id });

  return { application: await getApplication(app.id), match, version };
}

/**
 * Re-run analysis and artifacts for a job that already has an application.
 * Refreshes JobAnalysis (LLM re-parse + eligibility/skill re-match), regenerates
 * the tailored resume + cover letter, and syncs the match score snapshot.
 *
 * It never forces a status transition backwards: applications already past
 * REVIEW_REQUIRED (approved/applied/etc.) keep their status and only get a
 * timeline event; early-stage applications advance to REVIEW_REQUIRED again,
 * mirroring the first analysis.
 */
export async function reanalyzeJob(jobId: string) {
  const { match, eligibility } = await analyzeJob(jobId);
  const app = await createApplicationForJob(jobId);

  const refresh = async (note: string) => {
    await prisma.application.update({
      where: { id: app.id },
      data: { matchScore: match.overallScore },
    });
    await addEvent(app.id, "REANALYZED", note);
    emit("application.updated", { applicationId: app.id });
  };

  if (eligibility.classification === "NOT_ELIGIBLE") {
    try {
      await transitionTo(app.id, "SKIPPED");
    } catch {
      // Preserve committed statuses (READY_TO_APPLY and later).
    }
    await refresh("Re-analysis: job is NOT eligible (location).");
    return { application: await getApplication(app.id), match, refreshed: false };
  }

  try {
    await createTailoredVersion({ applicationId: app.id, jobId });
    const master = await getMasterResume();
    const parsed: ParsedResume | null = master?.parsedData ? JSON.parse(master.parsedData) : null;
    if (parsed) {
      const job = await prisma.job.findUnique({ where: { id: jobId } });
      if (job) {
        const letter = await coverLetterGenerator({
          fullName: parsed.personal.name,
          resume: JSON.stringify(parsed),
          jobRole: job.role,
          company: job.company,
          jobDescriptionRaw: job.jobDescriptionRaw,
          matching: match.matchingSkills,
          summarizingPoints: [],
        });
        await storeCoverLetter(app.id, letter.body);
      }
    }
    // Advance only while the app has not reached a committed state.
    await transitionTo(app.id, "MATCHED");
    await transitionTo(app.id, "RESUME_READY");
    await transitionTo(app.id, "REVIEW_REQUIRED");
    await refresh("Re-analysis complete: skills, eligibility, and tailored resume refreshed.");
  } catch (e) {
    await refresh(`Analysis refreshed (status preserved): ${(e as Error).message}`);
  }
  return { application: await getApplication(app.id), match, refreshed: true };
}

async function storeCoverLetter(applicationId: string, body: string) {
  const dir = path.join(config.dataDir, COVER_LETTER_DIR);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${applicationId}_cover.txt`);
  fs.writeFileSync(filePath, body, "utf-8");
  await addDocument({
    applicationId,
    kind: "COVER_LETTER",
    filePath,
    fileType: "txt",
    contentHash: sha256(body),
  });
}

/**
 * Prepare application answers from a list of detected form fields/questions.
 */
export async function prepareAnswers(
  applicationId: string,
  questions: { fieldName: string; fieldType: "field" | "question"; question?: string }[]
) {
  const master = await getMasterResume();
  const parsed: ParsedResume = master?.parsedData ? JSON.parse(master.parsedData) : null;

  const profile = await prisma.userProfile.findFirst();
  const profileMap: Record<string, string | undefined> = {
    fullName: profile?.fullName ?? undefined,
    email: profile?.email ?? undefined,
    phone: profile?.phone ?? undefined,
    location: profile?.location ?? undefined,
    linkedin: profile?.linkedin ?? undefined,
    github: profile?.github ?? undefined,
    portfolio: profile?.portfolio ?? undefined,
    yearsExperience: profile?.yearsExperience?.toString(),
    currentCompany: profile?.currentCompany ?? undefined,
    currentTitle: profile?.currentTitle ?? undefined,
    summary: profile?.summary ?? undefined,
    ...(parsed ? { resumeSummary: JSON.stringify(parsed) } : {}),
  };

  const answers = await applicationQuestionAnswerer({
    questions,
    profile: {
      ...profileMap,
      yearsExperience: profileMap.yearsExperience,
    },
    resumeSummary: profile?.summary ?? parsed?.summary ?? "",
  });

  await upsertAnswers(
    applicationId,
    answers.map((a) => ({ ...a, fieldType: a.fieldType }))
  );

  return answers;
}

/**
 * Eligibility gate shared by every path that moves an application to
 * READY_TO_APPLY. Reads the stored job analysis (never re-classifies on the fly).
 *
 * - ELIGIBLE: approval is enough.
 * - POSSIBLY_ELIGIBLE / UNKNOWN: requires the user to explicitly confirm
 *   eligibility (eligibilityConfirmed=true).
 * - NOT_ELIGIBLE: throws — these jobs cannot enter the application workflow.
 */
export async function guardReadyToApply(
  applicationId: string,
  opts: { eligibilityConfirmed?: boolean } = {}
) {
  const app = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { job: { include: { analysis: true } } },
  });
  if (!app) throw new Error("Application not found");

  const classification: Eligibility =
    (app.job.analysis?.locationEligibility as Eligibility | null) ?? "UNKNOWN";
  if (classification === "NOT_ELIGIBLE") {
    throw new Error(
      `Cannot approve: job is NOT eligible (${app.job.analysis?.eligibilityReason ?? "position is geographically restricted"}).`
    );
  }
  if (classification === "UNKNOWN" || classification === "POSSIBLY_ELIGIBLE") {
    if (opts.eligibilityConfirmed !== true) {
      throw new Error(
        `Job eligibility is ${classification.replace(/_/g, " ").toLowerCase()}. Confirm that India is an eligible work location to proceed.`
      );
    }
  }
  return classification;
}

/** Approve prepared answers/application -> READY_TO_APPLY. Eligibility gate applies. */
export async function approveApplication(
  applicationId: string,
  opts: { eligibilityConfirmed?: boolean } = {}
) {
  await guardReadyToApply(applicationId, opts);
  const app = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { job: { include: { analysis: true } } },
  });
  if (!app) throw new Error("Application not found");

  await upsertAnswers(
    applicationId,
    (await prisma.applicationAnswer.findMany({ where: { applicationId } })).map((a) => ({
      fieldName: a.fieldName,
      fieldType: a.fieldType,
      proposedValue: a.proposedValue,
      confidence: a.confidence,
      source: a.source,
      status: "APPROVED",
      isApproved: true,
      approvedValue: a.approvedValue ?? a.proposedValue,
    }))
  );

  const updated = await transitionTo(applicationId, "READY_TO_APPLY");
  await prisma.application.update({
    where: { id: applicationId },
    data: { matchScore: await currentMatchScore(applicationId) },
  });
  return updated;
}

async function currentMatchScore(applicationId: string): Promise<number | undefined> {
  const app = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { job: { include: { analysis: true } } },
  });
  if (!app?.job?.analysis?.matchResult) return undefined;
  const m = JSON.parse(app.job.analysis.matchResult) as { overallScore?: number };
  return m.overallScore;
}

/** Record the application as submitted (only after explicit user action). */
export async function recordApplied(applicationId: string, date?: Date) {
  await transitionTo(applicationId, "APPLYING");
  const updated = await transitionTo(applicationId, "APPLIED");
  await prisma.application.update({
    where: { id: applicationId },
    data: { dateApplied: date ?? new Date() },
  });
  return updated;
}

/** Generate interview prep for an application (must be in INTERVIEW state). */
export async function generatePrep(applicationId: string) {
  const app = await getApplication(applicationId);
  if (!app) throw new Error("Application not found");

  const job = app.job;
  const match = job.analysis?.matchResult
    ? (JSON.parse(job.analysis.matchResult) as {
        matchingSkills: string[];
        missingSkills: string[];
      })
    : { matchingSkills: [], missingSkills: [] };

  const master = await getMasterResume();
  const parsed: ParsedResume = master?.parsedData ? JSON.parse(master.parsedData) : null;

  const result = await interviewPrepGenerator({
    jobRole: job.role,
    company: job.company,
    jobDescriptionRaw: job.jobDescriptionRaw,
    resumeSummary: parsed ? JSON.stringify(parsed) : "",
    matching: match.matchingSkills ?? [],
    missing: match.missingSkills ?? [],
  });

  await saveInterviewPrep(applicationId, result.questions, result.notes);
  return result;
}
