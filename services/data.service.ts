import fs from "fs";
import path from "path";
import { prisma } from "@/database/client";
import { config } from "@/lib/config";

/**
 * Data lifecycle: export all data as JSON, create/restore DB backups,
 * and delete all data. All local operations.
 */

async function dumpAllToJson(): Promise<Record<string, unknown>> {
  const [
    profiles,
    resumes,
    resumeVersions,
    jobs,
    jobSkills,
    jobAnalyses,
    applications,
    applicationAnswers,
    applicationDocuments,
    applicationEvents,
    userSkills,
    skillGaps,
    interviewPreps,
    notifications,
    skills,
    portals,
  ] = await Promise.all([
    prisma.userProfile.findMany(),
    prisma.resume.findMany(),
    prisma.resumeVersion.findMany(),
    prisma.job.findMany(),
    prisma.jobSkill.findMany(),
    prisma.jobAnalysis.findMany(),
    prisma.application.findMany(),
    prisma.applicationAnswer.findMany(),
    prisma.applicationDocument.findMany(),
    prisma.applicationEvent.findMany(),
    prisma.userSkill.findMany(),
    prisma.skillGap.findMany(),
    prisma.interviewPrep.findMany(),
    prisma.notification.findMany(),
    prisma.skill.findMany(),
    prisma.portal.findMany(),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    profiles,
    resumes,
    resumeVersions,
    jobs,
    jobSkills,
    jobAnalyses,
    applications,
    applicationAnswers,
    applicationDocuments,
    applicationEvents,
    userSkills,
    skillGaps,
    interviewPreps,
    notifications,
    skills,
    portals,
  };
}

export async function exportAll(): Promise<{ json: string; timestamp: string }> {
  const data = await dumpAllToJson();
  return { json: JSON.stringify(data, null, 2), timestamp: new Date().toISOString() };
}

export async function createBackup(): Promise<string> {
  const dir = path.join(config.dataDir, "backups");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const exportData = await dumpAllToJson();
  const filePath = path.join(dir, `jobpilot-backup-${Date.now()}.json`);
  fs.writeFileSync(filePath, JSON.stringify(exportData, null, 2), "utf-8");
  return filePath;
}

export async function listBackups(): Promise<{ file: string; size: number; mtime: string }[]> {
  const dir = path.join(config.dataDir, "backups");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { file: f, size: st.size, mtime: st.mtime.toISOString() };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

/**
 * Danger: deletes all user data and db rows. The SQLite file itself is kept
 * (schema remains) but all tables are emptied. Original uploaded/generated
 * files are removed from the data directory.
 */
export async function deleteAllData(): Promise<{ deleted: boolean }> {
  // Remove runtime files (uploads, resumes, cover-letters, backups).
  for (const sub of ["uploads", "resumes", "cover-letters", "generated"]) {
    const dir = path.join(config.dataDir, sub);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  await prisma.$transaction([
    prisma.notification.deleteMany(),
    prisma.interviewPrep.deleteMany(),
    prisma.skillGap.deleteMany(),
    prisma.userSkill.deleteMany(),
    prisma.applicationEvent.deleteMany(),
    prisma.applicationDocument.deleteMany(),
    prisma.applicationAnswer.deleteMany(),
    prisma.application.deleteMany(),
    prisma.jobSkill.deleteMany(),
    prisma.jobAnalysis.deleteMany(),
    prisma.resumeVersion.deleteMany(),
    prisma.job.deleteMany(),
    prisma.resume.deleteMany(),
    prisma.userProfile.deleteMany(),
    prisma.skill.deleteMany(),
    prisma.portal.deleteMany(),
  ]);

  // Re-seed default portals + empty profile for a clean start.
  await prisma.portal.createMany({
    data: [
      { name: "Manual", automationLevel: "ASSISTED" },
      { name: "LinkedIn", automationLevel: "MANUAL", requiresAuth: true },
      { name: "Naukri", automationLevel: "MANUAL", requiresAuth: true },
      { name: "Indeed", automationLevel: "MANUAL" },
      { name: "Company Careers", automationLevel: "ASSISTED" },
    ],
  });
  await prisma.userProfile.create({
    data: {
      targetRoles: "[]",
      preferredTech: "[]",
      preferredLocations: "[]",
      workModes: "[]",
      preferredCompanies: "[]",
      excludeCompanies: "[]",
      jobPortals: '["Manual"]',
      formAnswerMap: "{}",
    },
  });

  return { deleted: true };
}
