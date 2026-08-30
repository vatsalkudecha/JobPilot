import { prisma } from "@/database/client";
import { emit } from "@/lib/events";

/**
 * In-app notifications. Local only; no email/SMS to avoid spam by default.
 * Notification preferences are intentionally minimal: everything is in-app and
 * opt-in to display. High-priority events (resume ready, approval, interview)
 * always create notifications; lower-priority background ones are gated.
 */

const SPAMMY: string[] = []; // reserve list; currently nothing auto-spams.

export async function createNotification(input: {
  title: string;
  message: string;
  type?: "INFO" | "WARNING" | "SUCCESS" | "IMPORTANT";
}) {
  const n = await prisma.notification.create({
    data: {
      title: input.title,
      message: input.message,
      type: input.type ?? "INFO",
    },
  });
  emit("notification.created", { notificationId: n.id });
  return n;
}

export async function listNotifications(limit = 50) {
  return prisma.notification.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

export async function unreadCount() {
  return prisma.notification.count({ where: { read: false } });
}

export async function markRead(id: string) {
  return prisma.notification.update({ where: { id }, data: { read: true } });
}

export async function markAllRead() {
  return prisma.notification.updateMany({ data: { read: true } });
}
