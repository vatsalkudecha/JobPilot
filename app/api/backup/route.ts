import { NextRequest, NextResponse } from "next/server";
import { ok } from "@/lib/api";
import { createBackup, listBackups } from "@/services/data.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const file = await createBackup();
  return ok({ file });
}

export async function GET() {
  const backups = await listBackups();
  return ok({ backups });
}
