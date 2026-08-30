import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { prisma } from "@/database/client";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const job = await prisma.job.findUnique({
    where: { id: params.id },
    include: {
      analysis: true,
      skills: true,
      applications: { include: { events: { orderBy: { createdAt: "desc" } } } },
      versions: true,
    },
  });
  if (!job) return err("Job not found", 404);
  return ok({ job });
}
