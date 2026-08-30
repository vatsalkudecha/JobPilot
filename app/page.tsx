"use client";

import * as React from "react";
import Link from "next/link";
import { useApi } from "@/lib/useApi";
import { useLiveEvents } from "@/lib/useLiveEvents";
import { DashboardMetrics, ApplicationRowDto } from "@/types/api";
import { Shell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/status-badge";
import { MatchScore } from "@/components/match";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { DiscoveryReportDto } from "@/types/api";
import { Radar, Sparkles, Compass } from "lucide-react";

export default function OverviewPage() {
  const metrics = useApi<DashboardMetrics>("/api/dashboard");
  const apps = useApi<{ applications: ApplicationRowDto[] }>("/api/applications");
  const gaps = useApi<{ gaps: { skill: string; demandLevel: string; demandCount: number }[] }>(
    "/api/skill-gaps"
  );
  const { toast } = useToast();
  const [discovering, setDiscovering] = React.useState(false);
  const [report, setReport] = React.useState<DiscoveryReportDto | null>(null);
  const [scouting, setScouting] = React.useState(false);

  useLiveEvents(() => {
    metrics.refetch();
    apps.refetch();
  });

  const runScout = async () => {
    setScouting(true);
    try {
      const res = await fetch("/api/scout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "high_priority" }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      const r = json.data;
      const n = r.classified?.new ?? 0;
      toast({
        title:
          r.status === "skipped"
            ? "A Scout run is already in progress"
            : n > 0
            ? `${n} new job${n === 1 ? "" : "s"} surfaced`
            : "Scout scan complete",
        description:
          r.status === "skipped"
            ? r.message
            : `${r.sourcesChecked ?? 0} sources scanned${r.pipeline?.recommended ? ` · ${r.pipeline.recommended} recommendations` : ""}`,
        variant: n > 0 ? "success" : "info",
      });
      metrics.refetch();
    } catch (e) {
      toast({ title: "Scout run failed", description: (e as Error).message, variant: "error" });
    } finally {
      setScouting(false);
    }
  };

  const discover = async () => {
    setDiscovering(true);
    try {
      const res = await fetch("/api/job-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "high_priority" }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      setReport(json.data as DiscoveryReportDto);
      const r = json.data as DiscoveryReportDto;
      toast({
        title: r.newJobs > 0 ? `${r.newJobs} new ${r.newJobs === 1 ? "job" : "jobs"} found` : "Discovery complete",
        description: `${r.sourcesChecked} sources checked · ${r.duplicatesSkipped} duplicates · ${r.ignored} filtered · ${r.sourcesUnavailable} manual`,
        variant: r.newJobs > 0 ? "success" : "info",
      });
      metrics.refetch();
      apps.refetch();
    } catch (e) {
      toast({ title: "Discovery failed", description: (e as Error).message, variant: "error" });
    } finally {
      setDiscovering(false);
    }
  };

  const m: DashboardMetrics = metrics.data ?? ({} as DashboardMetrics);

  const statCards = [
    { label: "Total Jobs Found", value: m.totalJobs ?? 0 },
    { label: "Applications", value: m.applications ?? 0 },
    { label: "Applied", value: m.applied ?? 0 },
    { label: "This Week", value: m.applicationsThisWeek ?? 0 },
    { label: "This Month", value: m.applicationsThisMonth ?? 0 },
    { label: "Interviews", value: m.interviews ?? 0 },
    { label: "Offers", value: m.offers ?? 0 },
    { label: "Rejections", value: m.rejections ?? 0 },
  ];

  const rateCards = [
    { label: "Application Rate", value: `${m.applicationRate ?? 0}%` },
    { label: "Interview Rate", value: `${m.interviewRate ?? 0}%` },
    { label: "Offer Rate", value: `${m.offerRate ?? 0}%` },
    { label: "Avg Match", value: `${m.averageMatchScore ?? 0}%` },
    { label: "Avg Days to Response", value: `${m.averageDaysToResponse ?? 0}` },
  ];

  const recent = (apps.data?.applications ?? []).slice(0, 8);

  return (
    <Shell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Overview</h1>
          <p className="text-muted-foreground text-sm">Your job-search dashboard</p>
        </div>

        {/* Discover jobs */}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={discover} disabled={discovering}>
            {discovering ? <Radar className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {discovering ? "Discovering jobs…" : "Discover Jobs"}
          </Button>
          <Link href="/jobs" className="text-sm text-primary hover:underline">Browse all jobs</Link>
          {report && (
            <span className="text-xs text-muted-foreground">
              Last run: {report.newJobs} new · {report.sourcesChecked} sources · {report.duplicatesSkipped} duplicates · {report.ignored} filtered
            </span>
          )}
        </div>

        {/* Stat cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {statCards.map((s) => (
            <Card key={s.label}>
              <CardContent className="p-4">
                <div className="text-2xl font-bold">{s.value}</div>
                <div className="text-xs text-muted-foreground">{s.label}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Rate cards */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {rateCards.map((s) => (
            <Card key={s.label}>
              <CardContent className="p-4">
                <div className="text-lg font-semibold">{s.value}</div>
                <div className="text-xs text-muted-foreground">{s.label}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Job Scout */}
        <div className="rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-primary" />
              <h2 className="text-base font-semibold">Job Scout</h2>
              <span className="text-xs text-muted-foreground">
                {m.scout?.enabled
                  ? `Auto-scan scheduled${m.scout.nextRunAt ? ` for ${format(new Date(m.scout.nextRunAt), "dd MMM HH:mm")}` : ""}`
                  : "Auto-scan off (manual/CLI)"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/scout" className="text-sm text-primary hover:underline">
                Open Scout report
              </Link>
              <Button size="sm" onClick={runScout} disabled={scouting}>
                {scouting ? <Radar className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {scouting ? "Scouting…" : "Run Scout"}
              </Button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {[
              { label: "Jobs for You Today", value: m.scout?.jobsForYouToday ?? 0, to: "/scout" },
              { label: "New Jobs Today", value: m.scout?.newJobsToday ?? 0 },
              { label: "Updated Today", value: m.scout?.updatedToday ?? 0 },
              { label: "Closed Today", value: m.scout?.closedToday ?? 0 },
              { label: "Skill Gaps", value: m.scout?.skillGaps ?? 0 },
              { label: "Last Run", value: m.scout?.lastRunAt ? format(new Date(m.scout.lastRunAt), "dd MMM") : "—" },
            ].map((s) =>
              s.to ? (
                <Link key={s.label} href={s.to}>
                  <Card className="hover:border-primary/40 transition-colors">
                    <CardContent className="p-3">
                      <div className="text-xl font-bold">{s.value}</div>
                      <div className="text-xs text-muted-foreground">{s.label}</div>
                    </CardContent>
                  </Card>
                </Link>
              ) : (
                <Card key={s.label}>
                  <CardContent className="p-3">
                    <div className="text-xl font-bold">{s.value}</div>
                    <div className="text-xs text-muted-foreground">{s.label}</div>
                  </CardContent>
                </Card>
              )
            )}
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-6">
          {/* Recent applications */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Recent Applications</CardTitle>
              <CardDescription>
                <Link href="/applications" className="text-primary hover:underline">
                  View all
                </Link>
              </CardDescription>
            </CardHeader>
            <CardContent>
              {recent.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No applications yet. Add a job and run analysis to get started.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Company</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Match</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recent.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="font-medium">{a.job.company}</TableCell>
                        <TableCell>{a.job.role}</TableCell>
                        <TableCell>
                          <MatchScore score={a.matchScore} />
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={a.status} />
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {a.dateApplied
                            ? format(new Date(a.dateApplied), "dd MMM yyyy")
                            : format(new Date(a.createdAt), "dd MMM")}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* Top skill gaps */}
          <Card>
            <CardHeader>
              <CardTitle>Top Skill Gaps</CardTitle>
              <CardDescription>
                <Link href="/skill-gaps" className="text-primary hover:underline">
                  Details
                </Link>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {(gaps.data?.gaps ?? []).slice(0, 6).map((g) => {
                const pct = Math.min(100, (g.demandCount / Math.max(1, gaps.data!.gaps[0]?.demandCount ?? 1)) * 100);
                return (
                  <div key={g.skill} className="space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium capitalize">{g.skill}</span>
                      <span className="text-muted-foreground">demand {g.demandCount}</span>
                    </div>
                    <Progress value={pct} className="bg-muted" />
                  </div>
                );
              })}
              {(gaps.data?.gaps ?? []).length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Analyze jobs to see skill gaps.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </Shell>
  );
}
