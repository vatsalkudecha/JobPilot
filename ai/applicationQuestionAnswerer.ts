import { z } from "zod";
import { chatJSON } from "@/lib/llm";
import type { ProposedAnswer } from "@/types/domain";

const answerSchema = z.object({
  fieldName: z.string(),
  proposedValue: z.string().optional(),
  confidence: z.number().min(0).max(1),
  source: z.string().optional(),
  status: z.enum(["PENDING", "APPROVED", "EDITED", "UNKNOWN"]),
});

export const ProposedAnswersSchema = z.object({
  answers: z.array(answerSchema).default([]),
});

/**
 * Map / answer application form fields and custom questions.
 * - For known profile fields, maps deterministically from the profile.
 * - For custom questions, uses the LLM to draft a truthful answer.
 * - Legally sensitive questions are flagged "UNKNOWN" for manual review.
 */
export async function applicationQuestionAnswerer(input: {
  questions: { fieldName: string; fieldType: "field" | "question"; question?: string }[];
  profile: Record<string, string | undefined>;
  resumeSummary: string;
}): Promise<ProposedAnswer[]> {
  const { questions, profile } = input;

  const answers: ProposedAnswer[] = [];
  const sensitive = [
    "salary",
    "notice",
    "authorization",
    "sponsorship",
    "citizenship",
    "relocation",
    "disability",
    "gender",
    "race",
    "age",
    "dob",
    "date of birth",
  ];

  for (const q of questions) {
    const key = q.fieldName.trim().toLowerCase();
    const isSensitive = sensitive.some((s) => key.includes(s));
    const mapped = mapField(key, profile);

    if (isSensitive) {
      // Provide a safe hint but always require user approval; do not auto-answer.
      answers.push({
        fieldName: q.fieldName,
        fieldType: "field",
        proposedValue: mapped ?? undefined,
        confidence: mapped ? 0.4 : 0,
        source: "Requires user confirmation (sensitive field)",
        status: "UNKNOWN",
      });
      continue;
    }

    if (mapped !== undefined && mapped !== "") {
      answers.push({
        fieldName: q.fieldName,
        fieldType: "field",
        proposedValue: mapped,
        confidence: 0.9,
        source: "UserProfile",
        status: "PENDING",
      });
      continue;
    }

    if (q.fieldType === "question" && q.question) {
      // Use LLM to draft an answer from resume facts only.
      const draft = await answerQuestion(q.question, input.resumeSummary);
      answers.push({
        fieldName: q.fieldName,
        fieldType: "question",
        proposedValue: draft.value,
        confidence: draft.confidence,
        source: draft.source,
        status: draft.value === "Unknown" ? "UNKNOWN" : "PENDING",
      });
      continue;
    }

    // No mapping and not a custom question => unknown.
    answers.push({
      fieldName: q.fieldName,
      fieldType: q.fieldType,
      proposedValue: undefined,
      confidence: 0,
      source: undefined,
      status: "UNKNOWN",
    });
  }

  return answers;
}

function mapField(key: string, profile: Record<string, string | undefined>): string | undefined {
  if (key.includes("firstname") || key === "first_name" || key === "first") return splitName(profile.fullName)[0];
  if (key.includes("lastname") || key === "last_name" || key === "last") return splitName(profile.fullName)[1];
  if (key.includes("email")) return profile.email;
  if (key.includes("phone") || key.includes("mobile")) return profile.phone;
  if (key.includes("location") || key.includes("city") || key.includes("address")) return profile.location;
  if (key.includes("linkedin")) return profile.linkedin;
  if (key === "github" || key.includes("github")) return profile.github;
  if (key.includes("portfolio") || key.includes("website")) return profile.portfolio;
  if (key.includes("years") && key.includes("experience")) return profile.yearsExperience;
  if (key.includes("current") && key.includes("company")) return profile.currentCompany;
  if (key.includes("current") && key.includes("title")) return profile.currentTitle;
  if (key.includes("summary") || key.includes("about")) return profile.summary;
  return undefined;
}

function splitName(full?: string): [string, string] {
  if (!full) return ["", ""];
  const parts = full.trim().split(/\s+/);
  if (parts.length <= 1) return [parts[0] ?? "", ""];
  return [parts[0], parts.slice(1).join(" ")];
}

async function answerQuestion(
  question: string,
  resumeSummary: string
): Promise<{ value: string; confidence: number; source: string }> {
  const schema = z.object({
    value: z.string(),
    confidence: z.number().min(0).max(1),
    source: z.string(),
  });

  const prompt = `
Answer the following application/job question truthfully using ONLY the resume summary
provided. Do NOT invent information. If the resume summary does not contain the answer,
return the literal value "Unknown".

RESUME SUMMARY:
${resumeSummary}

QUESTION:
${question}

Return JSON: { "value": string, "confidence": 0-1, "source": string }
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0.1 });
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { value: "Unknown", confidence: 0, source: "Unable to draft answer" };
  }
  return parsed.data;
}
