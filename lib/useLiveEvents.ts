"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Subscribe to the SSE event stream for live dashboard updates.
 * Calls `onUpdate` whenever any domain event arrives.
 */
export function useLiveEvents(onUpdate: () => void) {
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      es = new EventSource("/api/events");
      es.onmessage = (e) => {
        try {
          const event = JSON.parse(e.data);
          if (event && event.type) onUpdateRef.current();
        } catch {
          /* ignore non-JSON */
        }
      };
      es.onerror = () => {
        es?.close();
        retry = setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      es?.close();
      if (retry) clearTimeout(retry);
    };
  }, []);
}
