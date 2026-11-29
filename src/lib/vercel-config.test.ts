import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");

describe("vercel.json", () => {
  const config = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as {
    ignoreCommand?: string;
    crons?: { path: string; schedule: string }[];
  };

  // Vercel rejects a longer ignoreCommand before building, production included (#1647).
  it("keeps ignoreCommand within Vercel's 256-character limit", () => {
    expect(config.ignoreCommand?.length ?? 0).toBeLessThanOrEqual(256);
  });

  // The skip decision (2026-10-09 preview queue; 2026-10-16 and 2026-10-20 findings) lives in
  // scripts/vercel-ignore-build.mjs and is tested in scripts/vercel-ignore-build.test.ts.
  // It runs git, so Vercel must not strip .git or the script from the clone first (#1647).
  it("runs the skip script and keeps .git and scripts/ in the build source", () => {
    expect(config.ignoreCommand).toBe("node scripts/vercel-ignore-build.mjs");
    const ignored = readFileSync(join(root, ".vercelignore"), "utf8")
      .split("\n")
      .map((line) => line.trim().replace(/^\//, "").replace(/\/$/, ""));
    expect(ignored).not.toContain(".git");
    expect(ignored.filter((line) => line === "scripts" || line.startsWith("scripts/"))).toEqual([]);
  });

  // 2026-11-29: Vercel showed ~$506 accrued by Nov 29 (Active CPU $120, ISR writes $198) while the
  // fee pipeline was not improving. Its timers are off until DB2 replaces it; the operator pause in
  // automation_control still governs manual runs. Re-adding one is a deliberate, reviewed change.
  it("schedules none of the paused pipeline timers", () => {
    const paused = [
      "/api/admin/agents/tick",
      "/api/admin/registry/tick",
      "/api/admin/crew/lane-sync",
      "/api/admin/crew/gate-replay",
      "/api/admin/crew/answer-eval",
      "/api/admin/crew/answer-eval-paid",
      "/api/admin/crew/knox-misses",
      "/api/admin/crew/bayes",
    ];
    const scheduled = (config.crons ?? []).map((cron) => cron.path);
    expect(scheduled.filter((path) => paused.includes(path))).toEqual([]);
  });
});
