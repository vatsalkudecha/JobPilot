import { NextRequest } from "next/server";
import { onEvent, DomainEvent } from "@/lib/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events endpoint for real-time dashboard updates.
 * In-process pub/sub (see lib/events.ts). Because DB writes in this personal
 * app happen in the same Next.js process, events emitted during those writes
 * are relayed live to connected browsers.
 */
export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();
  const signal = req.signal;

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (s: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(s));
        } catch {
          closed = true;
        }
      };

      send(`: connected\n\n`);

      const unsubscribe = onEvent((event: DomainEvent) => {
        send(`data: ${JSON.stringify(event)}\n\n`);
      });

      const heartbeat = setInterval(() => send(`: heartbeat\n\n`), 25000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      };

      const onAbort = () => cleanup();
      if (signal) {
        if (signal.aborted) cleanup();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
