import { prisma } from "@/database/client";
import { emit } from "@/lib/events";
import {
  assertTransition,
  isStatus,
} from "@/services/application/state";
import type { ApplicationStatus } from "@/types/domain";

/**
 * Application CRUD, status transitions, event timeline, answers, and documents.
 */

export async function createApplicationForJob(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw new Error("Job not found");

  const existing = await prisma.application.findFirst({ where: { jobId } });
  if (existing) return existing;

  const app = await prisma.application.create({
    data: {
      jobId,
      status: "DISCOVERED",
      portal: job.source,
    },
  });

  await addEvent(app.id, "DISCOVERED", `Job discovered at ${job.source}`);
  emit("application.created", { applicationId: app.id });
  return app;
}

export async function getApplication(id: string) {
  return prisma.application.findUnique({
    where: { id },
    include: {
      job: { include: { analysis: true, skills: true, versions: true } },
      answers: true,
      documents: true,
      events: { orderBy: { createdAt: "asc" } },
      resumeVersion: true,
      interviewPrep: true,
    },
  });
}

export type StatusEventMessage = Partial<Record<ApplicationStatus, string>>;

export async function transitionTo(
  applicationId: string,
  to: ApplicationStatus,
  message?: string
) {
  const app = await prisma.application.findUnique({ where: { id: applicationId } });
  if (!app) throw new Error("Application not found");
  if (!isStatus(to)) throw new Error(`Unknown status: ${to}`);

  const from = app.status as ApplicationStatus;
  assertTransition(from, to);

  const updated = await prisma.application.update({
    where: { id: applicationId },
    data: { status: to, updatedAt: new Date() },
  });

  await addEvent(applicationId, to, message ?? transitionMessage(from, to));
  emit("application.updated", { applicationId, from, to });

  return updated;
}

function transitionMessage(from: ApplicationStatus, to: ApplicationStatus): string {
  const map: Record<string, string> = {
    ANALYZING: "Job description analysis started",
    MATCHED: "Job matched against resume",
    RESUME_READY: "Tailored resume generated",
    REVIEW_REQUIRED: "Ready for your review",
    READY_TO_APPLY: "Approved; application prepared",
    APPLYING: "Application submission in progress",
    APPLIED: "Application submitted",
    REJECTED: "Marked rejected",
    INTERVIEW: "Interview scheduled",
    OFFER: "Offer received",
    WITHDRAWN: "Application withdrawn",
    SKIPPED: "Application skipped",
  };
  return map[to] ?? `${from} -> ${to}`;
}

export async function addEvent(
  applicationId: string,
  type: string,
  message: string,
  meta?: string
) {
  return prisma.applicationEvent.create({
    data: { applicationId, type, message, meta },
  });
}

export async function addNote(applicationId: string, note: string) {
  return addEvent(applicationId, "NOTE", note);
}

// ------------------------------------------------------------------
// Answers
// ------------------------------------------------------------------

export async function upsertAnswers(
  applicationId: string,
  answers: {
    fieldName: string;
    fieldType: string;
    proposedValue?: string | null;
    confidence?: number | null;
    source?: string | null;
    status?: string;
    isApproved?: boolean;
    approvedValue?: string | null;
  }[]
) {
  for (const a of answers) {
    const existing = await prisma.applicationAnswer.findFirst({
      where: { applicationId, fieldName: a.fieldName },
    });
    if (existing) {
      await prisma.applicationAnswer.update({
        where: { id: existing.id },
        data: {
          proposedValue: a.proposedValue ?? existing.proposedValue,
          confidence: a.confidence ?? existing.confidence,
          source: a.source ?? existing.source,
          status: a.status ?? existing.status,
          isApproved: a.isApproved ?? existing.isApproved,
          approvedValue: a.approvedValue ?? existing.approvedValue,
        },
      });
    } else {
      await prisma.applicationAnswer.create({
        data: {
          applicationId,
          fieldName: a.fieldName,
          fieldType: a.fieldType,
          proposedValue: a.proposedValue,
          confidence: a.confidence,
          source: a.source,
          status: a.status ?? "PENDING",
          isApproved: a.isApproved ?? false,
          approvedValue: a.approvedValue,
        },
      });
    }
  }
  emit("application.updated", { applicationId });
}

// ------------------------------------------------------------------
// Documents
// ------------------------------------------------------------------

export async function addDocument(input: {
  applicationId: string;
  kind: string;
  filePath: string;
  fileType: string;
  contentHash: string;
  notes?: string;
}) {
  return prisma.applicationDocument.create({
    data: {
      applicationId: input.applicationId,
      kind: input.kind,
      filePath: input.filePath,
      fileType: input.fileType,
      contentHash: input.contentHash,
      ...(input.notes ? { notes: input.notes } : {}),
    },
  });
}

// ------------------------------------------------------------------
// Interview prep
// ------------------------------------------------------------------

export async function saveInterviewPrep(
  applicationId: string,
  questions: unknown,
  notes?: string
) {
  return prisma.interviewPrep.upsert({
    where: { applicationId },
    update: { questions: JSON.stringify(questions), notes: notes ?? null },
    create: { applicationId, questions: JSON.stringify(questions), notes: notes ?? null },
  });
}
