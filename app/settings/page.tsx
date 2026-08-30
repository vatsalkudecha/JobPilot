"use client";

import * as React from "react";
import { useApi } from "@/lib/useApi";
import { Shell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { useLiveEvents } from "@/lib/useLiveEvents";
import { JobSourceDto, DiscoveryReportDto, JobSourceCheckDto } from "@/types/api";
import { Save, Download, Database, Trash2, ExternalLink, RefreshCw, Radar } from "lucide-react";
import { format } from "date-fns";

interface ProfileResponse {
  profile: {
    id: string;
    fullName?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
    linkedin?: string | null;
    github?: string | null;
    portfolio?: string | null;
    summary?: string | null;
    yearsExperience?: number | null;
    currentCompany?: string | null;
    currentTitle?: string | null;
    workAuthorization?: string | null;
    noticePeriod?: string | null;
    expectedSalary?: string | null;
    salaryCurrency?: string | null;
    minSalary?: number | null;
    maxSalary?: number | null;
    relocation?: boolean | null;
  };
  decoded: {
    targetRoles: string[];
    preferredTech: string[];
    preferredLocations: string[];
    workModes: string[];
    preferredCompanies: string[];
    excludeCompanies: string[];
    jobPortals: string[];
    preferredCompanyCountries: string[];
  };
}

function splitOnNewline(s?: string | null): string[] {
  if (!s) return [];
  return s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
}

export default function SettingsPage() {
  const api = useApi<ProfileResponse>("/api/profile");
  const { toast } = useToast();
  const [form, setForm] = React.useState<Record<string, string>>({});
  const [listFields, setListFields] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!api.data) return;
    const p = api.data.profile ?? {};
    setForm({
      fullName: p.fullName ?? "",
      email: p.email ?? "",
      phone: p.phone ?? "",
      location: p.location ?? "",
      linkedin: p.linkedin ?? "",
      github: p.github ?? "",
      portfolio: p.portfolio ?? "",
      summary: p.summary ?? "",
      currentCompany: p.currentCompany ?? "",
      currentTitle: p.currentTitle ?? "",
      workAuthorization: p.workAuthorization ?? "",
      noticePeriod: p.noticePeriod ?? "",
      expectedSalary: p.expectedSalary ?? "",
      yearsExperience: p.yearsExperience?.toString() ?? "",
      minSalary: p.minSalary?.toString() ?? "",
      maxSalary: p.maxSalary?.toString() ?? "",
      salaryCurrency: p.salaryCurrency ?? "INR",
    });
    const d = api.data.decoded;
    setListFields({
      targetRoles: d.targetRoles.join("\n"),
      preferredTech: d.preferredTech.join("\n"),
      preferredLocations: d.preferredLocations.join("\n"),
      workModes: d.workModes.join("\n"),
      preferredCompanies: d.preferredCompanies.join("\n"),
      excludeCompanies: d.excludeCompanies.join("\n"),
      jobPortals: d.jobPortals.join("\n"),
      preferredCompanyCountries: d.preferredCompanyCountries.join("\n"),
    });
  }, [api.data]);

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const setList = (key: string) => (e: React.ChangeEvent<HTMLTextAreaElement>) =>
    setListFields((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    const payload: Record<string, unknown> = { ...form };
    if (payload.yearsExperience) payload.yearsExperience = Number(payload.yearsExperience);
    if (payload.minSalary) payload.minSalary = Number(payload.minSalary);
    if (payload.maxSalary) payload.maxSalary = Number(payload.maxSalary);
    for (const key of Object.keys(listFields)) {
      payload[key] = splitOnNewline(listFields[key]);
    }
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      toast({ title: "Settings saved", variant: "success" });
      api.refetch();
    } catch (e) {
      toast({ title: "Save failed", description: (e as Error).message, variant: "error" });
    }
  };

  const exportData = async () => {
    window.location.href = "/api/export";
  };

  const backup = async () => {
    try {
      await fetch("/api/backup", { method: "POST" });
      toast({ title: "Backup created", description: "Saved to data/backups", variant: "success" });
    } catch (e) {
      toast({ title: "Backup failed", description: (e as Error).message, variant: "error" });
    }
  };

  const deleteAll = async () => {
    if (!confirm("This permanently deletes ALL your data and files. Continue?")) return;
    try {
      const res = await fetch("/api/data", { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      toast({ title: "All data deleted", variant: "success" });
      setTimeout(() => window.location.reload(), 600);
    } catch (e) {
      toast({ title: "Delete failed", description: (e as Error).message, variant: "error" });
    }
  };

  const sources = useApi<{ sources: JobSourceDto[] }>("/api/job-sources");
  const [checkingId, setCheckingId] = React.useState<string | null>(null);
  const [checkingAll, setCheckingAll] = React.useState(false);
  const [report, setReport] = React.useState<DiscoveryReportDto | null>(null);

  useLiveEvents(() => sources.refetch());

  const toggleSource = async (s: JobSourceDto) => {
    try {
      const res = await fetch(`/api/job-sources/${s.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !s.enabled }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      sources.refetch();
    } catch (e) {
      toast({ title: "Update failed", description: (e as Error).message, variant: "error" });
    }
  };

  const checkSource = async (s: JobSourceDto) => {
    setCheckingId(s.id);
    try {
      const res = await fetch("/api/job-sources/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: s.id }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      const r = json.data as JobSourceCheckDto;
      toast({
        title: r.status === "ok" ? "Check complete" : r.message,
        description:
          r.status === "ok"
            ? `${r.jobsFound} seen · ${r.newJobs} new · ${r.duplicates} duplicates · ${r.skipped} filtered`
            : r.message,
        variant: r.status === "error" ? "error" : r.status === "ok" ? "success" : "info",
      });
      sources.refetch();
    } catch (e) {
      toast({ title: "Check failed", description: (e as Error).message, variant: "error" });
    } finally {
      setCheckingId(null);
      await sources.refetch();
    }
  };

  const checkAll = async () => {
    setCheckingAll(true);
    try {
      const res = await fetch("/api/job-sources/check-all", { method: "POST" });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      const r = json.data as DiscoveryReportDto;
      setReport(r);
      toast({
        title: r.newJobs > 0 ? `${r.newJobs} new ${r.newJobs === 1 ? "job" : "jobs"} found` : "Check complete",
        description: `${r.sourcesChecked} sources checked · ${r.newJobs} new · ${r.duplicatesSkipped} duplicates`,
        variant: r.newJobs > 0 ? "success" : "info",
      });
      sources.refetch();
    } catch (e) {
      toast({ title: "Check all failed", description: (e as Error).message, variant: "error" });
    } finally {
      setCheckingAll(false);
      await sources.refetch();
    }
  };

  return (
    <Shell>
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold">Settings</h1>
          <p className="text-sm text-muted-foreground">Profile, job-search preferences, and data management.</p>
        </div>

        <Tabs defaultValue="profile">
          <TabsList>
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="preferences">Job Preferences</TabsTrigger>
            <TabsTrigger value="sources">Job Sources</TabsTrigger>
            <TabsTrigger value="data">Data</TabsTrigger>
          </TabsList>

          <TabsContent value="profile">
            <Card>
              <CardContent className="p-6 grid sm:grid-cols-2 gap-4">
                <Field label="Full Name"><Input value={form.fullName ?? ""} onChange={set("fullName")} /></Field>
                <Field label="Email"><Input value={form.email ?? ""} onChange={set("email")} /></Field>
                <Field label="Phone"><Input value={form.phone ?? ""} onChange={set("phone")} /></Field>
                <Field label="Location"><Input value={form.location ?? ""} onChange={set("location")} /></Field>
                <Field label="LinkedIn"><Input value={form.linkedin ?? ""} onChange={set("linkedin")} /></Field>
                <Field label="GitHub"><Input value={form.github ?? ""} onChange={set("github")} /></Field>
                <Field label="Portfolio"><Input value={form.portfolio ?? ""} onChange={set("portfolio")} /></Field>
                <Field label="Years of Experience"><Input value={form.yearsExperience ?? ""} onChange={set("yearsExperience")} placeholder="3.5" /></Field>
                <Field label="Current Company"><Input value={form.currentCompany ?? ""} onChange={set("currentCompany")} /></Field>
                <Field label="Current Title"><Input value={form.currentTitle ?? ""} onChange={set("currentTitle")} /></Field>
                <Field label="Work Authorization"><Input value={form.workAuthorization ?? ""} onChange={set("workAuthorization")} placeholder="e.g. Citizen, H1B..." /></Field>
                <Field label="Notice Period"><Input value={form.noticePeriod ?? ""} onChange={set("noticePeriod")} /></Field>
                <div className="sm:col-span-2">
                  <Label>Professional Summary</Label>
                  <Textarea value={form.summary ?? ""} onChange={set("summary")} className="min-h-[100px]" />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="preferences">
            <Card>
              <CardContent className="p-6 grid sm:grid-cols-2 gap-4">
                <Field label="Target Roles (one per line)"><Textarea value={listFields.targetRoles ?? ""} onChange={setList("targetRoles")} rows={4} /></Field>
                <Field label="Preferred Technologies (one per line)"><Textarea value={listFields.preferredTech ?? ""} onChange={setList("preferredTech")} rows={4} /></Field>
                <Field label="Preferred Locations (one per line)"><Textarea value={listFields.preferredLocations ?? ""} onChange={setList("preferredLocations")} rows={3} /></Field>
                <Field label="Work Modes (one per line)"><Textarea value={listFields.workModes ?? ""} onChange={setList("workModes")} rows={3} /></Field>
                <Field label="Preferred Companies (one per line)"><Textarea value={listFields.preferredCompanies ?? ""} onChange={setList("preferredCompanies")} rows={3} /></Field>
                <Field label="Companies to Exclude (one per line)"><Textarea value={listFields.excludeCompanies ?? ""} onChange={setList("excludeCompanies")} rows={3} /></Field>
                <Field label="Job Portals (one per line)"><Textarea value={listFields.jobPortals ?? ""} onChange={setList("jobPortals")} rows={3} /></Field>
                <Field label="Preferred Company Countries (one per line)"><Textarea value={listFields.preferredCompanyCountries ?? ""} onChange={setList("preferredCompanyCountries")} rows={3} /></Field>
                <div className="space-y-3">
                  <Field label="Salary Currency">
                    <Input value={form.salaryCurrency ?? ""} onChange={set("salaryCurrency")} />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Min Salary"><Input type="number" value={form.minSalary ?? ""} onChange={set("minSalary")} /></Field>
                    <Field label="Max Salary"><Input type="number" value={form.maxSalary ?? ""} onChange={set("maxSalary")} /></Field>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="sources">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Job Source Registry</CardTitle>
                  <CardDescription>
                    Companies the job searcher can monitor. Sources start <Badge variant="muted">unverified</Badge> and
                    <Badge variant="muted">manual discovery</Badge>. Verify and enable only after checking ToS — automated
                    discovery runs only for enabled + verified sources and can be auto-disabled after failures.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Button variant="outline" onClick={checkAll} disabled={checkingAll}>
                    {checkingAll ? <Radar className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    {checkingAll ? "Checking all sources…" : "Check All Enabled Sources"}
                  </Button>
                  <div className="rounded-md border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Company</TableHead>
                          <TableHead>Source</TableHead>
                          <TableHead>Country</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Verified</TableHead>
                          <TableHead>Enabled</TableHead>
                          <TableHead>Last Checked</TableHead>
                          <TableHead>Jobs Found</TableHead>
                          <TableHead>New Jobs</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(sources.data?.sources ?? []).map((s) => (
                          <TableRow key={s.id}>
                            <TableCell className="font-medium">
                              <div>{s.company || s.name}</div>
                              <div className="text-xs text-muted-foreground">{s.name}</div>
                            </TableCell>
                            <TableCell>
                              <a href={s.baseUrl ?? "#"} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm underline">
                                {s.baseUrl ? new URL(s.baseUrl).hostname : "—"} <ExternalLink className="h-3 w-3" />
                              </a>
                              <div className="text-xs text-muted-foreground">
                                {s.discoveryMethod.replace(/_/g, " ")} · {s.targetRoles?.length ? `${s.targetRoles.length} target roles` : "no target roles"}
                              </div>
                            </TableCell>
                            <TableCell>{s.country || "—"}</TableCell>
                            <TableCell>
                              <Badge variant={s.type === "INDIA_PRODUCT" ? "default" : s.type === "REMOTE_FIRST" ? "outline" : "muted"}>
                                {(s.type ?? "MANUAL").replace(/_/g, " ")}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              {s.verified
                                ? <Badge>Verified</Badge>
                                : <Badge variant="muted" title="Not verified — manual discovery only">Not verified</Badge>}
                            </TableCell>
                            <TableCell>
                              <Switch
                                checked={s.enabled}
                                onCheckedChange={() => toggleSource(s)}
                                aria-label={`Toggle ${s.company || s.name}`}
                              />
                            </TableCell>
                            <TableCell className="text-xs whitespace-nowrap">
                              {s.lastCheckedAt ? format(new Date(s.lastCheckedAt), "MMM d, HH:mm") : "Never"}
                              {s.lastError && (
                                <div className="text-red-600 max-w-[180px] truncate" title={s.lastError}>{s.lastError}</div>
                              )}
                            </TableCell>
                            <TableCell>{s.jobsFoundLastRun ?? 0}</TableCell>
                            <TableCell>
                              {(s.newJobsLastRun ?? 0) > 0 ? (
                                <Badge variant="success">{s.newJobsLastRun}</Badge>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={checkingId === s.id}
                                onClick={() => checkSource(s)}
                              >
                                {checkingId === s.id ? <Radar className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                                {checkingId === s.id ? "Checking…" : "Check"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {report && (
                    <div className="mt-4 text-sm text-muted-foreground">
                      Last run: {report.sourcesChecked} sources · {report.newJobs} new jobs · {report.duplicatesSkipped} duplicates · {report.ignored} ignored · {report.sourcesUnavailable} manual/unverified
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="data">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Backup &amp; Export</CardTitle>
                  <CardDescription>Everything stays on your machine.</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={exportData}><Download className="h-4 w-4" /> Export All Data (JSON)</Button>
                  <Button variant="outline" onClick={backup}><Database className="h-4 w-4" /> Create Backup</Button>
                </CardContent>
              </Card>
              <Card className="border-destructive/40">
                <CardHeader>
                  <CardTitle>Danger Zone</CardTitle>
                  <CardDescription>Permanently erase all resume, job, and application data.</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button variant="destructive" onClick={deleteAll}><Trash2 className="h-4 w-4" /> Delete All Data</Button>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>

        <Button onClick={save}><Save className="h-4 w-4" /> Save Settings</Button>
        <Badge variant="muted" className="ml-2">Local-first · private</Badge>
      </div>
    </Shell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
