import { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { markRead } from "@/services/notifications.service";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  await markRead(params.id);
  return ok({ ok: true });
}
