import { z } from "zod";
import { chatJSON } from "@/lib/llm";
import { InterviewPrepResult } from "@/types/domain";

const questionSchema = z.object({
  category: z.string(),
  question: z.string(),
  whyAsked: z.string(),
  expectWhat: z.string(),
  myExperience: z.string().optional(),
  answerStructure: z.string(),
});

export const InterviewPrepSchema = z.object({
  questions: z.array(questionSchema).default([]),
  notes: z.string().default(""),
});

/**
 * Generate interview preparation based on the job description and the
 * candidate's resume (including skill gaps). Company-specific info is only
 * used if provided by the caller as a reliable source; otherwise omitted.
 */
export async function interviewPrepGenerator(input: {
  jobRole: string;
  company: string;
  jobDescriptionRaw: string;
  resumeSummary: string;
  matching: string[];
  missing: string[];
  companyInfo?: string; // only reliable info, never fabricated
}): Promise<InterviewPrepResult> {
  const prompt = `
Generate interview preparation for the following role.

STRICT RULES:
- Base technical questions on the job description and the candidate's skill gaps.
- Base behavioral questions on the job requirements and the candidate's resume.
- Do NOT invent company facts. If there is no reliable company information provided,
  do not include company-specific questions/facts.
- myExperience may only summarize the candidate's resume; if no relevant experience,
  leave it out (do not fabricate).
- Include questions about the candidate's missing skills.

Job: ${input.jobRole} at ${input.company}
Matching skills: ${JSON.stringify(input.matching)}
Missing skills (candidate lacks these): ${JSON.stringify(input.missing)}
${input.companyInfo ? `Reliable company info: ${input.companyInfo}` : "No company info provided — do not invent any."}

Resume summary (factual only):
${input.resumeSummary}

JOB DESCRIPTION:
${input.jobDescriptionRaw}

Return JSON:
{
  "questions": [
    {
      "category": string, // e.g. "technical", "behavioral", "job-specific", "skill-gap"
      "question": string,
      "whyAsked": string,
      "expectWhat": string,
      "myExperience": string,        // only if resume evidence exists
      "answerStructure": string
    }
  ],
  "notes": string
}
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0.3 });
  const parsed = InterviewPrepSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Interview prep output invalid: ${parsed.error.message}`);
  }
  return { questions: parsed.data.questions, notes: parsed.data.notes };
}
