import { prisma } from "@/database/client";
import { saveUpload, sha256, extractTextFromFile, detectKind } from "@/lib/fileUtils";
import { resumeParser, ParsedResumeData } from "@/ai/resumeParser";
import { emit } from "@/lib/events";

export interface ResumeUploadInput {
  fileName: string;
  buffer: Buffer;
}

/** Upload a resume file, extract text, parse via AI, and store as the master resume. */
export async function uploadMasterResume(input: ResumeUploadInput) {
  const kind = detectKind(input.fileName);
  const { path, hash } = saveUpload(input.fileName, input.buffer);

  const text = await extractTextFromFile(path, kind);

  // Parse structured data via AI.
  let parsed: ParsedResumeData;
  try {
    parsed = await resumeParser(text);
  } catch (e) {
    // Clean up the orphaned file if parsing fails so we don't leave partial data.
    // (Keep the raw upload; parsing can be retried.)
    console.error("Resume parse failed:", (e as Error).message);
    throw e;
  }

  const existing = await prisma.resume.findUnique({ where: { contentHash: hash } });
  if (existing) {
    // Same file already uploaded; refresh the profile linkage.
    await linkMasterToProfile(existing.id);
    return { resume: existing, text, parsed };
  }

  const resume = await prisma.resume.create({
    data: {
      originalFileName: input.fileName,
      storedFilePath: path,
      fileType: kind,
      contentHash: hash,
      parsedData: JSON.stringify(parsed),
    },
  });

  await syncUserSkills(parsed);
  await linkMasterToProfile(resume.id);
  emit("resume.created", { resumeId: resume.id });
  return { resume, text, parsed };
}

async function linkMasterToProfile(resumeId: string) {
  let profile = await prisma.userProfile.findFirst({ orderBy: { createdAt: "asc" } });
  if (!profile) {
    profile = await prisma.userProfile.create({ data: {} });
  }
  await prisma.userProfile.update({
    where: { id: profile.id },
    data: { masterResumeId: resumeId },
  });
}

/** Update the profile with personal info + preferences parsed from the resume. */
export function profilePatchFromParsed(parsed: ParsedResumeData) {
  const { personal, summary, skills, experience } = parsed;
  const flatSkills = {
    ...skills,
  };
  const allSkills: string[] = Object.values(flatSkills).flat();
  return {
    fullName: personal.name || undefined,
    email: personal.email || undefined,
    phone: personal.phone || undefined,
    location: personal.location || undefined,
    linkedin: personal.linkedin || undefined,
    github: personal.github || undefined,
    portfolio: personal.portfolio || undefined,
    summary: summary || undefined,
    formAnswerMap: JSON.stringify({
      ...allSkills.reduce<Record<string, string>>((acc, s) => {
        acc[`skill_${s}`] = s;
        return acc;
      }, {}),
    }),
  };
}

async function syncUserSkills(parsed: ParsedResumeData) {
  const profile = await prisma.userProfile.findFirst({ orderBy: { createdAt: "asc" } });
  if (!profile) return;

  const skills = parsed.skills;
  const entries: { skill: string; category: string; level: string; source: string }[] = [];
  for (const [category, list] of Object.entries(skills)) {
    for (const s of list) {
      if (!s) continue;
      // Skills explicitly listed on a resume are treated as "Strong" evidence.
      entries.push({ skill: s, category, level: category === "softSkills" ? "Medium" : "Strong", source: "resume" });
    }
  }
  if (entries.length === 0) return;

  await prisma.$transaction(
    entries.map((e) =>
      prisma.userSkill.upsert({
        where: { profileId_skill: { profileId: profile.id, skill: e.skill } },
        update: { level: e.level, category: e.category },
        create: { profileId: profile.id, ...e },
      })
    )
  );
}

export async function getMasterResume() {
  const profile = await prisma.userProfile.findFirst({
    where: { masterResumeId: { not: null } },
    orderBy: { createdAt: "desc" },
  });
  if (!profile?.masterResumeId) return null;
  return prisma.resume.findUnique({ where: { id: profile.masterResumeId } });
}
