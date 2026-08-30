// Shared domain types for JobPilot.

// ------------------------------------------------------------------
// Parsed Resume
// ------------------------------------------------------------------

export interface ParsedEducation {
  institution: string;
  degree: string;
  dates?: string;
  gpa?: string;
}

export interface ParsedExperience {
  company: string;
  role: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  responsibilities: string[];
  achievements: string[];
}

export interface ParsedProject {
  name: string;
  description?: string;
  technologies: string[];
  responsibilities?: string[];
  results?: string[];
}

export interface ParsedSkills {
  programmingLanguages: string[];
  frameworks: string[];
  databases: string[];
  cloud: string[];
  devops: string[];
  tools: string[];
  softSkills: string[];
  [key: string]: string[];
}

export interface ParsedResume {
  personal: {
    name: string;
    email: string;
    phone?: string;
    location?: string;
    linkedin?: string;
    github?: string;
    portfolio?: string;
  };
  summary: string;
  education: ParsedEducation[];
  experience: ParsedExperience[];
  projects: ParsedProject[];
  skills: ParsedSkills;
  certifications: string[];
  achievements: string[];
  other?: string;
}

// ------------------------------------------------------------------
// Job Analysis
// ------------------------------------------------------------------

export interface JobAnalysisResult {
  summary: string;
  roleSummary: string;
  topResponsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  programmingLanguages: string[];
  frameworks: string[];
  databases: string[];
  cloud: string[];
  devops: string[];
  testing: string[];
  systemDesign: string[];
  softSkills: string[];
  educationRequirements?: string;
  experienceRequirements?: string;
  salaryInfo?: string;
  keywords: string[];
  atsKeywords: string[];
  educationRequirementsText?: string;
}

// ------------------------------------------------------------------
// Location eligibility
// ------------------------------------------------------------------

export type Eligibility =
  | "ELIGIBLE"
  | "POSSIBLY_ELIGIBLE"
  | "NOT_ELIGIBLE"
  | "UNKNOWN";

export const ELIGIBILITY_VALUES: Eligibility[] = [
  "ELIGIBLE",
  "POSSIBLY_ELIGIBLE",
  "NOT_ELIGIBLE",
  "UNKNOWN",
];

export function isEligibility(e: string): e is Eligibility {
  return (ELIGIBILITY_VALUES as readonly string[]).includes(e);
}

// ------------------------------------------------------------------
// Match result
// ------------------------------------------------------------------

export interface MatchBreakdown {
  /** Role/title fit against the user's target roles. */
  role: number;
  skills: number;
  experience: number;
  education: number;
  technology: number;
  responsibilities: number;
  /** Location eligibility score (0-100). */
  locationEligibility: number;
  /** Back-compat alias for locationEligibility. */
  location: number;
  experienceLevel: number;
}

export interface SkillMatchItem {
  skill: string;
  status: "MATCH" | "PARTIAL" | "MISSING";
  category: string;
  evidence?: string;
}

export interface MatchResult {
  overallScore: number;
  breakdown: MatchBreakdown;
  matchingSkills: string[];
  partialMatches: string[];
  missingSkills: string[];
  details: SkillMatchItem[];
}

// ------------------------------------------------------------------
// Tailored resume
// ------------------------------------------------------------------

export interface ChangeEntry {
  section: string;
  original: string;
  tailored: string;
  reason: string;
}

export interface TailoredResume {
  structured: ParsedResume;
  changes: ChangeEntry[];
  notes: string;
}

// ------------------------------------------------------------------
// Cover letter
// ------------------------------------------------------------------

export interface CoverLetterResult {
  subject?: string;
  body: string;
}

// ------------------------------------------------------------------
// Application answers
// ------------------------------------------------------------------

export interface ProposedAnswer {
  fieldName: string;
  fieldType: "field" | "question";
  proposedValue?: string;
  confidence: number;
  source?: string;
  status: "PENDING" | "APPROVED" | "EDITED" | "UNKNOWN";
}

// ------------------------------------------------------------------
// Interview prep
// ------------------------------------------------------------------

export interface InterviewQuestion {
  category: string;
  question: string;
  whyAsked: string;
  expectWhat: string;
  myExperience?: string;
  answerStructure: string;
}

export interface InterviewPrepResult {
  questions: InterviewQuestion[];
  notes: string;
}

// ------------------------------------------------------------------
// Skill gap
// ------------------------------------------------------------------

export interface SkillGapResult {
  skill: string;
  demandCount: number;
  demandLevel: "High" | "Medium" | "Low";
  yourLevel: "Strong" | "Medium" | "Weak" | "Missing";
  whyItMatters: string;
  learningPath: string[];
  suggestedProjects: string;
  interviewQuestions: string[];
  // Market skill intelligence (Job Scout), scoped to recommended jobs.
  frequency?: number; // share (0-1) of relevant jobs listing this skill
  matchingJobCount?: number; // relevant jobs where the skill is matched
  missingJobCount?: number; // relevant jobs requiring it but you lack it
  important?: boolean; // required in a meaningful share of relevant jobs
}

// ------------------------------------------------------------------
// Statuses
// ------------------------------------------------------------------

export const APPLICATION_STATUSES = [
  "DISCOVERED",
  "ANALYZING",
  "MATCHED",
  "RESUME_READY",
  "REVIEW_REQUIRED",
  "READY_TO_APPLY",
  "APPLYING",
  "APPLIED",
  "REJECTED",
  "INTERVIEW",
  "OFFER",
  "WITHDRAWN",
  "SKIPPED",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
