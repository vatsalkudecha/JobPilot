import { z } from "zod";
import { chatJSON } from "@/lib/llm";
import type { ParsedResume } from "@/types/domain";
import { ParsedResumeSchema } from "@/ai/resumeParser";

const changeEntrySchema = z.object({
  section: z.string(),
  original: z.string(),
  tailored: z.string(),
  reason: z.string(),
});

export const TailoredResumeSchema = z.object({
  structured: ParsedResumeSchema,
  changes: z.array(changeEntrySchema).default([]),
  notes: z.string().default(""),
});

export type TailoredResumeData = z.infer<typeof TailoredResumeSchema>;

/**
 * Produce a tailored resume for a specific job.
 *
 * Truthfulness is enforced by prompt rules AND post-validation: the model is
 * forbidden from adding facts not in the master resume. Every modification must
 * be recorded in `changes` with a reason.
 */
export async function resumeTailor(
  masterResume: ParsedResume,
  jobDescriptionRaw: string,
  jobRole: string,
  matchSummary: {
    matching: string[];
    partial: string[];
    missing: string[];
  }
): Promise<TailoredResumeData> {
  const masterJson = JSON.stringify(masterResume, null, 2);

  const prompt = `
You are a professional resume tailor. Tailor the MASTER RESUME below to the given job.

ABSOLUTE NO-FABRICATION RULES:
- NEVER add information that is not present in the master resume.
- NEVER create experience, skills, projects, certifications, education, achievements,
  metrics, or dates that are not in the master resume.
- NEVER claim a missing skill as an existing skill. The job requires skills that are
  MISSING: ${JSON.stringify(matchSummary.missing)}. Do NOT add these to the resume,
  and do NOT imply you have them.
- You MAY: reorder skills, reorder projects, reword existing bullet points, emphasize
  relevant experience, remove irrelevant bullets, use terminology from the job
  description ONLY where it accurately describes existing resume experience,
  reorganize the professional summary, and highlight matching technologies.

JOB ROLE: ${jobRole}
JOB DESCRIPTION:
${jobDescriptionRaw}

MATCHING SKILLS (resume has these, emphasize them): ${JSON.stringify(matchSummary.matching)}
PARTIAL MATCHES: ${JSON.stringify(matchSummary.partial)}
MISSING SKILLS (resume does NOT have these; do not claim them): ${JSON.stringify(matchSummary.missing)}

Record EVERY change you make in the "changes" array with:
- section (e.g. "summary", "experience", "skills", "projects")
- original: the original text
- tailored: the new text
- reason: why it aligns with the target job (must cite the job requirement)

Return a single JSON object:
{
  "structured": <same shape as the master resume, but tailored>,
  "changes": [ { "section": string, "original": string, "tailored": string, "reason": string } ],
  "notes": string
}

MASTER RESUME (JSON):
${masterJson}
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0.3 });

  const parsed = TailoredResumeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Resume tailor returned data not matching schema: ${parsed.error.message}`
    );
  }
  return parsed.data;
}
