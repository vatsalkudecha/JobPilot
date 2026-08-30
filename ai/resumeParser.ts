import { z } from "zod";
import { chatJSON } from "@/lib/llm";

// -- Schema (zod v4) -----------------------------------------------------

const skillObject = z.object({
  programmingLanguages: z.array(z.string()).default([]),
  frameworks: z.array(z.string()).default([]),
  databases: z.array(z.string()).default([]),
  cloud: z.array(z.string()).default([]),
  devops: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  softSkills: z.array(z.string()).default([]),
});

const experienceSchema = z.object({
  company: z.string(),
  role: z.string(),
  location: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  responsibilities: z.array(z.string()).default([]),
  achievements: z.array(z.string()).default([]),
});

const projectSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  technologies: z.array(z.string()).default([]),
  responsibilities: z.array(z.string()).default([]),
  results: z.array(z.string()).default([]),
});

const educationSchema = z.object({
  institution: z.string(),
  degree: z.string(),
  dates: z.string().optional(),
  gpa: z.string().optional(),
});

export const ParsedResumeSchema = z.object({
  personal: z.object({
    name: z.string(),
    email: z.string(),
    phone: z.string().optional(),
    location: z.string().optional(),
    linkedin: z.string().optional(),
    github: z.string().optional(),
    portfolio: z.string().optional(),
  }),
  summary: z.string(),
  education: z.array(educationSchema).default([]),
  experience: z.array(experienceSchema).default([]),
  projects: z.array(projectSchema).default([]),
  skills: skillObject,
  certifications: z.array(z.string()).default([]),
  achievements: z.array(z.string()).default([]),
  other: z.string().optional(),
});

export type ParsedResumeData = z.infer<typeof ParsedResumeSchema>;

/**
 * Parse a raw resume (plain text) into structured data using the LLM.
 * The model is strictly told never to invent information — only extract what
 * is present, and use "Unknown" when a field is absent.
 */
export async function resumeParser(rawText: string): Promise<ParsedResumeData> {
  const prompt = `
You are a resume parser. Extract structured information from the resume below.

STRICT RULES:
- Only extract information that is explicitly present in the resume text.
- Do NOT add, infer, or reconstruct missing experience, skills, education,
  projects, or metrics.
- If a field is not present, use an empty string or empty array (never fabricate
  a value such as "N/A" for personal fields). For personal.name and personal.email,
  use "Unknown" only if truly absent (they should usually be present).
- Classify skills into the provided categories based on how they are described.
- Do not merge skills loosely; only list a skill if the resume shows evidence of it.

Return a single JSON object exactly matching this shape:
{
  "personal": {
    "name": string,
    "email": string,
    "phone": string,        // omit if absent
    "location": string,     // omit if absent
    "linkedin": string,     // omit if absent
    "github": string,       // omit if absent
    "portfolio": string     // omit if absent
  },
  "summary": string,
  "education": [
    { "institution": string, "degree": string, "dates": string, "gpa": string }
  ],
  "experience": [
    {
      "company": string, "role": string, "location": string,
      "startDate": string, "endDate": string,
      "responsibilities": string[],
      "achievements": string[]
    }
  ],
  "projects": [
    {
      "name": string, "description": string,
      "technologies": string[],
      "responsibilities": string[],
      "results": string[]
    }
  ],
  "skills": {
    "programmingLanguages": string[],
    "frameworks": string[],
    "databases": string[],
    "cloud": string[],
    "devops": string[],
    "tools": string[],
    "softSkills": string[]
  },
  "certifications": string[],
  "achievements": string[],
  "other": string
}

RESUME TEXT:
${rawText}
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0 });

  const parsed = ParsedResumeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Resume parser returned data not matching the schema: ${parsed.error.message}`
    );
  }
  return parsed.data;
}
