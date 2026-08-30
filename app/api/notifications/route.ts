import { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { listNotifications, unreadCount } from "@/services/notifications.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const [notifications, unread] = await Promise.all([listNotifications(), unreadCount()]);
  return ok({ notifications, unread });
}
