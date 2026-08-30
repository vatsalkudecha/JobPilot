import { APPLICATION_STATUSES, ApplicationStatus } from "@/types/domain";

/**
 * Valid transitions for the application state machine.
 * Every transition is validated here; an invalid transition throws.
 */

const ALLOWED: Record<ApplicationStatus, ApplicationStatus[]> = {
  DISCOVERED: ["ANALYZING", "MATCHED", "SKIPPED", "WITHDRAWN"],
  ANALYZING: ["MATCHED", "DISCOVERED"],
  MATCHED: ["RESUME_READY", "SKIPPED", "WITHDRAWN"],
  RESUME_READY: ["REVIEW_REQUIRED", "MATCHED", "SKIPPED"],
  REVIEW_REQUIRED: ["READY_TO_APPLY", "REJECTED", "SKIPPED", "WITHDRAWN"],
  READY_TO_APPLY: ["APPLYING", "REJECTED", "SKIPPED", "WITHDRAWN"],
  APPLYING: ["APPLIED", "READY_TO_APPLY"],
  APPLIED: ["INTERVIEW", "REJECTED", "WITHDRAWN", "OFFER"],
  REJECTED: [],
  INTERVIEW: ["OFFER", "REJECTED", "WITHDRAWN"],
  OFFER: [],
  WITHDRAWN: [],
  SKIPPED: [],
};

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return ALLOWED[from]?.includes(to) ?? false;
}

export function assertTransition(from: ApplicationStatus, to: ApplicationStatus): void {
  if (from === to) return;
  if (!canTransition(from, to)) {
    throw new Error(`Invalid application state transition: ${from} -> ${to}`);
  }
}

export function isStatus(s: string): s is ApplicationStatus {
  return (APPLICATION_STATUSES as readonly string[]).includes(s);
}
