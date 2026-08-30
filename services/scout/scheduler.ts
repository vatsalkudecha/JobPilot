// Job Scout — in-process scheduler loop (node-only; NOT wired into Next.js).
//
// Why this is a plain module and not instrumentation.ts:
//   Next.js 14.2.35 bundles instrumentation.ts for the edge runtime in addition
//   to nodejs. The scout code path pulls node-only builtins (crypto/fs/path via
//   prisma + lib/fileUtils) that the edge bundle cannot resolve, so the graph
//   cannot be statically imported from instrumentation.ts. A
//   `import(/* webpackIgnore: true */ ...)` sidesteps the build but is never
//   emitted server-side, so the runtime `import()` fails with
//   ERR_MODULE_NOT_FOUND.
//
// The supported scheduling path is therefore the CLI — either a scheduled
// one-shot (`npm run scout`, e.g. from macOS launchd) or a persistent ticker
// process (`npm run scout --watch`, e.g. a launchd KeepAlive job).

import { getScoutSettings } from "@/services/scout/settings";
import { runScout } from "@/services/scout/service";

const TICK_MS = 60_000;
// Tolerate the ticker being a few minutes late without double-running.
const LEEWAY_MS = 15 * 60_000;

export interface ScoutTickerHandle {
  stop: () => void;
}

export type DueRunOutcome = "not-enabled" | "not-due" | "busy" | "completed" | "failed";

/**
 * One due-check pass: run only when scheduling is enabled AND the next run time
 * is within the leeway window. The in-DB run lock protects against overlapping
 * with a manual API run or another CLI run.
 */
export async function runDueScoutIfScheduled(): Promise<DueRunOutcome> {
  const settings = await getScoutSettings();
  if (!settings.enabled || !settings.nextRunAt) return "not-enabled";
  if (Date.now() < settings.nextRunAt.getTime() - LEEWAY_MS) return "not-due";

  const result = await runScout({
    mode: (settings.mode ?? "all") as "all" | "high_priority" | "selected",
  });
  if (result.status === "skipped") return "busy";
  return result.status;
}

/**
 * Start a persistent ticker. Suitable for a long-lived process (dev machine,
 * or a launchd KeepAlive wrapper around `npm run scout --watch`).
 */
export function startScoutTicker(opts: { tickMs?: number } = {}): ScoutTickerHandle {
  const tickMs = opts.tickMs ?? TICK_MS;

  const tick = () => {
    runDueScoutIfScheduled().catch((e) => {
      // The ticker must never take down the process it lives in.
      console.error("[scout] scheduled tick failed:", (e as Error).message);
    });
  };

  const id = setInterval(tick, tickMs);
  // Prime immediately so a due run is not delayed a whole tick.
  tick();
  return { stop: () => clearInterval(id) };
}