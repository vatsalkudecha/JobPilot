import { prisma } from "@/database/client";
import { emit } from "@/lib/events";
import { sha256 } from "@/lib/fileUtils";
import { jobDescriptionAnalyzer, JobAnalysisData } from "@/ai/jobDescriptionAnalyzer";
import {
  skillMatcher,
  computeMatchLocally,
} from "@/ai/skillMatcher";
import { classifyEligibility, type EligibilityResult } from "@/lib/eligibilityMatch";
import { scoreRoleMatch, DEFAULT_TARGET_ROLES } from "@/lib/roleMatch";
import type { MatchResult, Eligibility } from "@/types/domain";
import type { ParsedResumeData } from "@/ai/resumeParser";
import { getMasterResume } from "@/services/resume.service";
import { getProfile, decodeProfile } from "@/services/profile.service";

export interface IngestJobInput {
  source: string;
  sourceJobId?: string;
  jobUrl?: string;
  company: string;
  companyUrl?: string;
  role: string;
  location?: string;
  workMode?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  experienceRequired?: string;
  datePosted?: Date;
  jobDescriptionRaw: string;
}

/**
 * Fingerprint of the input that an analysis actually depends on. This is the
 * Ollama cache key (Job Scout): identical inputs reuse the stored analysis and
 * never call Ollama again. The explicit manual Re-analyze endpoint always
 * bypasses this cache.
 */
export function analysisContentHash(job: {
  jobDescriptionRaw: string;
  role: string;
  company: string;
  location?: string | null;
  workMode?: string | null;
}): string {
  return sha256(
    JSON.stringify({
      jd: job.jobDescriptionRaw,
      role: job.role,
      company: job.company,
      loc: job.location ?? "",
      wm: job.workMode ?? "",
    })
  );
}

/**
 * Find an existing duplicate job. Dedup on (source, sourceJobId),
 * (jobUrl canonical), stored contentHash, and (company, role, location)
 * fuzzy similarity.
 */
export async function findDuplicateJob(
  input: IngestJobInput
): Promise<{ id: string } | null> {
  if (input.sourceJobId) {
    const bySourceId = await prisma.job.findFirst({
      where: { source: input.source, sourceJobId: input.sourceJobId },
    });
    if (bySourceId) return bySourceId;
  }

  if (input.jobUrl) {
    const byUrl = await prisma.job.findFirst({ where: { jobUrl: input.jobUrl } });
    if (byUrl) return byUrl;
  }

  const contentHash = input.sourceJobId ? buildContentHash(input) : undefined;
  if (contentHash) {
    const byHash = await prisma.job.findFirst({ where: { contentHash } });
    if (byHash) return byHash;
  }

  // Company + role + location similarity (exact normalized match is a good signal).
  const similar = await prisma.job.findMany({
    where: {
      company: normalize(input.company),
      role: normalize(input.role),
    },
  });
  if (similar.length > 0) {
    const match = similar.find(
      (j) => (j.location ?? "").toLowerCase() === (input.location ?? "").toLowerCase()
    );
    if (match) return match;
    // Fall back to first company+role match even if location differs.
    return similar[0];
  }

  return null;
}

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function buildContentHash(input: IngestJobInput): string {
  const canonical = [
    normalize(input.company),
    normalize(input.role),
    normalize(input.location ?? ""),
    input.sourceJobId ?? "",
  ].join("|");
  return sha256(canonical);
}

/** Create (or return existing) a job. Returns { job, created, duplicate }. */
export async function ingestJob(input: IngestJobInput) {
  const dup = await findDuplicateJob(input);
  if (dup) {
    return { job: await prisma.job.findUnique({ where: { id: dup.id } }), created: false, duplicate: true };
  }

  const contentHash = input.sourceJobId ? buildContentHash(input) : undefined;

  const job = await prisma.job.create({
    data: {
      source: input.source,
      sourceJobId: input.sourceJobId,
      jobUrl: input.jobUrl,
      company: input.company,
      companyUrl: input.companyUrl,
      role: input.role,
      location: input.location,
      workMode: input.workMode,
      salaryMin: input.salaryMin,
      salaryMax: input.salaryMax,
      salaryCurrency: input.salaryCurrency,
      experienceRequired: input.experienceRequired,
      datePosted: input.datePosted,
      dateDiscovered: new Date(),
      jobDescriptionRaw: input.jobDescriptionRaw,
      contentHash,
      status: "DISCOVERED",
    },
  });
  emit("job.created", { jobId: job.id });
  return { job, created: true, duplicate: false };
}

