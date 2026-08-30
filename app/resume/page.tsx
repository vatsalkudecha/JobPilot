"use client";

import * as React from "react";
import { useApi } from "@/lib/useApi";
import { Shell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { UploadCloud, CheckCircle2 } from "lucide-react";

interface ResumeResponse {
  hasResume: boolean;
  resume: { originalFileName: string; fileType: string } | null;
  parsed?: {
    personal: {
      name: string;
      email: string;
      phone?: string;
      location?: string;
      linkedin?: string;
      github?: string;
      portfolio?: string;
    };
    summary: string;
    education: { institution: string; degree: string; dates?: string; gpa?: string }[];
    experience: {
      company: string;
      role: string;
      location?: string;
      startDate?: string;
      endDate?: string;
      responsibilities: string[];
      achievements: string[];
    }[];
    projects: { name: string; description?: string; technologies: string[] }[];
    skills: Record<string, string[]>;
    certifications: string[];
    achievements: string[];
  };
}

export default function ResumePage() {
  const api = useApi<ResumeResponse>("/api/resume");
  const { toast } = useToast();
  const [uploading, setUploading] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/resume", { method: "POST", body: fd });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      toast({ title: "Resume uploaded & parsed", variant: "success" });
      api.refetch();
    } catch (err) {
      toast({ title: "Upload failed", description: (err as Error).message, variant: "error" });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const parsed = api.data?.parsed;

  return (
    <Shell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Master Resume</h1>
          <p className="text-sm text-muted-foreground">
            Upload your resume once. It is the source of truth and is never overwritten.
            Tailored versions are generated from it.
          </p>
        </div>

        {/* Upload */}
        <Card>
          <CardContent className="p-6 flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div className="flex-1">
              {api.data?.hasResume ? (
                <div className="flex items-center gap-2 text-emerald-600">
                  <CheckCircle2 className="h-5 w-5" />
                  <div>
                    <div className="font-medium">{api.data.resume?.originalFileName}</div>
                    <div className="text-xs text-muted-foreground">
                      Parsed &amp; stored locally ({api.data.resume?.fileType})
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-muted-foreground">No resume uploaded yet.</div>
              )}
            </div>
            <input ref={fileRef} type="file" accept=".pdf,.docx,.txt" onChange={upload} className="hidden" />
            <Button onClick={() => fileRef.current?.click()} disabled={uploading}>
              <UploadCloud className="h-4 w-4" /> {api.data?.hasResume ? "Replace Resume" : "Upload Resume"}
            </Button>
          </CardContent>
        </Card>

        {parsed && (
          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="experience">Experience</TabsTrigger>
              <TabsTrigger value="skills">Skills</TabsTrigger>
              <TabsTrigger value="education">Education &amp; More</TabsTrigger>
            </TabsList>

            <TabsContent value="overview">
              <Card>
                <CardContent className="p-6 space-y-4">
                  <div>
                    <div className="text-xl font-bold">{parsed.personal.name}</div>
                    <div className="text-sm text-muted-foreground">
                      {[parsed.personal.email, parsed.personal.phone, parsed.personal.location].filter(Boolean).join(" · ")}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {[parsed.personal.linkedin, parsed.personal.github, parsed.personal.portfolio].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div className="text-sm">{parsed.summary}</div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="experience">
              <Card>
                <CardContent className="p-6 space-y-5">
                  {parsed.experience.map((e, i) => (
                    <div key={i}>
                      <div className="font-semibold">{e.role} — {e.company}</div>
                      <div className="text-xs text-muted-foreground">
                        {[e.location, [e.startDate, e.endDate].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")}
                      </div>
                      <ul className="list-disc pl-5 text-sm mt-1 space-y-1">
                        {e.responsibilities.map((r, j) => <li key={j}>{r}</li>)}
                      </ul>
                      {e.achievements.length > 0 && (
                        <div className="text-sm mt-1">Achievements:</div>
                      )}
                      <ul className="list-disc pl-5 text-sm space-y-1">
                        {e.achievements.map((a, j) => <li key={j}>{a}</li>)}
                      </ul>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="skills">
              <Card>
                <CardContent className="p-6">
                  <div className="grid md:grid-cols-2 gap-4">
                    {Object.entries(parsed.skills).filter(([, v]) => v.length).map(([cat, list]) => (
                      <div key={cat}>
                        <div className="text-sm font-medium capitalize mb-1">{cat.replace(/([A-Z])/g, " $1")}</div>
                        <div className="flex flex-wrap gap-1">
                          {list.map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="education">
              <Card>
                <CardContent className="p-6 space-y-4">
                  {parsed.education.map((e, i) => (
                    <div key={i}>
                      <div className="font-medium">{e.degree}</div>
                      <div className="text-sm text-muted-foreground">{e.institution} {e.dates ? `· ${e.dates}` : ""} {e.gpa ? `· ${e.gpa}` : ""}</div>
                    </div>
                  ))}
                  {parsed.certifications.length > 0 && (
                    <div>
                      <div className="font-medium mb-1">Certifications</div>
                      {parsed.certifications.map((c) => <Badge key={c} variant="outline" className="mr-1">{c}</Badge>)}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        )}
      </div>
    </Shell>
  );
}
