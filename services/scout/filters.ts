// Deterministic pre-AI filters. These run BEFORE any Ollama work, so the AI
// budget is only spent on jobs the user is genuinely likely to act on. Every
// function is pure and unit-testable offline.
//
// Only eligibility carries hard vetoes (NOT_ELIGIBLE can never pass). Everything
// else is a preference: absent preferences never filter anything out, and a job
// with missing signal is passed (never silently dropped).

import { findMatchingTargetRole } from "@/lib/roleMatch";

export type WorkModePref = "remote" | "hybrid" | "on-site";

export interface ProfileScoutPrefs {
  targetRoles: string[];
  preferredTech: string[];
  preferredCompanies: string[];
  excludedCompanies: string[];
  preferredLocations: string[];
  workModes: WorkModePref[];
  minSalary?: number | null;
  maxSalary?: number | null;
  relocationOk: boolean;
}

export interface ScoutJobView {
  role: string;
  company: string;
  location?: string | null;
  workMode?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  closedAt?: Date | string | null;
}

export interface FilterResult {
  accepted: boolean;
  skippedFor: string[];
}

export function normalizeWorkModePref(value: string): WorkModePref | undefined {
  const v = value.trim().toLowerCase();
  if (v.includes("remote") || v.includes("from home") || v.includes("wfh")) return "remote";
  if (v.includes("hybrid")) return "hybrid";
  if (v.includes("on-site") || v.includes("onsite") || v.includes("office")) return "on-site";
  return undefined;
}

export function jobWorkMode(workMode?: string | null): WorkModePref | undefined {
  return normalizeWorkModePref(workMode ?? "");
}

export function normalizeCompany(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Company excluded when it matches (normalized substring) any exclusions. */
export function companyDisallowed(company: string, excludes: string[]): boolean {
  if (!excludes.length) return false;
  const c = normalizeCompany(company);
  if (!c) return false;
  return excludes.some(
    (e) => normalizeCompany(e).length > 0 && c.includes(normalizeCompany(e))
  );
}

/** Any company preferred when the list is non-empty and no entry matches. */
export function companyPreferred(company: string, prefers: string[]): boolean {
  if (!prefers.length) return true; // no preference = no constraint
  const c = normalizeCompany(company);
  if (!c) return false;
  return prefers.some(
    (p) => normalizeCompany(p).length > 0 && c.includes(normalizeCompany(p))
  );
}

export function roleTargetMatches(role: string, targets: string[]): boolean {
  if (!targets.length) return true;
  return findMatchingTargetRole(role, targets).matched;
}

export function isRemoteCapable(job: ScoutJobView): boolean {
  const wm = jobWorkMode(job.workMode);
  return wm === "remote";
}

/**
 * Location preference: an empty list never filters. A non-empty list requires
 * the job to be remote-capable OR carry a preferred location. Jobs with no
 * location signal are passed (they may still be remote).
 */
export function passesLocationFilter(job: ScoutJobView, prefs: ProfileScoutPrefs): boolean {
  if (!prefs.preferredLocations.length) return true;
  if (isRemoteCapable(job)) return true;
  const loc = (job.location ?? "").toLowerCase();
  if (!loc) return true;
  return prefs.preferredLocations.some((p) => loc.includes(p.trim().toLowerCase()));
}

/**
 * Work-mode preference: an empty list never filters. A job that clearly maps to
 * a preferred mode passes; unknown work modes are passed (not dropped).
 */
export function passesWorkModeFilter(job: ScoutJobView, prefs: ProfileScoutPrefs): boolean {
  if (!prefs.workModes.length) return true;
  const wm = jobWorkMode(job.workMode);
  if (!wm) return true;
  return prefs.workModes.includes(wm);
}

/**
 * Salary preference: only enforced when both the preference and the job expose
 * a number. No salary shown means "unknown" — never a rejection.
 */
export function passesSalaryFilter(job: ScoutJobView, prefs: ProfileScoutPrefs): boolean {
  if (prefs.minSalary != null && job.salaryMax != null) {
    if (job.salaryMax < prefs.minSalary) return false;
  }
  if (prefs.maxSalary != null && job.salaryMin != null) {
    if (job.salaryMin > prefs.maxSalary) return false;
  }
  return true;
}

/**
 * Order of application: hard veto (company exclude) first, then role, then
 * the location/work-mode/salary preferences. Reasons are collected for the UI
 * and for tests.
 */
export function applyDeterministicFilters(
  job: ScoutJobView,
  prefs: ProfileScoutPrefs
): FilterResult {
  const skippedFor: string[] = [];

  if (companyDisallowed(job.company, prefs.excludedCompanies)) {
    skippedFor.push("Company is on your excluded list.");
    return { accepted: false, skippedFor };
  }
  if (!roleTargetMatches(job.role, prefs.targetRoles)) {
    skippedFor.push("Role does not match your target roles.");
    return { accepted: false, skippedFor };
  }
  if (!passesLocationFilter(job, prefs)) {
    skippedFor.push("Location does not match your preferred locations.");
    return { accepted: false, skippedFor };
  }
  if (!passesWorkModeFilter(job, prefs)) {
    skippedFor.push("Work mode does not match your preferences.");
    return { accepted: false, skippedFor };
  }
  if (!passesSalaryFilter(job, prefs)) {
    skippedFor.push("Salary is below your minimum.");
    return { accepted: false, skippedFor };
  }
  if (job.closedAt) {
    skippedFor.push("Job is closed.");
    return { accepted: false, skippedFor };
  }

  return { accepted: true, skippedFor };
}