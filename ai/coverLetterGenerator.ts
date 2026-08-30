import { z } from "zod";
import { chatJSON } from "@/lib/llm";

export const CoverLetterSchema = z.object({
  subject: z.string().optional(),
  body: z.string(),
});

export type CoverLetterData = z.infer<typeof CoverLetterSchema>;

/**
 * Generate a concise, truthful, customized cover letter.
 * Only uses information present in the master resume + job description.
 */
export async function coverLetterGenerator(input: {
  fullName: string;
  resume: string; // structured resume (JSON), used only as factual source
  jobRole: string;
  company: string;
  jobDescriptionRaw: string;
  matching: string[];
  summarizingPoints: string[];
}): Promise<CoverLetterData> {
  const prompt = `
Write a concise (200-280 word) cover letter for a job application.

STRICT RULES:
- Use ONLY factual details present in the resume and job description below.
- Do not invent achievements, metrics, experience, or company facts.
- Mention relevant experience and why the role is relevant.
- Keep the tone professional and human; avoid generic AI-sounding filler.
- Do not claim skills that are not in the resume.

Candidate name: ${input.fullName}
Job: ${input.jobRole} at ${input.company}
Matching skills to highlight: ${JSON.stringify(input.matching)}

RESUME (factual source only):
${input.resume}

JOB DESCRIPTION:
${input.jobDescriptionRaw}

Return a single JSON object:
{
  "subject": string,
  "body": string
}
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0.4 });
  const parsed = CoverLetterSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Cover letter output invalid: ${parsed.error.message}`);
  }
  return parsed.data;
}