/**
 * Analyze a job: run JD analyzer + skill matcher against the master resume.
 * Writes JobAnalysis, JobSkills, and updates the job status to MATCHED.
 */
export async function analyzeJob(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw new Error("Job not found");

  const master = await getMasterResume();
  if (!master?.parsedData) {
    throw new Error("No master resume uploaded yet. Upload your resume first.");
  }

  const parsed: ParsedResumeData = JSON.parse(master.parsedData);
  const resumeText = await resumeToPlainText(parsed);

  // 1. Analyze JD.
  const analysis: JobAnalysisData = await jobDescriptionAnalyzer(job.jobDescriptionRaw, {
    role: job.role,
    company: job.company,
  });

  // 1b. Compute deterministic location eligibility + role fit.
  const profile = await getProfile();
  const decoded = decodeProfile(profile ?? {});
  const profileTargetRoles =
    decoded.targetRoles.length > 0 ? decoded.targetRoles : undefined;
  const eligibility: EligibilityResult = classifyEligibility(
    {
      jobLocation: analysis.jobLocation ?? job.location,
      workMode: analysis.workMode ?? job.workMode ?? undefined,
      allowedCountries: analysis.allowedCountries,
      allowedRegions: analysis.allowedRegions,
      countryRestrictedTo: analysis.countryRestrictedTo,
      indiaAllowed: analysis.indiaAllowed,
      worldwideRemote: analysis.worldwideRemote,
      remoteAllowed: analysis.remoteAllowed,
      relocationRequired: analysis.relocationRequired,
    },
    { baseCountry: "India", relocationOk: profile?.relocation ?? false }
  );
  const roleMatchScore = scoreRoleMatch(
    job.role,
    profileTargetRoles ?? DEFAULT_TARGET_ROLES
  );

  // 2. Skill match (deterministic evidence engine + LLM scoring).
  const requiredSkills = analysis.requiredSkills;
  const preferredSkills = analysis.preferredSkills;
  const masterSkills = parsed.skills;

  const local = computeMatchLocally({
    resumeText,
    masterSkills,
    requiredSkills,
    preferredSkills,
  });

  const matchInput = {
    resumeText,
    masterSkills,
    requiredSkills,
    preferredSkills,
    eligibility: { classification: eligibility.classification as Eligibility, reason: eligibility.reason },
    roleMatchScore,
  };

  let match: MatchResult;
  try {
    match = await skillMatcher(matchInput, { useLlm: true });
  } catch (e) {
    // If LLM scoring fails, fall back to deterministic scoring.
    match = await skillMatcher(matchInput, { useLlm: false });
  }

  await prisma.$transaction(async (tx) => {
    const eligibilityData = {
      jobLocation: analysis.jobLocation ?? job.location ?? null,
      workMode: analysis.workMode ?? job.workMode ?? null,
      allowedCountries: JSON.stringify(analysis.allowedCountries ?? []),
      allowedRegions: JSON.stringify(analysis.allowedRegions ?? []),
      workAuthorization: JSON.stringify(analysis.workAuthorization ?? []),
      countryRestrictedTo: analysis.countryRestrictedTo ?? null,
      visaRequired: analysis.visaRequired ?? null,
      relocationRequired: analysis.relocationRequired ?? null,
      indiaAllowed: analysis.indiaAllowed ?? null,
      worldwideRemote: analysis.worldwideRemote ?? null,
      remoteAllowed: analysis.remoteAllowed ?? null,
      locationEligibility: eligibility.classification,
      eligibilityReason: eligibility.reason,
    };
    // Upsert analysis.
    await tx.jobAnalysis.upsert({
      where: { jobId },
      update: {
        summary: analysis.roleSummary,
        responsibilities: JSON.stringify(analysis.topResponsibilities),
        requiredSkills: JSON.stringify(analysis.requiredSkills),
        preferredSkills: JSON.stringify(analysis.preferredSkills),
        keywords: JSON.stringify(analysis.keywords),
        atsKeywords: JSON.stringify(analysis.atsKeywords),
        educationReq: analysis.educationRequirements ?? null,
        experienceReq: analysis.experienceRequirements ?? null,
        programmingLanguages: JSON.stringify(analysis.programmingLanguages),
        frameworks: JSON.stringify(analysis.frameworks),
        databases: JSON.stringify(analysis.databases),
        cloud: JSON.stringify(analysis.cloud),
        devops: JSON.stringify(analysis.devops),
        testing: JSON.stringify(analysis.testing),
        systemDesign: JSON.stringify(analysis.systemDesign),
        softSkills: JSON.stringify(analysis.softSkills),
        matchResult: JSON.stringify(match),
        analyzedContentHash: analysisContentHash(job),
        ...eligibilityData,
      },
      create: {
        jobId,
        summary: analysis.roleSummary,
        responsibilities: JSON.stringify(analysis.topResponsibilities),
        requiredSkills: JSON.stringify(analysis.requiredSkills),
        preferredSkills: JSON.stringify(analysis.preferredSkills),
        keywords: JSON.stringify(analysis.keywords),
        atsKeywords: JSON.stringify(analysis.atsKeywords),
        educationReq: analysis.educationRequirements ?? null,
        experienceReq: analysis.experienceRequirements ?? null,
        programmingLanguages: JSON.stringify(analysis.programmingLanguages),
        frameworks: JSON.stringify(analysis.frameworks),
        databases: JSON.stringify(analysis.databases),
        cloud: JSON.stringify(analysis.cloud),
        devops: JSON.stringify(analysis.devops),
        testing: JSON.stringify(analysis.testing),
        systemDesign: JSON.stringify(analysis.systemDesign),
        softSkills: JSON.stringify(analysis.softSkills),
        matchResult: JSON.stringify(match),
        analyzedContentHash: analysisContentHash(job),
        ...eligibilityData,
      },
    });

    // Remove old job skills for this job, then re-add.
    await tx.jobSkill.deleteMany({ where: { jobId } });
    const existing = await tx.job.update({ where: { id: jobId }, data: { status: "MATCHED" } });
    for (const c of buildJobSkillCreates(jobId, analysis, match)) {
      await tx.jobSkill.create({ data: c });
    }
    return existing;
  });

  emit("job.analyzed", { jobId });
  emit("job.matched", { jobId, score: match.overallScore });

  return { analysis, match, eligibility };
}

