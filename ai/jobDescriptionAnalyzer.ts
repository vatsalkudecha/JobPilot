import { z } from "zod";
import { chatJSON } from "@/lib/llm";

export const JobAnalysisSchema = z.object({
  roleSummary: z.string(),
  topResponsibilities: z.array(z.string()).default([]),
  requiredSkills: z.array(z.string()).default([]),
  preferredSkills: z.array(z.string()).default([]),
  programmingLanguages: z.array(z.string()).default([]),
  frameworks: z.array(z.string()).default([]),
  databases: z.array(z.string()).default([]),
  cloud: z.array(z.string()).default([]),
  devops: z.array(z.string()).default([]),
  testing: z.array(z.string()).default([]),
  systemDesign: z.array(z.string()).default([]),
  softSkills: z.array(z.string()).default([]),
  educationRequirements: z.string().optional(),
  experienceRequirements: z.string().optional(),
  salaryInfo: z.string().optional(),
  keywords: z.array(z.string()).default([]),
  atsKeywords: z.array(z.string()).default([]),
  // Location / eligibility extraction. ONLY what the JD states. Use "Unknown"
  // for single-field strings and empty arrays when there is no evidence.
  jobLocation: z.string().optional(),
  workMode: z.enum(["REMOTE", "HYBRID", "ON_SITE", "UNKNOWN"]).optional(),
  allowedCountries: z.array(z.string()).optional(),
  allowedRegions: z.array(z.string()).optional(),
  workAuthorization: z.array(z.string()).optional(),
  countryRestrictedTo: z.string().optional(),
  visaRequired: z.boolean().optional(),
  relocationRequired: z.boolean().optional(),
  indiaAllowed: z.boolean().optional(),
  worldwideRemote: z.boolean().optional(),
  remoteAllowed: z.boolean().optional(),
});

export type JobAnalysisData = z.infer<typeof JobAnalysisSchema>;

/**
 * Analyze a job description: extract required/preferred skills, responsibilities,
 * keywords, a concise summary, and location/eligibility facts.
 * Only extracts what is present in the JD; never guesses.
 */
export async function jobDescriptionAnalyzer(
  rawJd: string,
  context?: { role?: string; company?: string }
): Promise<JobAnalysisData> {
  const prompt = `
You are a job description analyzer. Analyze the job description below.

STRICT RULES:
- "requiredSkills" = skills the JD explicitly marks as required/must-have.
- "preferredSkills" = skills the JD marks as preferred/nice-to-have (if not clearly
  preferred, do not guess; treat ambiguous ones as required only when explicit).
- Only extract skills and information that actually appear in the JD.
- Produce a concise roleSummary (2-3 sentences).
- keywords = important terms/technologies. atsKeywords = terms an ATS would key on.
- If salary/education/experience not mentioned, use empty string / omit.

LOCATION RULES (never guess):
- jobLocation = the working location verbatim (e.g. "Bangalore, India",
  "Remote - Worldwide", "Remote US only"). If absent use "Unknown".
- workMode = REMOTE if the JD explicitly says remote; HYBRID if hybrid;
  ON_SITE if on-site/office; otherwise UNKNOWN.
- allowedCountries = countries explicitly listed as eligible work locations.
- allowedRegions = regions explicitly listed (e.g. WORLDWIDE, EMEA, EUROPE, APAC, US).
- countryRestrictedTo = if the JD says "only" / "restricted to" a country/region.
- indiaAllowed = true ONLY if the JD explicitly includes India as a work location.
- worldwideRemote = true ONLY if the JD explicitly allows worldwide/global remote.
- visaRequired / relocationRequired / remoteAllowed = true ONLY if explicitly stated.
- If something is not mentioned, use "Unknown" for strings, empty array for lists,
  and omit booleans (do not guess).

Job context: ${context?.role ? `Role: ${context.role}` : ""}${context?.company ? ` Company: ${context.company}` : ""}

Return a single JSON object matching exactly:
{
  "roleSummary": string,
  "topResponsibilities": string[],
  "requiredSkills": string[],
  "preferredSkills": string[],
  "programmingLanguages": string[],
  "frameworks": string[],
  "databases": string[],
  "cloud": string[],
  "devops": string[],
  "testing": string[],
  "systemDesign": string[],
  "softSkills": string[],
  "educationRequirements": string,
  "experienceRequirements": string,
  "salaryInfo": string,
  "keywords": string[],
  "atsKeywords": string[],
  "jobLocation": string,
  "workMode": "REMOTE" | "HYBRID" | "ON_SITE" | "UNKNOWN",
  "allowedCountries": string[],
  "allowedRegions": string[],
  "workAuthorization": string[],
  "countryRestrictedTo": string,
  "visaRequired": boolean,
  "relocationRequired": boolean,
  "indiaAllowed": boolean,
  "worldwideRemote": boolean,
  "remoteAllowed": boolean
}

JOB DESCRIPTION:
${rawJd}
`;

  const raw = await chatJSON<unknown>(prompt, { temperature: 0.2 });

  const parsed = JobAnalysisSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `JD analyzer returned data not matching schema: ${parsed.error.message}`
    );
  }
  return parsed.data;
}
