"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Shell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import {
  Select,
} from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { useApi } from "@/lib/useApi";
import { Radar, Compass, RefreshCw, FileText, Briefcase, TrendingDown } from "lucide-react";

type Band = "STRONGLY_RECOMMENDED" | "RECOMMENDED" | "CONSIDER" | "NOT_RECOMMENDED";

interface Opportunity {
  jobId: string;
  company: string;
  role: string;
  location: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  jobUrl: string | null;
  recommendation: Band;
  overallScore: number;
  whyThisJobMatches: string[];
  strengths: string[];
  missingSkills: string[];
  potentialConcerns: string[];
  eligibility: string;
}

interface ScoutReport {
  runId: string;
  generatedAt: string;
  periodLabel: string;
  summary: Record<string, never>;
  opportunities: Opportunity[];
  topGaps: {
    skill: string;
    demandCount: number;
    demandLevel: string;
    yourLevel: string;
    frequency?: number;
    missingJobCount?: number;
    matchingJobCount?: number;
    important?: boolean;
    whyItMatters?: string;
  }[];
}

function bandVariant(b: Band) {
  switch (b) {
    case "STRONGLY_RECOMMENDED":
      return "success" as const;
    case "RECOMMENDED":
      return "info" as const;
    case "CONSIDER":
      return "warn" as const;
    default:
      return "muted" as const;
  }
}

function salary(s: Opportunity) {
  if (s.salaryMin == null && s.salaryMax == null) return "Unknown";
  if (s.salaryMin != null && s.salaryMax != null) return `${s.salaryMin}–${s.salaryMax}`;
  return `${s.salaryMin ?? s.salaryMax}`;
}

