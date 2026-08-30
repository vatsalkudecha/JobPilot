"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApi, postJson } from "@/lib/useApi";
import { useLiveEvents } from "@/lib/useLiveEvents";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { StatusBadge } from "@/components/status-badge";
import { MatchScore } from "@/components/match";
import { useToast } from "@/components/ui/toast";
import { format } from "date-fns";
import { ExternalLink, Download, CheckCircle2, Sparkles } from "lucide-react";
import { EligibilityBadge } from "@/components/eligibility-badge";

interface Answer {
  id: string;
  fieldName: string;
  fieldType: string;
  proposedValue?: string | null;
  confidence?: number | null;
  source?: string | null;
  status: string;
  isApproved: boolean;
  approvedValue?: string | null;
}

interface Event {
  id: string;
  type: string;
  message: string;
  createdAt: string;
}

interface ApplicationDetail {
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
    workMode?: string | null;
    jobUrl?: string | null;
    salaryMin?: number | null;
    salaryMax?: number | null;
    salaryCurrency?: string | null;
datePosted?: string | null;
    jobDescriptionRaw: string;
    analysis?: {
      summary?: string;
      locationEligibility?: string;
      eligibilityReason?: string;
      requiredSkills?: string[];
      preferredSkills?: string[];
      responsibilities?: string[];
      keywords?: string[];
      matchResult?: {
        overallScore?: number;
        matchingSkills?: string[];
        partialMatches?: string[];
        missingSkills?: string[];
        breakdown?: Record<string, number>;
      } | null;
    } | null;
  };
  answers: Answer[];
  events: Event[];
  resumeVersion?: {
    versionLabel: string;
    filePath: string;
    changesSummary: {
      section: string;
      original: string;
      tailored: string;
      reason: string;
    }[];
    tailoredData?: unknown;
  } | null;
  interviewPrep?: {
    questions: {
      category: string;
      question: string;
      whyAsked: string;
      expectWhat: string;
      myExperience?: string;
      answerStructure: string;
    }[];
    notes?: string;
  } | null;
  documents?: { id: string; kind: string; filePath: string }[];
}

