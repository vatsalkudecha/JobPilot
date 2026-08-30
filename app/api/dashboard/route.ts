import { NextResponse } from "next/server";
import { getDashboardMetrics } from "@/services/analytics.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const metrics = await getDashboardMetrics();
  return NextResponse.json({ ok: true, data: metrics });
}