function buildJobSkillCreates(
  jobId: string,
  analysis: JobAnalysisData,
  match: MatchResult
): { jobId: string; skill: string; kind: string; category: string; important: boolean }[] {
  const rows: { jobId: string; skill: string; kind: string; category: string; important: boolean }[] = [];
  for (const s of analysis.requiredSkills) {
    rows.push({ jobId, skill: s, kind: "REQUIRED", category: "other", important: true });
  }
  for (const s of analysis.preferredSkills) {
    rows.push({ jobId, skill: s, kind: "PREFERRED", category: "other", important: false });
  }
  for (const s of match.matchingSkills) {
    rows.push({ jobId, skill: s, kind: "PRESENT", category: "other", important: true });
  }
  // Dedupe by skill+kind.
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = `${r.skill}:${r.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Serialize a parsed resume into a plain-text form for evidence matching. */
export function resumeToPlainText(parsed: ParsedResumeData): string {
  const parts: string[] = [];
  parts.push(parsed.summary || "");
  for (const e of parsed.experience) {
    parts.push(e.role, e.company, e.location || "", ...e.responsibilities, ...e.achievements);
  }
  for (const p of parsed.projects) {
    parts.push(p.name, p.description || "", ...(p.technologies || []), ...(p.responsibilities || []), ...(p.results || []));
  }
  for (const [category, list] of Object.entries(parsed.skills)) {
    if (Array.isArray(list)) parts.push(...list);
  }
  for (const c of parsed.certifications) parts.push(c);
  for (const a of parsed.achievements) parts.push(a);
  return parts.join("\n");
}

export type SeenClassification = "NEW" | "EXISTING" | "UPDATED";

export interface RecordSeenPatch {
  classification: SeenClassification;
  /** Only the fields that actually changed are persisted. */
  updates?: Partial<IngestJobInput>;
}

/**
 * Mark a tracked job as seen again on a later incremental scan. Refreshes
 * lastSeenAt/lastCheckedAt, clears any CLOSED flag, persists changed fields,
 * recomputes the dedup contentHash (guarding against the unique index), and
 * reports whether the tracked content actually changed.
 */
export async function recordSeen(
  id: string,
  patch: RecordSeenPatch,
  now: Date = new Date()
): Promise<{ changed: boolean; contentHash: string | null }> {
  const existing = await prisma.job.findUnique({ where: { id } });
  if (!existing) throw new Error("Job not found");

  const u = patch.updates ?? {};
  const merged: IngestJobInput = {
    source: u.source ?? existing.source,
    sourceJobId: u.sourceJobId ?? existing.sourceJobId ?? undefined,
    jobUrl: u.jobUrl ?? existing.jobUrl ?? undefined,
    company: u.company ?? existing.company,
    companyUrl: u.companyUrl ?? existing.companyUrl ?? undefined,
    role: u.role ?? existing.role,
    location: u.location ?? existing.location ?? undefined,
    workMode: u.workMode ?? existing.workMode ?? undefined,
    salaryMin: u.salaryMin ?? existing.salaryMin ?? undefined,
    salaryMax: u.salaryMax ?? existing.salaryMax ?? undefined,
    salaryCurrency: u.salaryCurrency ?? existing.salaryCurrency ?? undefined,
    experienceRequired:
      u.experienceRequired ?? existing.experienceRequired ?? undefined,
    datePosted: u.datePosted ?? existing.datePosted ?? undefined,
    jobDescriptionRaw: u.jobDescriptionRaw ?? existing.jobDescriptionRaw,
  };

  const newHash = merged.sourceJobId ? buildContentHash(merged) : existing.contentHash;
  const changed = !!newHash && newHash !== existing.contentHash;

  const data: Record<string, unknown> = {
    lastSeenAt: now,
    lastCheckedAt: now,
    closedAt: null, // seen in the current scan means open
    lastClassification: patch.classification,
    sourceJobId: merged.sourceJobId,
    jobUrl: merged.jobUrl,
    company: merged.company,
    companyUrl: merged.companyUrl,
    role: merged.role,
    location: merged.location,
    workMode: merged.workMode,
    salaryMin: merged.salaryMin ?? null,
    salaryMax: merged.salaryMax ?? null,
    salaryCurrency: merged.salaryCurrency,
    experienceRequired: merged.experienceRequired,
    datePosted: merged.datePosted,
    jobDescriptionRaw: merged.jobDescriptionRaw,
    contentHash: newHash,
  };

  try {
    await prisma.job.update({ where: { id }, data });
  } catch (e) {
    // P2002: the refreshed contentHash collides with another row's dedup hash.
    // Drop the dedup hash rather than break the scan; it is only a dedup hint,
    // and recordSeen is only reached for already-known jobs.
    if ((e as { code?: string }).code === "P2002") {
      await prisma.job.update({
        where: { id },
        data: { ...data, contentHash: existing.contentHash },
      });
    } else {
      throw e;
    }
  }

  return { changed, contentHash: existing.contentHash };
}
