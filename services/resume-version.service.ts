import fs from "fs";
import path from "path";
import { prisma } from "@/database/client";
import { config } from "@/lib/config";
import { sha256 } from "@/lib/fileUtils";
import { writeResumeFiles } from "@/lib/resumeRender";
import { generateResumePdf } from "@/lib/pdf";
import { resumeTailor, TailoredResumeData } from "@/ai/resumeTailor";
import { resumeParser } from "@/ai/resumeParser";
import type { ParsedResume } from "@/types/domain";
import { emit } from "@/lib/events";
import { getMasterResume } from "@/services/resume.service";

const SLUG_SAFE = /[^a-zA-Z0-9._-]+/g;

/**
 * Generate a tailored resume version for a job/application:
 * - Runs the AI tailor against the master resume + JD + match.
 * - Renders TXT/DOCX/PDF files.
 * - Stores a ResumeVersion record linked to the application.
 */
export async function createTailoredVersion(input: {
  applicationId?: string | null;
  jobId: string;
  versionLabel?: string;
}) {
  const { applicationId, jobId, versionLabel } = input;

  const job = await prisma.job.findUnique({ where: { id: jobId } });
  const master = await getMasterResume();
  if (!job || !master?.parsedData) {
    throw new Error("Missing job or master resume.");
  }

  const analysis = await prisma.jobAnalysis.findUnique({ where: { jobId } });
  const matchResult = analysis?.matchResult
    ? (JSON.parse(analysis.matchResult) as {
        matchingSkills: string[];
        partialMatches: string[];
        missingSkills: string[];
      })
    : { matchingSkills: [], partialMatches: [], missingSkills: [] };

  const masterParsed: ParsedResume = JSON.parse(master.parsedData);

  const tailored: TailoredResumeData = await resumeTailor(
    masterParsed,
    job.jobDescriptionRaw,
    job.role,
    {
      matching: matchResult.matchingSkills,
      partial: matchResult.partialMatches,
      missing: matchResult.missingSkills,
    }
  );

  // Version numbering is scoped to the application when present (the standard
  // flow), otherwise to the job itself (job-scoped "Tailor Resume" from the
  // Scout page, before an application exists).
  const existingCount = await prisma.resumeVersion.count({
    where: applicationId ? { applicationId } : { jobId, applicationId: null },
  });
  const label = versionLabel ?? `v${existingCount + 1}`;

  const subdir = safeDir(`${job.company}-${normalizeRole(job.role)}`.slice(0, 80));
  const baseName = `${Date.now()}_${label}`;

  const { txtPath, docxPath } = await writeResumeFiles(tailored.structured, subdir, baseName);
  const pdfPath = path.join(
    config.dataDir,
    "resumes",
    subdir,
    `${baseName}.pdf`
  );
  const pdfBuf = await generateResumePdf(tailored.structured);
  fs.writeFileSync(pdfPath, pdfBuf);

  const contentHash = sha256(fs.readFileSync(txtPath));

  const version = await prisma.resumeVersion.create({
    data: {
      resumeId: master.id,
      jobId,
      applicationId: applicationId ?? null,
      filePath: pdfPath,
      fileType: "pdf",
      contentHash,
      versionLabel: label,
      tailoredData: JSON.stringify(tailored.structured),
      changesSummary: JSON.stringify(tailored.changes),
    },
  });

  emit("resume.versioned", { resumeVersionId: version.id, applicationId });

  return {
    version,
    tailored,
    files: { txtPath, docxPath, pdfPath },
  };
}

function safeDir(s: string): string {
  return s.replace(SLUG_SAFE, "-").replace(/^-+|-+$/g, "").toLowerCase() || "job";
}

function normalizeRole(s: string): string {
  return s.replace(SLUG_SAFE, "-").toLowerCase() || "role";
}

/** Convenience: parse a TXT resume into structured form (for re-parsing). */
export async function parseResumeText(text: string) {
  return resumeParser(text);
}
