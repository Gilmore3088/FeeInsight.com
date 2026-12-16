import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { isPipelineHealthDegraded, MAX_MINUTES_SINCE_SUCCESSFUL_TICK, pipelineHealthProblems, type PipelineHealth } from "./job-health";

const healthy: PipelineHealth = {
  pipeline_enabled: true,
  provider_automation_enabled: true,
  last_successful_tick_at: "2026-10-02T12:00:00.000Z",
  minutes_since_successful_tick: 3,
  blocked_ticks_1h: 0,
  stale_running_steps: 0,
  overdue_state_lanes: 0,
  last_published_at: "2026-10-02T06:00:00.000Z",
  hours_since_last_publish: 6,
  provider_failure_count_24h: 0,
};

/** Minutes between runs of a cron expression whose minute field is fixed or a step. */
function cronIntervalMinutes(schedule: string): number {
  const [minute, hour] = schedule.split(/\s+/);
  const minuteStep = /^\*\/(\d+)$/.exec(minute);
  if (minuteStep) return Number(minuteStep[1]);
  if (minute === "*") return 1;
  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (hourStep) return Number(hourStep[1]) * 60;
  if (hour === "*") return 60;
  return 24 * 60;
}

describe("pipeline health", () => {
  it("is healthy when the pipeline ticks, drains, and publishes", () => {
    expect(pipelineHealthProblems(healthy)).toEqual([]);
    expect(isPipelineHealthDegraded(healthy)).toBe(false);
  });

  it("stays healthy when only the provider stop is engaged (deterministic work continues)", () => {
    expect(isPipelineHealthDegraded({ ...healthy, provider_automation_enabled: false })).toBe(false);
  });

  it("stays healthy just before the next hourly tick (every 12:00 UTC brief read 59 minutes)", () => {
    expect(pipelineHealthProblems({ ...healthy, minutes_since_successful_tick: 59 })).toEqual([]);
  });

  it("allows two missed ticks of the cron vercel.json actually runs, and no more", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    const tick = config.crons.find((cron) => cron.path === "/api/admin/agents/tick");
    expect(tick).toBeDefined();
    const interval = cronIntervalMinutes(tick!.schedule);
    expect(MAX_MINUTES_SINCE_SUCCESSFUL_TICK).toBeGreaterThan(2 * interval);
    expect(MAX_MINUTES_SINCE_SUCCESSFUL_TICK).toBeLessThan(3 * interval);
  });

  it.each<[string, Partial<PipelineHealth>]>([
    ["blocked ticks (the 2026-08-23 outage signature)", { blocked_ticks_1h: 12 }],
    ["no successful tick for 130 minutes (two hourly ticks missed)", { minutes_since_successful_tick: 130 }],
    ["no successful tick ever", { minutes_since_successful_tick: null, last_successful_tick_at: null }],
    ["stuck running steps", { stale_running_steps: 1 }],
    ["overdue lanes", { overdue_state_lanes: 54 }],
    ["no publish for 8 days", { hours_since_last_publish: 192 }],
    ["operator pipeline pause", { pipeline_enabled: false }],
  ])("is degraded for %s", (_label, override) => {
    const problems = pipelineHealthProblems({ ...healthy, ...override });
    expect(problems.length).toBeGreaterThan(0);
  });
});
