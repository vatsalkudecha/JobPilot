"use client";

import { Badge } from "@/components/ui/badge";
import { APPLICATION_STATUSES } from "@/types/domain";

const variantMap: Record<string, "default" | "success" | "warn" | "info" | "muted" | "destructive" | "outline"> = {
  APPLIED: "success",
  INTERVIEW: "info",
  OFFER: "success",
  REJECTED: "destructive",
  REVIEW_REQUIRED: "warn",
  READY_TO_APPLY: "info",
  WITHDRAWN: "muted",
  SKIPPED: "muted",
};

export function StatusBadge({ status }: { status: string }) {
  const variant = variantMap[status] ?? "outline";
  return <Badge variant={variant}>{status.replace(/_/g, " ")}</Badge>;
}

export function StatusLegend() {
  return (
    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
      {APPLICATION_STATUSES.map((s) => (
        <span key={s} className="inline-flex items-center gap-1">
          <StatusBadge status={s} />
        </span>
      ))}
    </div>
  );
}
