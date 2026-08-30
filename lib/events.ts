/**
 * Minimal in-process event bus for real-time updates (Server-Sent Events).
 * Because the server is a single process with a single-writer SQLite DB,
 * an in-memory pub/sub is sufficient and dependency-free.
 */

export type EventType =
  | "application.updated"
  | "application.created"
  | "job.created"
  | "job.analyzed"
  | "job.matched"
  | "job.discovered"
  | "job.closed"
  | "job.discovery.started"
  | "job.discovery.completed"
  | "job.discovery.failed"
  | "job.scout.started"
  | "job.scout.source.started"
  | "job.scout.source.completed"
  | "job.scout.source.failed"
  | "job.scout.completed"
  | "job.scout.failed"
  | "job.collected"
  | "job.collection.started"
  | "job.collection.completed"
  | "job.source.checked"
  | "source.updated"
  | "resume.created"
  | "resume.versioned"
  | "notification.created"
  | "settings.updated";

export interface DomainEvent {
  type: EventType;
  payload?: unknown;
  at: Date;
}

type Listener = (event: DomainEvent) => void;

const listeners = new Set<Listener>();

export function emit(type: EventType, payload?: unknown): void {
  const event: DomainEvent = { type, payload, at: new Date() };
  for (const l of listeners) {
    try {
      l(event);
    } catch (e) {
      // listeners must never break the event loop
      console.error("Event listener error:", e);
    }
  }
}

export function onEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function offEvent(listener: Listener): void {
  listeners.delete(listener);
}
