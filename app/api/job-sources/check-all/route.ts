import { ok, err } from "@/lib/api";
import { runDiscovery } from "@/services/job-discovery.service";

export const dynamic = "force-dynamic";

/**
 * Check All Enabled Sources — sequential/limited-concurrency discovery across
 * every enabled+verified automated source. Returns the aggregate report.
 */
export async function POST() {
  try {
    const report = await runDiscovery({ mode: "all" });
    return ok(report);
  } catch (e) {
    return err("Check all failed", 500, (e as Error).message);
  }
}