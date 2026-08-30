"use client";

import * as React from "react";
import { useApi, postJson } from "@/lib/useApi";
import { SkillGapDto } from "@/types/api";
import { Shell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/components/ui/toast";
import { RefreshCw } from "lucide-react";

export default function SkillGapsPage() {
  const api = useApi<{ gaps: SkillGapDto[] }>("/api/skill-gaps");
  const { toast } = useToast();
  const [recomputing, setRecomputing] = React.useState(false);

  const recompute = async () => {
    setRecomputing(true);
    try {
      toast({ title: "Recomputing skill gaps...", description: "Uses Ollama for recommendations.", variant: "info" });
      const res = await fetch("/api/skill-gaps?recompute=true&llm=true");
      const json = await res.json();
      if (!json.ok) throw new Error(json.error ?? "Failed");
      api.refetch();
      toast({ title: "Skill gaps updated", variant: "success" });
    } catch (e) {
      toast({ title: "Failed", description: (e as Error).message, variant: "error" });
    } finally {
      setRecomputing(false);
    }
  };

  const gaps = api.data?.gaps ?? [];

  return (
    <Shell>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Skill Gaps</h1>
            <p className="text-sm text-muted-foreground">
              Skills demanded by your target jobs that you lack or could strengthen.
            </p>
          </div>
          <Button variant="outline" onClick={recompute} disabled={recomputing}>
            <RefreshCw className={`h-4 w-4 ${recomputing ? "animate-spin" : ""}`} /> Recompute
          </Button>
        </div>

        {gaps.length === 0 ? (
          <Card><CardContent className="p-6 text-sm text-muted-foreground">
            No skill gaps computed yet. Analyze jobs to populate this view.
          </CardContent></Card>
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {gaps.map((g) => (
              <Card key={g.skill}>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base capitalize">{g.skill}</CardTitle>
                    <Badge variant={g.yourLevel === "Missing" ? "destructive" : g.yourLevel === "Weak" ? "warn" : "info"}>
                      {g.yourLevel}
                    </Badge>
                  </div>
                  <CardDescription>
                    Demand: {g.demandCount} job{g.demandCount > 1 ? "s" : ""} · {g.demandLevel}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Progress
                    value={Math.min(100, (g.demandCount / Math.max(1, gaps[0]?.demandCount ?? 1)) * 100)}
                    className="bg-muted"
                  />
                  <p className="text-sm">{g.whyItMatters}</p>
                  {g.learningPath.length > 0 && (
                    <div>
                      <div className="text-sm font-medium mb-1">Recommended Learning Path</div>
                      <ol className="list-decimal pl-5 text-sm space-y-1">
                        {g.learningPath.map((step, i) => <li key={i}>{step}</li>)}
                      </ol>
                    </div>
                  )}
                  {g.suggestedProjects && (
                    <div className="text-sm"><b>Suggested projects:</b> {g.suggestedProjects}</div>
                  )}
                  {g.interviewQuestions.length > 0 && (
                    <div>
                      <div className="text-sm font-medium mb-1">Likely Interview Questions</div>
                      <ul className="list-disc pl-5 text-sm space-y-1">
                        {g.interviewQuestions.map((q, i) => <li key={i}>{q}</li>)}
                      </ul>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </Shell>
  );
}
