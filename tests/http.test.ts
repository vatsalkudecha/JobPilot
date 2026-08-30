import { describe, it, expect } from "vitest";
import { fetchText, FetchTimeoutError } from "@/services/discovery/http";

describe("http timeouts (no hanging sources)", () => {
  it("rejects with FetchTimeoutError when a fetch ignores its abort signal", async () => {
    const never = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    await expect(
      fetchText("https://slow.example/jobs", { timeoutMs: 30, fetchImpl: never })
    ).rejects.toBeInstanceOf(FetchTimeoutError);
  });

  it("rejects on non-2xx status", async () => {
    const failing = async () => new Response("oops", { status: 503 });
    await expect(
      fetchText("https://x.example/jobs", { timeoutMs: 200, fetchImpl: failing })
    ).rejects.toThrow(/HTTP 503/);
  });
});