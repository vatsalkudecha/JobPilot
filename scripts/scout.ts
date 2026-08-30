// Job Scout — command-line runner (primary scheduling layer).
//
// Use with your OS scheduler:
//   npm run scout                                  # all sources (one-shot)
//   npm run scout high_priority                    # preferred-company sources
//   npm run scout selected <sourceId> <sourceId>…  # explicit sources
//   npm run scout --watch                          # persistent ticker loop
//   npm run scout high_priority --watch            # ticker loop, high_priority? no — mode applies to one-shot only
//
// The in-DB run lock makes concurrent CLI / API runs safe to overlap. For a
// one-shot scheduled pass from macOS, point a launchd job (StartInterval) at
// `npm run scout`. For a keep-alive process, use `npm run scout --watch`.

import "dotenv/config";
import { runScout } from "@/services/scout/service";
import { startScoutTicker } from "@/services/scout/scheduler";

async function main() {
  const args = process.argv.slice(2);
  const watch = args.includes("--watch");

  if (watch) {
    const handle = startScoutTicker();
    process.stdout.write(
      "Job Scout ticker started (Ctrl-C to stop). Scheduling is opt-in: runs only when\n" +
        "Scout scheduling is enabled and nextRunAt is due. Locked concurrent runs are skipped.\n"
    );
    // Keep the process alive while the ticker's interval owns the event loop.
    const keepAlive = setInterval(() => {}, 1 << 30);
    const stop = () => {
      handle.stop();
      clearInterval(keepAlive);
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }

  const mode = (args[0] ?? "all") as "all" | "high_priority" | "selected";
  const sourceIds = args.slice(1).filter(Boolean);

  const result = await runScout({
    mode,
    sourceIds: mode === "selected" && sourceIds.length ? sourceIds : undefined,
  });

  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  process.exit(result.status === "completed" ? 0 : 1);
}

main().catch((e) => {
  process.stderr.write((e as Error).stack ?? String(e) + "\n");
  process.exit(1);
});