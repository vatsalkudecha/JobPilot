// Client-facing API payload types.

export interface ScoutMetrics {
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  jobsForYouToday: number;
  newJobsToday: number;
  updatedToday: number;
  closedToday: number;
  skillGaps: number;
}

export interface DashboardMetrics {
  totalJobs: number;
  applications: number;
  applied: number;
  applicationsThisWeek: number;
  applicationsThisMonth: number;
  interviews: number;
  offers: number;
  rejections: number;
  pending: number;
  applicationRate: number;
  interviewRate: number;
  offerRate: number;
  averageMatchScore: number;
  averageDaysToResponse: number;
  topCompanies: { name: string; count: number }[];
  topPortals: { name: string; count: number }[];
  byStatus: { status: string; count: number }[];
  scout: ScoutMetrics;
}

export interface JobDto {
  id: string;
  source: string;
  sourceJobId?: string | null;
  jobUrl?: string | null;
  company: string;
  companyUrl?: string | null;
  role: string;
  location?: string | null;
  workMode?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  experienceRequired?: string | null;
  datePosted?: string | null;
  dateDiscovered: string;
  jobDescriptionRaw: string;
  status: string;
  analysis?: {
    summary?: string | null;
    requiredSkills?: string[];
    preferredSkills?: string[];
    jobLocation?: string | null;
    workMode?: string | null;
    locationEligibility?: string | null;
    eligibilityReason?: string | null;
    matchResult?: {
      overallScore?: number;
      matchingSkills?: string[];
      partialMatches?: string[];
      missingSkills?: string[];
    } | null;
  } | null;
  applications?: { id: string; status: string }[];
}

export interface ApplicationRowDto {
  id: string;
  status: string;
  portal?: string | null;
  matchScore?: number | null;
  dateApplied?: string | null;
  createdAt: string;
  job: {
    company: string;
    role: string;
    location?: string | null;
    salaryMin?: number | null;
    salaryMax?: number | null;
    salaryCurrency?: string | null;
    jobUrl?: string | null;
  };
  resumeVersion?: { versionLabel: string } | null;
}

export interface SkillGapDto {
  skill: string;
  demandCount: number;
  demandLevel: "High" | "Medium" | "Low";
  yourLevel: "Strong" | "Medium" | "Weak" | "Missing";
  whyItMatters: string;
  learningPath: string[];
  suggestedProjects: string;
  interviewQuestions: string[];
}

// ------------------------------------------------------------------
// Job sources / discovery
// ------------------------------------------------------------------

export interface JobSourceDto {
  id: string;
  name: string;
  company?: string | null;
  baseUrl?: string | null;
  type?: string | null;
  country?: string | null;
  enabled: boolean;
  verified: boolean;
  discoveryMethod: string;
  allowedAutomationLevel: string;
  targetRoles: string[];
  requiresAuth: boolean;
  hasApi: boolean;
  notes?: string | null;
  lastCheckedAt?: string | null;
  lastSuccessfulCheckAt?: string | null;
  lastError?: string | null;
  jobsFoundLastRun: number;
  newJobsLastRun: number;
  consecutiveFailures: number;
  autoDisabledUntil?: string | null;
}

export interface ClassifiedCounts {
  new: number;
  existing: number;
  updated: number;
  closed: number;
}

export interface JobSourceCheckDto {
  sourceId: string;
  name: string;
  status: "ok" | "skipped" | "unverified" | "manual" | "disabled" | "error";
  message: string;
  jobsFound: number;
  newJobs: number;
  duplicates: number;
  skipped: number;
  error?: string | null;
  /** Scout mode only: whether this scan retrieved the COMPLETE listing. */
  fullListing?: boolean;
  /** Scout mode only: incremental classification breakdown. */
  classified?: ClassifiedCounts;
}

export interface DiscoveryReportDto {
  newJobs: number;
  duplicatesSkipped: number;
  matchedPreferences: number;
  ignored: number;
  sourcesUnavailable: number;
  sourcesChecked: number;
  perSource: JobSourceCheckDto[];
}
