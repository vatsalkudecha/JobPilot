import { z } from "zod";
import { chatJSON } from "@/lib/llm";
import type { SkillGapResult } from "@/types/domain";

export const SkillGapSchema = z.object({
  skill: z.string(),
  demandCount: z.number(),
  demandLevel: z.enum(["High", "Medium", "Low"]),
  whyItMatters: z.string(),
  learningPath: z.array(z.string()).default([]),
  suggestedProjects: z.string(),
  interviewQuestions: z.array(z.string()).default([]),
});

export async function skillGapAnalyzer(input: {
  skill: string;
  demandCount: number;
  maxDemand: number;
  currentLevel: "Strong" | "Medium" | "Weak" | "Missing";
  sampleContext: string; // snippet of why it's demanded (from JDs)
}): Promise<SkillGapResult> {
  const demandLevel: "High" | "Medium" | "Low" =
    input.demandCount >= input.maxDemand * 0.6
      ? "High"
      : input.demandCount >= input.maxDemand * 0.3
      ? "Medium"
      : "Low";

  const prompt = `
For a personal job-search skill plan, provide guidance for the skill "${input.skill}".
Be practical and truthful. Do not fabricate the candidate's experience.
Learning a skill does not guarantee employment: the market is not obligated to
hire for it, so keep suggestions honest and grounded.

Skill: ${input.skill}
Approximate demand across saved target jobs: ${input.demandCount}
Current self-assessed level: ${input.currentLevel}
Why it is demanded (from job descriptions): ${input.sampleContext || "Unknown"}

Return JSON:
{
  "whyItMatters": string,
  "learningPath": string[],          // concrete, ordered learning steps
  "suggestedProjects": string,       // project ideas to build/strengthen this skill
  "interviewQuestions": string[]     // likely interview questions testing this skill
}
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0.3 });

  const extra = (() => {
    try {
      return SkillGapSchema.omit({ skill: true, demandCount: true, demandLevel: true }).parse(raw);
    } catch {
      return {
        whyItMatters: "Skill appears frequently in your target jobs.",
        learningPath: [],
        suggestedProjects: "",
        interviewQuestions: [],
      };
    }
  })();

  return {
    skill: input.skill,
    demandCount: input.demandCount,
    demandLevel,
    yourLevel: input.currentLevel,
    ...extra,
  };
}
