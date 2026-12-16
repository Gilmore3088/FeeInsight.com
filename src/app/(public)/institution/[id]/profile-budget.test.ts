import { describe, expect, it } from "vitest";
import { SLOW_RENDER_LOG_MS, slowRenderLine } from "./profile-budget";

describe("slowRenderLine", () => {
  it("says nothing for a render within the threshold", () => {
    expect(slowRenderLine(82, SLOW_RENDER_LOG_MS - 1, [{ label: "fees", ms: 7000, outcome: "ok" }])).toBeNull();
  });

  it("names the five slowest reads of a slow render, slowest first", () => {
    const line = slowRenderLine(82, 9_400.4, [
      { label: "fees", ms: 120, outcome: "ok" },
      { label: "peer sets", ms: 9_000, outcome: "ok" },
      { label: "branch footprint", ms: 15_000, outcome: "deadline" },
      { label: "regulator info", ms: 40, outcome: "ok" },
      { label: "complaint trend", ms: 300, outcome: "error" },
      { label: "holding company", ms: 2_000.6, outcome: "pending" },
    ]);
    expect(line).toBe(
      "Institution page slow render: /institution/82 took 9400 ms; slowest reads: branch footprint 15000 ms (deadline), " +
        "peer sets 9000 ms (ok), holding company 2001 ms (pending), complaint trend 300 ms (error), fees 120 ms (ok)",
    );
  });
});
