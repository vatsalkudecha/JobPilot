"use client";

import { ELIGIBILITY_LABEL } from "@/lib/eligibilityMatch";

export type Eligibility = "ELIGIBLE" | "POSSIBLY_ELIGIBLE" | "NOT_ELIGIBLE" | "UNKNOWN";

const meta: Record<Eligibility, { icon: string; className: string }> = {
  ELIGIBLE: { icon: "🟢", className: "text-emerald-600" },
  POSSIBLY_ELIGIBLE: { icon: "🟡", className: "text-amber-600" },
  UNKNOWN: { icon: "⚪", className: "text-muted-foreground" },
  NOT_ELIGIBLE: { icon: "🔴", className: "text-red-600" },
};

/**
 * Location-eligibility indicator for a job. Shows the classification dot, label,
 * and (when provided) the reason.
 */
export function EligibilityBadge({
  eligibility,
  reason,
  showReason = true,
}: {
  eligibility?: string | null;
  reason?: string | null;
  showReason?: boolean;
}) {
  const e: Eligibility =
    eligibility === "ELIGIBLE" || eligibility === "POSSIBLY_ELIGIBLE" || eligibility === "NOT_ELIGIBLE"
      ? eligibility
      : "UNKNOWN";
  const m = meta[e];
  return (
    <div className="space-y-0.5">
      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${m.className}`}>
        <span aria-hidden>{m.icon}</span>
        {ELIGIBILITY_LABEL[e]}
      </span>
      {showReason && reason && (
        <div className="text-xs text-muted-foreground">{reason}</div>
      )}
    </div>
  );
}