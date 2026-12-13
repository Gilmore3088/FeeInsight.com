import { afterEach, describe, expect, it, vi } from "vitest";

import { BANNED_PHRASES } from "@/lib/agents/marketing/email";
import {
  EMAIL_TEST_RULES,
  abBucket,
  abBucketField,
  alreadyLost,
  judgeEmailTest,
  nextTestFor,
  normalCdf,
  probabilityBHigher,
  variantProblems,
  type ArmCounts,
} from "./email-test-rules";

const arm = (sent: number, clicks: number, unsubscribes = 0): ArmCounts => ({ sent, clicks, opens: 0, unsubscribes });

describe("email test buckets", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("puts the same address in the same bucket, case and spaces aside, and splits evenly", () => {
    expect(abBucket(" A@B.co ")).toBe(abBucket("a@b.co"));
    const counts = { A: 0, B: 0 };
    for (let i = 0; i < 2000; i++) counts[abBucket(`reader${i}@example.com`)]++;
    expect(Math.abs(counts.A - counts.B)).toBeLessThan(150);
  });

  it("writes no bucket until MAILERLITE_AB_TESTS is on", () => {
    expect(abBucketField("a@b.co")).toEqual({});
    vi.stubEnv("MAILERLITE_AB_TESTS", "true");
    expect(abBucketField("a@b.co")).toEqual({ ab_bucket: abBucket("a@b.co") });
  });
});

describe("judging a test", () => {
  it("has the plan's thresholds", () => {
    expect(EMAIL_TEST_RULES).toMatchObject({ minSendsPerArm: 100, winProbability: 0.95, minLift: 0.01, maxSendsPerArm: 1000, maxDays: 60 });
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(probabilityBHigher(10, 200, 30, 200)).toBeGreaterThan(0.99);
  });

  it("makes no call below 100 sends a side, however big the gap (today's volume)", () => {
    const verdict = judgeEmailTest(arm(40, 1), arm(40, 9), 10);
    expect(verdict).toMatchObject({ state: "collecting", keep: null, probabilityBBetter: null });
    expect(verdict.reason).toBe("40 of 100 sends in the smaller arm; no call yet.");
  });

  it("ends a test that never reaches the sample, keeping the control", () => {
    expect(judgeEmailTest(arm(40, 1), arm(40, 9), 60)).toMatchObject({ state: "no_difference", keep: "A" });
  });

  it("picks a clear winner either way, and never says 100%", () => {
    const b = judgeEmailTest(arm(200, 10), arm(200, 30), 10);
    expect(b).toMatchObject({ state: "winner", keep: "B" });
    expect(b.reason).toBe("The challenger clicked at 15.0% against 5.0% (over 99% likely better).");
    expect(judgeEmailTest(arm(200, 30), arm(200, 10), 10)).toMatchObject({ state: "winner", keep: "A" });
  });

  it("stops a challenger that drives readers to unsubscribe, even when it clicks better", () => {
    const verdict = judgeEmailTest(arm(300, 30, 1), arm(300, 40, 12), 10);
    expect(verdict).toMatchObject({ state: "stopped", keep: "A" });
  });

  it("keeps collecting while it is close, and calls no difference at 1,000 sends a side", () => {
    expect(judgeEmailTest(arm(500, 50), arm(500, 52), 20).state).toBe("collecting");
    expect(judgeEmailTest(arm(1000, 50), arm(1000, 52), 20)).toMatchObject({ state: "no_difference", keep: "A" });
  });
});

describe("learning from decided tests", () => {
  it("tests the least-tried variable next and remembers what lost", () => {
    const decided = [
      { sequence: "welcome", variable: "subject" as const, hypothesis: "Lead with the finding", challengerWon: false },
      { sequence: "report", variable: "opening" as const, hypothesis: "Other sequence", challengerWon: true },
    ];
    expect(nextTestFor("welcome", decided)).toEqual({ variable: "opening", lostHypotheses: ["Lead with the finding"] });
    expect(nextTestFor("pro", decided)).toEqual({ variable: "subject", lostHypotheses: [] });
    expect(alreadyLost("lead with the FINDING.", ["Lead with the finding"])).toBe(true);
    expect(alreadyLost("Lead with a question", ["Lead with the finding"])).toBe(false);
  });
});

describe("the check before sending", () => {
  const good = { subject: "Overdraft fees in Ohio fell this month", preheader: "One finding from the index", text: "Overdraft fees in Ohio fell this month.", buttons: 1 };

  it("passes a clean variant", () => {
    expect(variantProblems(good, BANNED_PHRASES)).toEqual([]);
  });

  it("names every problem", () => {
    const problems = variantProblems(
      { subject: "x".repeat(61), preheader: " ", text: "We guarantee savings with a free trial", buttons: 2 },
      BANNED_PHRASES,
      ["$34"],
    );
    expect(problems).toEqual([
      "subject is 61 characters (most 60)",
      "has no preview text",
      "has 2 buttons (exactly 1)",
      "uses a banned phrase (guarantee)",
      "uses a banned phrase (\\bfree trial\\b)",
      "has numbers no source backs: $34",
    ]);
  });
});
