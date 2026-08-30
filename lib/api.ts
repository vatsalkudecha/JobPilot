import { NextResponse } from "next/server";

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ ok: true, data }, init);
}

export function err(message: string, status = 400, detail?: unknown) {
  return NextResponse.json(
    { ok: false, error: message, detail: detail ?? undefined },
    { status }
  );
}

export function parseBody<T>(body: unknown): T {
  return body as T;
}
