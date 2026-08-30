"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useApi, postJson } from "@/lib/useApi";
import { useLiveEvents } from "@/lib/useLiveEvents";
import { JobDto } from "@/types/api";
import { Shell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/status-badge";
import { MatchScore } from "@/components/match";
import { EligibilityBadge } from "@/components/eligibility-badge";
import { useToast } from "@/components/ui/toast";
import { Plus, Sparkles, ArrowRight, FolderInput, RefreshCw } from "lucide-react";

const LOCATION_FILTERS = [
  "",
  "INDIA",
  "REMOTE_INDIA",
  "REMOTE_WORLDWIDE",
  "REMOTE_EMEA",
  "REMOTE_EUROPE",
  "REMOTE_APAC",
  "OTHER",
];
const ELIGIBILITY_FILTERS = ["", "ELIGIBLE", "POSSIBLY_ELIGIBLE", "UNKNOWN", "NOT_ELIGIBLE"];
const LOCATION_FILTER_LABEL: Record<string, string> = {
  "": "All locations",
  INDIA: "India",
  REMOTE_INDIA: "Remote India",
  REMOTE_WORLDWIDE: "Worldwide Remote",
  REMOTE_EMEA: "EMEA",
  REMOTE_EUROPE: "Europe",
  REMOTE_APAC: "APAC",
  OTHER: "Other",
};

export default function JobsPage() {
  const { toast } = useToast();
  const router = useRouter();
  const [showForm, setShowForm] = React.useState(false);
  const [analyzing, setAnalyzing] = React.useState<string | null>(null);
  const [reanalyzing, setReanalyzing] = React.useState<string | null>(null);
  const [collecting, setCollecting] = React.useState(false);
  const [locationFilter, setLocationFilter] = React.useState("");
  const [eligibilityFilter, setEligibilityFilter] = React.useState("");
  const [form, setForm] = React.useState({
    source: "Manual",
    jobUrl: "",
    company: "",
    role: "",
    location: "",
    workMode: "",
    salaryMin: "",
    salaryMax: "",
    salaryCurrency: "INR",
    jobDescriptionRaw: "",
  });

  const params = new URLSearchParams();
  if (locationFilter) params.set("location", locationFilter);
  if (eligibilityFilter) params.set("eligibility", eligibilityFilter);
  const query = params.toString();

  const api = useApi<{ jobs: JobDto[] }>(`/api/jobs${query ? `?${query}` : ""}`);

  useLiveEvents(api.refetch);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.company || !form.role || !form.jobDescriptionRaw) {
      toast({ title: "Missing fields", description: "Company, role, and job description are required.", variant: "warning" });
      return;
    }
    try {
      const data = await postJson<{ job: JobDto; created: boolean; duplicate: boolean }>("/api/jobs", {
        ...form,
        salaryMin: form.salaryMin ? Number(form.salaryMin) : undefined,
        salaryMax: form.salaryMax ? Number(form.salaryMax) : undefined,
      });
      toast({
        title: data.duplicate ? "Duplicate job" : "Job added",
        description: data.duplicate ? "This job already exists." : `${data.job.company} — ${data.job.role}`,
        variant: data.duplicate ? "warning" : "success",
      });
      setShowForm(false);
      setForm({ source: "Manual", jobUrl: "", company: "", role: "", location: "", workMode: "", salaryMin: "", salaryMax: "", salaryCurrency: "INR", jobDescriptionRaw: "" });
      api.refetch();
    } catch (err) {
      toast({ title: "Error", description: (err as Error).message, variant: "error" });
    }
  };

  const analyze = async (jobId: string) => {
    setAnalyzing(jobId);
    try {
      toast({ title: "Running analysis...", description: "This may take a minute (uses Ollama).", variant: "info" });
      const res = await postJson<{ application: { id: string } }>("/api/applications", { jobId });
      toast({ title: "Analysis complete", description: "Resume tailored, cover letter drafted, ready for review.", variant: "success" });
      api.refetch();
      router.push(`/applications/${res.application.id}`);
    } catch (err) {
      toast({ title: "Analysis failed", description: (err as Error).message, variant: "error" });
    } finally {
      setAnalyzing(null);
    }
  };

  const reanalyze = async (jobId: string) => {
    setReanalyzing(jobId);
    try {
      toast({ title: "Re-running analysis...", description: "Refreshing skills, eligibility, and tailored resume (uses Ollama).", variant: "info" });
      await postJson(`/api/jobs/${jobId}/analyze`);
      toast({ title: "Re-analysis complete", description: "Job analysis and tailored documents refreshed.", variant: "success" });
      api.refetch();
    } catch (err) {
      toast({ title: "Re-analysis failed", description: (err as Error).message, variant: "error" });
    } finally {
      setReanalyzing(null);
    }
  };

  const collectNew = async () => {
    setCollecting(true);
    try {
      toast({ title: "Collecting new jobs...", description: "Running analysis on pending eligible jobs (uses Ollama).", variant: "info" });
      const res = await postJson<{ collected: number; already: number; failed: number; results: { status: string; applicationId?: string | null }[] }>(
        "/api/jobs/collect",
        { mode: "new" }
      );
      const failed = res.results.filter((r) => r.status === "ERROR");
      toast({
        title: `Collected ${res.collected} job${res.collected === 1 ? "" : "s"}`,
        description: `${res.already} already collected.${failed.length ? ` ${failed.length} failed (e.g. no resume yet).` : ""}`,
        variant: res.failed > 0 ? "warning" : "success",
      });
      api.refetch();
      const first = res.results.find((r) => r.status === "COLLECTED" && r.applicationId);
      if (first?.applicationId) router.push(`/applications/${first.applicationId}`);
    } catch (err) {
      toast({ title: "Collection failed", description: (err as Error).message, variant: "error" });
    } finally {
      setCollecting(false);
    }
  };

  const jobs = api.data?.jobs ?? [];

  return (
    <Shell>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Jobs</h1>
            <p className="text-sm text-muted-foreground">Add and analyze job postings.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={collectNew} disabled={collecting}>
              {collecting ? "Collecting..." : <><FolderInput className="h-4 w-4" /> Collect New Jobs</>}
            </Button>
            <Button onClick={() => setShowForm(!showForm)}>
              {showForm ? "Cancel" : <><Plus className="h-4 w-4" /> Add Job</>}
            </Button>
          </div>
        </div>

        {showForm && (
          <Card>
            <CardHeader>
              <CardTitle>Add a Job</CardTitle>
              <CardDescription>
                Paste a job description (and optionally a URL). Analysis runs fully on your machine.
                We do not scrape portals that prohibit automation.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={submit} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Company *</Label>
                    <Input value={form.company} onChange={set("company")} placeholder="Google" />
                  </div>
                  <div>
                    <Label>Role *</Label>
                    <Input value={form.role} onChange={set("role")} placeholder="Software Engineer" />
                  </div>
                  <div>
                    <Label>Job URL</Label>
                    <Input value={form.jobUrl} onChange={set("jobUrl")} placeholder="https://careers.example.com/123" />
                  </div>
                  <div>
                    <Label>Source / Portal</Label>
                    <Select value={form.source} onChange={set("source")}>
                      <option>Manual</option>
                      <option>LinkedIn</option>
                      <option>Naukri</option>
                      <option>Indeed</option>
                      <option>Company Careers</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Location</Label>
                    <Input value={form.location} onChange={set("location")} placeholder="Bangalore" />
                  </div>
                  <div>
                    <Label>Work Mode</Label>
                    <Select value={form.workMode} onChange={set("workMode")}>
                      <option value="">Any</option>
                      <option>Remote</option>
                      <option>Hybrid</option>
                      <option>On-site</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Salary Min</Label>
                    <Input type="number" value={form.salaryMin} onChange={set("salaryMin")} placeholder="10" />
                  </div>
                  <div>
                    <Label>Salary Max</Label>
                    <Input type="number" value={form.salaryMax} onChange={set("salaryMax")} placeholder="20" />
                  </div>
                </div>
                <div>
                  <Label>Job Description *</Label>
                  <Textarea
                    value={form.jobDescriptionRaw}
                    onChange={set("jobDescriptionRaw")}
                    className="min-h-[180px]"
                    placeholder="Paste the full job description here..."
                  />
                </div>
                <Button type="submit">Add Job</Button>
              </form>
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <Select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className="sm:max-w-[220px]">
            {LOCATION_FILTERS.map((f) => (
              <option key={f} value={f}>{LOCATION_FILTER_LABEL[f] ?? f}</option>
            ))}
          </Select>
          <Select value={eligibilityFilter} onChange={(e) => setEligibilityFilter(e.target.value)} className="sm:max-w-[220px]">
            {ELIGIBILITY_FILTERS.map((f) => (
              <option key={f} value={f}>
                {f ? f.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "All eligibility"}
              </option>
            ))}
          </Select>
          <Button variant="outline" onClick={() => { setLocationFilter(""); setEligibilityFilter(""); }}>
            Clear filters
          </Button>
        </div>

        <div className="grid gap-3">
          {jobs.length === 0 && (
            <p className="text-sm text-muted-foreground">No jobs match the current filters.</p>
          )}
          {jobs.map((job) => (
            <Card key={job.id}>
              <CardContent className="p-4 flex flex-wrap items-center gap-4">
                <div className="flex-1 min-w-[200px]">
                  <div className="font-semibold">{job.role}</div>
                  <div className="text-sm text-muted-foreground">
                    {job.company} · {job.location || "Any"} {job.workMode ? `· ${job.workMode}` : ""}
                  </div>
                  <div className="mt-1">
                    <EligibilityBadge
                      eligibility={job.analysis?.locationEligibility}
                      reason={job.analysis?.eligibilityReason}
                    />
                  </div>
                  {job.analysis?.summary && (
                    <div className="text-xs text-muted-foreground mt-1 line-clamp-2">{job.analysis.summary}</div>
                  )}
                </div>
                <div className="text-sm text-muted-foreground">
                  {job.salaryMin || job.salaryMax
                    ? `${job.salaryCurrency ?? ""}${job.salaryMin ?? ""}–${job.salaryMax ?? ""}`
                    : "-"}
                </div>
                <div>
                  <StatusBadge status={job.status} />
                </div>
                {job.analysis?.matchResult && (
                  <div>
                    <MatchScore score={job.analysis.matchResult.overallScore} />
                  </div>
                )}
                {job.applications && job.applications.length > 0 ? (
                  <>
                    <Button variant="outline" onClick={() => router.push(`/applications/${job.applications![0].id}`)}>
                      View Application <ArrowRight className="h-4 w-4" />
                    </Button>
                    <Button variant="secondary" onClick={() => reanalyze(job.id)} disabled={reanalyzing === job.id}>
                      {reanalyzing === job.id ? "Re-analyzing..." : <><RefreshCw className="h-4 w-4" /> Re-analyze</>}
                    </Button>
                  </>
                ) : (
                  <Button variant="secondary" onClick={() => analyze(job.id)} disabled={analyzing === job.id}>
                    {analyzing === job.id ? "Analyzing..." : <><Sparkles className="h-4 w-4" /> Analyze</>}
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </Shell>
  );
}