export default function ScoutPage() {
  const { toast } = useToast();
  const [scoutInfo, setScoutInfo] = React.useState<{
    settings: {
      enabled: boolean;
      cadenceMinutes: number;
      mode: string;
      maxAnalysesPerRun: number;
      lastRunAt: string | null;
      nextRunAt: string | null;
      running: boolean;
    };
    runs: { id: string; mode: string; startedAt: string; finishedAt: string | null; status: string; summary: unknown }[];
  } | null>(null);
  const [report, setReport] = React.useState<ScoutReport | null>(null);
  const [running, setRunning] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [cadence, setCadence] = React.useState("1440");
  const [mode, setMode] = React.useState("all");

  const refreshInfo = React.useCallback(async () => {
    const res = await fetch("/api/scout", { cache: "no-store" });
    const json = await res.json();
    if (json.ok) {
      setScoutInfo(json.data);
      setCadence(String(json.data.settings.cadenceMinutes ?? 1440));
      setMode(json.data.settings.mode ?? "all");
    }
  }, []);

  const loadReport = React.useCallback(async () => {
    const res = await fetch("/api/scout/report/latest", { cache: "no-store" });
    const json = await res.json();
    if (json.ok && json.data?.report) setReport(json.data.report);
  }, []);

  React.useEffect(() => {
    refreshInfo();
    loadReport();
  }, [refreshInfo, loadReport]);

  const run = async (m: string) => {
    setRunning(true);
    try {
      const res = await fetch("/api/scout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: m }),
      });
      const json = await res.json();
      if (!json.ok && !json.data) throw new Error(json.error);
      const r = json.data;
      toast({
        title: r.status === "skipped" ? "Already running" : `${r.classified?.new ?? 0} new, ${r.classified?.updated ?? 0} updated`,
        description: r.status === "skipped" ? r.message : `${r.sourcesChecked ?? 0} sources · ${r.pipeline?.recommended ?? 0} recommendations`,
        variant: r.status === "skipped" ? "warning" : "success",
      });
      await refreshInfo();
    } catch (e) {
      toast({ title: "Scout run failed", description: (e as Error).message, variant: "error" });
    } finally {
      setRunning(false);
    }
  };

  const generate = async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/scout/report/latest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error ?? json.error_message);
      if (json.data?.report) setReport(json.data.report);
      toast({ title: "Report ready", description: "Today's Scout report has been generated.", variant: "success" });
    } catch (e) {
      toast({ title: "Report failed", description: (e as Error).message, variant: "error" });
    } finally {
      setGenerating(false);
    }
  };

  const saveSettings = async () => {
    const res = await fetch("/api/scout/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cadenceMinutes: Number(cadence) || 1440, mode }),
    });
    const json = await res.json();
    if (!json.ok) {
      toast({ title: "Could not save settings", description: json.error, variant: "error" });
      return;
    }
    toast({ title: "Settings saved", variant: "success" });
    await refreshInfo();
  };

  const toggleEnabled = async (enabled: boolean) => {
    const res = await fetch("/api/scout/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    const json = await res.json();
    if (json.ok) {
      toast({ title: enabled ? "Auto-scan enabled" : "Auto-scan disabled", variant: "success" });
    } else {
      toast({ title: "Could not update", description: json.error, variant: "error" });
    }
    await refreshInfo();
  };

  const settings = scoutInfo?.settings;

  return (
    <Shell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Compass className="h-5 w-5 text-primary" /> Job Scout
            </h1>
            <p className="text-muted-foreground text-sm">
              Local-first career intelligence: scan sources, classify, rank, and tell you which jobs are worth your time.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {settings?.lastRunAt && (
              <span className="text-xs text-muted-foreground">
                Last run {format(new Date(settings.lastRunAt), "dd MMM HH:mm")}
                {settings.nextRunAt ? ` · next ${format(new Date(settings.nextRunAt), "dd MMM HH:mm")}` : ""}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={refreshInfo}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => run("all")} disabled={running || settings?.running}>
            {running ? <Radar className="h-4 w-4 animate-spin" /> : <Radar className="h-4 w-4" />}
            {running ? "Scouting…" : "Run Scout (all sources)"}
          </Button>
          <Button variant="outline" onClick={() => run("high_priority")} disabled={running || settings?.running}>
            High-priority only
          </Button>
          <Button variant="outline" onClick={generate} disabled={generating}>
            {generating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            {generating ? "Generating…" : "Generate today’s report"}
          </Button>
          <Link href="/jobs" className="text-sm text-primary hover:underline">Browse jobs</Link>
        </div>

        {/* Scheduling */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Scheduling</CardTitle>
            <CardDescription>
              Schedules run in-process while the app is open; otherwise use `npm run scout` with cron/launchd.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-4">
            <div className="flex items-center gap-2">
              <Switch checked={settings?.enabled ?? false} onCheckedChange={toggleEnabled} aria-label="Enable auto-scan" />
              <span className="text-sm">Auto-scan</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground">Every (min)</label>
              <Input
                type="number"
                value={cadence}
                min={15}
                max={10080}
                className="w-28"
                onChange={(e) => setCadence(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground">Mode</label>
              <Select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="w-40"
              >
                <option value="all">All sources</option>
                <option value="high_priority">High priority</option>
                <option value="selected">Selected</option>
              </Select>
            </div>
            <Button size="sm" variant="secondary" onClick={saveSettings}>Save</Button>
          </CardContent>
        </Card>

        {/* Report */}
        {report && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold">{report.periodLabel}</h2>
              <p className="text-xs text-muted-foreground">
                Generated {format(new Date(report.generatedAt), "dd MMM yyyy HH:mm")} ·{" "}
                {report.opportunities.length} opportunities
              </p>
            </div>

            {report.opportunities.length === 0 && (
              <Card>
                <CardContent className="p-6 text-sm text-muted-foreground">
                  No opportunities to show yet. Verify &amp; enable a source, then run the Scout — or import a job manually
                  from <Link href="/jobs" className="text-primary underline">Jobs</Link>.
                </CardContent>
              </Card>
            )}

            <div className="grid xl:grid-cols-2 gap-4">
              {report.opportunities.map((o) => (
                <Card key={o.jobId} className={o.recommendation === "STRONGLY_RECOMMENDED" ? "border-emerald-400/50" : ""}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{o.role}</CardTitle>
                        <CardDescription>
                          {o.company} · {o.location ?? "Unknown location"}
                          {o.workMode ? ` · ${o.workMode}` : ""} · {salary(o)}
                        </CardDescription>
                      </div>
                      <Badge variant={bandVariant(o.recommendation)}>{o.recommendation.replace(/_/g, " ")}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="text-sm space-y-2">
                    <div className="flex flex-wrap gap-2 text-xs">
                      <Badge variant="info">Match {o.overallScore}%</Badge>
                      <Badge variant="muted">{o.eligibility.replace(/_/g, " ")}</Badge>
                    </div>
                    {o.whyThisJobMatches.map((w, i) => (
                      <p key={i} className="text-muted-foreground">{w}</p>
                    ))}
                    {o.strengths.length > 0 && (
                      <ul className="list-disc list-inside text-emerald-700 dark:text-emerald-300">
                        {o.strengths.slice(0, 3).map((s, i) => <li key={i}>{s}</li>)}
                      </ul>
                    )}
                    {o.missingSkills.length > 0 && (
                      <p className="text-amber-700 dark:text-amber-300">
                        Missing: {o.missingSkills.slice(0, 5).join(", ")}
                      </p>
                    )}
                    {o.potentialConcerns.length > 0 && (
                      <p className="text-muted-foreground text-xs">{o.potentialConcerns.join(" · ")}</p>
                    )}
                    <div className="flex gap-3 pt-1">
                      {o.jobUrl && (
                        <a href={o.jobUrl} target="_blank" rel="noreferrer" className="text-primary text-xs underline">
                          View posting
                        </a>
                      )}
                      <Link href="/jobs" className="text-primary text-xs underline">Open in Jobs</Link>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {report.topGaps.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <TrendingDown className="h-4 w-4" /> Top Skill Gaps
                  </CardTitle>
                  <CardDescription>Across today&apos;s recommended jobs.</CardDescription>
                </CardHeader>
                <CardContent className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {report.topGaps.slice(0, 9).map((g) => (
                    <div key={g.skill} className="rounded-md border p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-medium capitalize">{g.skill}</span>
                        <Badge variant={g.yourLevel === "Missing" ? "warn" : "muted"}>{g.yourLevel}</Badge>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {g.missingJobCount ?? 0}/{g.matchingJobCount ?? 0} matched · required in {Math.round((g.frequency ?? 0) * 100)}% of jobs
                      </div>
                      {/* Learning a skill does not guarantee employment. */}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Recent runs */}
            {scoutInfo && scoutInfo.runs.length > 0 && (
              <div className="text-xs text-muted-foreground space-y-1">
                <p className="font-semibold text-sm text-foreground">Recent runs</p>
                {scoutInfo.runs.slice(0, 5).map((r) => (
                  <div key={r.id} className="flex items-center justify-between border-b border-muted pb-1">
                    <span className="capitalize">{r.mode.replace(/_/g, " ")} · {format(new Date(r.startedAt), "dd MMM HH:mm")}</span>
                    <span className={r.status === "completed" ? "text-emerald-600" : r.status === "failed" ? "text-red-600" : "text-amber-600"}>
                      {r.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!report && (
          <Card>
            <CardContent className="p-6 text-sm text-muted-foreground flex items-center gap-2">
              <Briefcase className="h-4 w-4" />
              No report yet. Run the Scout, then generate today&apos;s report.
            </CardContent>
          </Card>
        )}
      </div>
    </Shell>
  );
}