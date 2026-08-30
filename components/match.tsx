"use client";

import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

export function MatchScore({ score }: { score: number | null | undefined }) {
  const s = score ?? 0;
  const color =
    s >= 80 ? "bg-emerald-500" : s >= 60 ? "bg-amber-500" : s >= 40 ? "bg-orange-500" : "bg-red-500";
  return (
    <div className="flex items-center gap-2">
      <Progress value={s} className="w-20" />
      <span className={cn("text-sm font-semibold", s >= 60 ? "text-emerald-600" : "text-orange-600")}>
        {s}%
      </span>
    </div>
  );
}
