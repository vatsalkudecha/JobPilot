"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApi } from "@/lib/useApi";
import { useLiveEvents } from "@/lib/useLiveEvents";
import { ApplicationRowDto } from "@/types/api";
import { Shell } from "@/components/shell";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/status-badge";
import { MatchScore } from "@/components/match";
import { APPLICATION_STATUSES } from "@/types/domain";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { format } from "date-fns";

export default function ApplicationsPage() {
  const router = useRouter();
  const [status, setStatus] = React.useState("");
  const [q, setQ] = React.useState("");
  const [debouncedQ, setDebouncedQ] = React.useState("");

  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (debouncedQ) params.set("q", debouncedQ);

  const api = useApi<{ applications: ApplicationRowDto[] }>(
    `/api/applications?${params.toString()}`
  );
  useLiveEvents(api.refetch);

  return (
    <Shell>
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold">Applications</h1>
          <p className="text-sm text-muted-foreground">
            Track and manage every application.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <Input
            placeholder="Search company, role, location..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="sm:max-w-sm"
          />
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:max-w-xs">
            <option value="">All statuses</option>
            {APPLICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ")}
              </option>
            ))}
          </Select>
        </div>

        <Card>
          <CardContent className="p-0">
            {(api.data?.applications ?? []).length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                No applications found. Add a job and run analysis to create one.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Portal</TableHead>
                    <TableHead>Company</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Match</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Applied</TableHead>
                    <TableHead>Resume</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(api.data?.applications ?? []).map((a) => (
                    <TableRow
                      key={a.id}
                      className="cursor-pointer"
                      onClick={() => router.push(`/applications/${a.id}`)}
                    >
                      <TableCell className="text-muted-foreground">{a.portal ?? "-"}</TableCell>
                      <TableCell className="font-medium">{a.job.company}</TableCell>
                      <TableCell>{a.job.role}</TableCell>
                      <TableCell>
                        <MatchScore score={a.matchScore} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={a.status} />
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {a.dateApplied ? format(new Date(a.dateApplied), "dd MMM yyyy") : "-"}
                      </TableCell>
                      <TableCell>{a.resumeVersion?.versionLabel ?? "-"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </Shell>
  );
}
