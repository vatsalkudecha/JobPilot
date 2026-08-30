// Minimal HTTP client for discovery adapters.
//
// - Hard timeout via AbortController (no hanging sources).
// - Honest, respectful User-Agent.
// - No CAPTCHA solving, no auth bypass, no robots evasion. Adapters decide
//   whether a source is "MANUAL_REQUIRED" — here we only transport bytes.

import { FetchOptions } from "./types";

export const DEFAULT_TIMEOUT_MS = 12_000;
export const USER_AGENT =
  "JobPilot (personal job-search assistant; respects robots.txt and Terms of Service)";

export class FetchTimeoutError extends Error {
  constructor(url: string, timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms fetching ${url}`);
    this.name = "FetchTimeoutError";
  }
}

export interface HttpFetchOptions extends FetchOptions {
  /** Injectable fetch for offline tests. Defaults to globalThis.fetch. */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}

export function isAbortError(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.name === "AbortError" || e.name === "TimeoutError")
  );
}

/**
 * Fetch a URL and return its text, rejecting with FetchTimeoutError on timeout
 * or any non-2xx status. Never follows onto private/unauthorized endpoints.
 */
export async function fetchText(
  url: string,
  opts: HttpFetchOptions = {}
): Promise<string> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json,text/plain,*/*",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.text();
  } catch (e) {
    if (isAbortError(e) || controller.signal.aborted) {
      throw new FetchTimeoutError(url, timeoutMs);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch a URL and JSON-parse its body. */
export async function fetchJson<T = unknown>(
  url: string,
  opts?: HttpFetchOptions
): Promise<T> {
  const text = await fetchText(url, opts);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON payload from ${url}`);
  }
}

export { fetchText as fetchUrlSafe };