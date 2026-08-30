import { NextResponse } from "next/server";
import { exportAll } from "@/services/data.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const { json, timestamp } = await exportAll();
  return new NextResponse(json, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="jobpilot-export-${timestamp}.json"`,
    },
  });
}