export default function ApplicationDetailPage() {
  const params = useParams<{ id: string }>();
  const api = useApi<{ application: ApplicationDetail }>(`/api/applications/${params.id}`);
  const { toast } = useToast();
  const app = api.data?.application;

  useLiveEvents(api.refetch);

  if (api.loading && !app) return <Shell><p>Loading...</p></Shell>;
  if (!app) return <Shell><p>Application not found.</p></Shell>;

  const downloadHref = (p: string) => `/api/files/download?path=${encodeURIComponent(p)}`;

  const doApprove = async () => {
    const classification = app.job.analysis?.locationEligibility ?? "UNKNOWN";
    const reason = app.job.analysis?.eligibilityReason;
    if (classification === "UNKNOWN" || classification === "POSSIBLY_ELIGIBLE") {
      const okGo = confirm(
        `Job eligibility is ${classification.replace(/_/g, " ").toLowerCase()}.` +
          (reason ? ` Reason: ${reason}` : "") +
          `\n\nIndia is your eligible work base. Proceed only if India is an eligible location for this role. Continue?`
      );
      if (!okGo) return;
    }
    try {
      await postJson(`/api/applications/${app.id}/approve`, {
        eligibilityConfirmed: true,
      });
      toast({ title: "Approved", description: "Application marked ready to apply.", variant: "success" });
      api.refetch();
    } catch (e) {
      toast({ title: "Error", description: (e as Error).message, variant: "error" });
    }
  };

  const doApply = async () => {
    try {
      await postJson(`/api/applications/${app.id}/apply`);
      toast({ title: "Recorded", description: "Application marked as applied.", variant: "success" });
      api.refetch();
    } catch (e) {
      toast({ title: "Error", description: (e as Error).message, variant: "error" });
    }
  };

  const doPrep = async () => {
    try {
      toast({ title: "Generating interview prep...", variant: "info" });
      await postJson(`/api/applications/${app.id}/prep`);
      toast({ title: "Interview prep ready", variant: "success" });
      api.refetch();
    } catch (e) {
      toast({ title: "Error", description: (e as Error).message, variant: "error" });
    }
  };

  const required = app.job.analysis?.requiredSkills ?? [];
  const preferred = app.job.analysis?.preferredSkills ?? [];
  const match = app.job.analysis?.matchResult;
  const eligibility = app.job.analysis?.locationEligibility;
  const eligibilityReason = app.job.analysis?.eligibilityReason;

  return (
    <Shell>
      <div className="space-y-6">
        <div>
          <Link href="/applications" className="text-sm text-primary hover:underline">
            ← Back
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold">
              {app.job.role} @ {app.job.company}
            </h1>
            <StatusBadge status={app.status} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
            <span>{app.portal}</span>
            <span>{app.job.location}</span>
            {app.job.workMode && <Badge variant="outline">{app.job.workMode}</Badge>}
            <EligibilityBadge eligibility={eligibility} reason={eligibilityReason} />
            {app.dateApplied && <span>Applied {format(new Date(app.dateApplied), "dd MMM yyyy")}</span>}
            {app.job.jobUrl && (
              <a href={app.job.jobUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Job link <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {/* Action bar */}
        <div className="flex flex-wrap gap-2">
          {app.status === "REVIEW_REQUIRED" && (
            <Button onClick={doApprove}>
              <CheckCircle2 className="h-4 w-4" /> Approve &amp; Prepare
            </Button>
          )}
          {app.status === "READY_TO_APPLY" && (
            <Button onClick={doApply}>
              <CheckCircle2 className="h-4 w-4" /> I&apos;ve Submitted (Automated or Assisted)
            </Button>
          )}
          <Button variant="outline" onClick={doPrep}>
            <Sparkles className="h-4 w-4" /> Generate Interview Prep
          </Button>
          {app.resumeVersion && (
            <div className="inline-flex items-center gap-2">
              <a href={downloadHref(app.resumeVersion.filePath)} className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium shadow-sm hover:bg-accent">
                <Download className="h-4 w-4" /> Resume PDF ({app.resumeVersion.versionLabel})
              </a>
              <a href={downloadHref(app.resumeVersion.filePath.replace(/\.pdf$/, ".docx"))} className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium shadow-sm hover:bg-accent">
                <Download className="h-4 w-4" /> DOCX
              </a>
            </div>
          )}
        </div>

        {/* Match + skills summary */}
        <div className="grid lg:grid-cols-3 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Match Score</CardTitle>
            </CardHeader>
            <CardContent>
              <MatchScore score={app.matchScore} />
              {match?.breakdown && (
                <div className="mt-4 space-y-1 text-sm">
                  {Object.entries(match.breakdown).map(([k, v]) => (
                    <div key={k} className="flex justify-between">
                      <span className="capitalize text-muted-foreground">{k.replace(/_/g, " ")}</span>
                      <span className="font-medium">{v}%</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Role Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <p>{app.job.analysis?.summary ?? "No analysis yet."}</p>
              <SkillRow label="Matching" skills={match?.matchingSkills ?? []} color="text-emerald-600" />
              <SkillRow label="Partial" skills={match?.partialMatches ?? []} color="text-amber-600" />
              <SkillRow label="Missing" skills={match?.missingSkills ?? []} color="text-red-600" />
              <SkillRow label="Required in JD" skills={required} color="text-foreground" />
              <SkillRow label="Preferred in JD" skills={preferred} color="text-foreground" />
            </CardContent>
          </Card>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="info">
          <TabsList>
            <TabsTrigger value="info">Job Details</TabsTrigger>
            <TabsTrigger value="changes">Resume Changes</TabsTrigger>
            <TabsTrigger value="answers">Application Answers</TabsTrigger>
            <TabsTrigger value="prep">Interview Prep</TabsTrigger>
            <TabsTrigger value="timeline">Timeline</TabsTrigger>
          </TabsList>

          <TabsContent value="info">
            <Card>
              <CardContent className="p-6 space-y-4">
                <div className="text-sm whitespace-pre-wrap">{app.job.jobDescriptionRaw}</div>
                {app.job.analysis?.keywords && app.job.analysis.keywords.length > 0 && (
                  <div>
                    <div className="text-sm font-medium mb-1">Keywords</div>
                    <div className="flex flex-wrap gap-1">
                      {app.job.analysis.keywords.map((k) => (
                        <Badge key={k} variant="secondary">{k}</Badge>
                      ))}
                    </div>
                  </div>
                )}
                {app.job.analysis?.responsibilities && app.job.analysis.responsibilities.length > 0 && (
                  <div>
                    <div className="text-sm font-medium mb-1">Top Responsibilities</div>
                    <ul className="list-disc pl-5 text-sm space-y-1">
                      {app.job.analysis.responsibilities.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="changes">
            <Card>
              <CardContent className="p-6">
                {!app.resumeVersion || app.resumeVersion.changesSummary.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No changes recorded.</p>
                ) : (
                  <div className="space-y-4">
                    {app.resumeVersion.changesSummary.map((c, i) => (
                      <div key={i} className="rounded-lg border p-4">
                        <Badge variant="outline">{c.section}</Badge>
                        <div className="mt-2 grid md:grid-cols-2 gap-3 text-sm">
                          <div>
                            <div className="text-xs text-muted-foreground">Original</div>
                            <div className="text-muted-foreground line-through">{c.original || "(removed)"}</div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Tailored</div>
                            <div>{c.tailored}</div>
                          </div>
                        </div>
                        <div className="mt-2 text-xs text-muted-foreground">Reason: {c.reason}</div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="answers">
            <Card>
              <CardContent className="p-6">
                {app.answers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No application answers prepared yet. Use the form assistant to map fields.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {app.answers.map((a) => (
                      <div key={a.id} className="rounded-lg border p-4">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{a.fieldName}</span>
                          {a.fieldType === "question" && <Badge variant="secondary">question</Badge>}
                          {a.status === "UNKNOWN" && <Badge variant="warn">needs review</Badge>}
                          {a.isApproved && <Badge variant="success">approved</Badge>}
                        </div>
                        <div className="mt-1 text-sm">{a.proposedValue || a.approvedValue || "Unknown"}</div>
                        {a.source && (
                          <div className="text-xs text-muted-foreground mt-1">Source: {a.source} · Confidence {Math.round((a.confidence ?? 0) * 100)}%</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="prep">
            <Card>
              <CardContent className="p-6">
                {!app.interviewPrep || app.interviewPrep.questions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No interview prep generated. Click &quot;Generate Interview Prep&quot; above.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {app.interviewPrep.questions.map((q, i) => (
                      <div key={i} className="rounded-lg border p-4">
                        <div className="flex items-center gap-2">
                          <Badge variant={q.category === "technical" ? "info" : "secondary"}>{q.category}</Badge>
                        </div>
                        <div className="mt-2 font-medium text-sm">{q.question}</div>
                        <div className="mt-2 text-xs text-muted-foreground"><b>Why they ask:</b> {q.whyAsked}</div>
                        <div className="text-xs text-muted-foreground mt-1"><b>Expectation:</b> {q.expectWhat}</div>
                        {q.myExperience && <div className="text-xs mt-1"><b>Your experience:</b> {q.myExperience}</div>}
                        <div className="text-xs mt-1"><b>Answer structure:</b> {q.answerStructure}</div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="timeline">
            <Card>
              <CardContent className="p-6">
                <div className="relative border-l pl-6 space-y-4">
                  {app.events.map((e) => (
                    <div key={e.id} className="relative">
                      <div className="absolute -left-[31px] top-1 h-3 w-3 rounded-full bg-primary" />
                      <div className="text-xs text-muted-foreground">
                        {format(new Date(e.createdAt), "dd MMM HH:mm")}
                      </div>
                      <div className="text-sm font-medium">{e.message}</div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </Shell>
  );
}

function SkillRow({ label, skills, color }: { label: string; skills: string[]; color: string }) {
  if (!skills || skills.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground w-16">{label}:</span>
      {skills.map((s) => (
        <Badge key={s} variant="outline" className={color}>{s}</Badge>
      ))}
    </div>
  );
}
