import { describe, expect, it, vi } from "vitest";

import { isMarketingStep, isProviderStep } from "@/lib/agents/types";
import { narrateStepFinished } from "@/lib/agents/narrate";
import { growthAgentForStep } from "@/lib/data-store/growth-board";
import { GROWTH_LOOP_STEPS, loopIsFree } from "./loop";
import {
  EMAIL_TESTS,
  armFromStats,
  armsFromAutomation,
  isLive,
  mailerLiteArmReader,
  preSendProblems,
  runEmailTests,
  summarizeEmailTests,
  type EmailTest,
  type Fetcher,
} from "./email-tests";

type Db = Parameters<typeof runEmailTests>[0]["db"];

const live: EmailTest = {
  key: "welcome-1-subject-1",
  sequence: "welcome",
  emailNumber: 1,
  variable: "subject",
  hypothesis: "A subject that states the finding gets more clicks.",
  controlEmailId: "111",
  challengerEmailId: "222",
  startedOn: "2027-01-04",
};

function fakeDb(options: { decided?: Array<{ dedupe_key: string; evidence: Record<string, unknown> }> } = {}) {
  const feedback: unknown[][] = [];
  const drafts: unknown[][] = [];
  const db = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("to_regclass('public.pipeline_feedback')")) return Promise.resolve([{ ready: true }]);
    if (query.includes("to_regclass('public.content_drafts')")) return Promise.resolve([{ ready: true }]);
    if (query.includes("SELECT dedupe_key, evidence FROM pipeline_feedback")) return Promise.resolve(options.decided ?? []);
    if (query.includes("INSERT INTO pipeline_feedback")) {
      feedback.push(values);
      return Promise.resolve([{ id: 1 }]);
    }
    if (query.includes("INSERT INTO content_drafts")) {
      drafts.push(values);
      return Promise.resolve([{ id: 77 }]);
    }
    return Promise.resolve([]);
  });
  return { db: db as unknown as Db, feedback, drafts };
}

const counts = (sent: number, clicks: number, unsubscribes = 0) => ({ sent, clicks, opens: 0, unsubscribes });

describe("growth-email-tests step", () => {
  it("is a free marketing step in the daily loop, credited to NIELSEN", () => {
    expect(isMarketingStep("growth-email-tests")).toBe(true);
    expect(isProviderStep("growth-email-tests")).toBe(false);
    expect(GROWTH_LOOP_STEPS.map((step) => step.key)).toContain("growth-email-tests");
    expect(loopIsFree()).toBe(true);
    expect(growthAgentForStep("growth-email-tests", {}, {})).toBe("nielsen");
  });

  it("has nothing live yet: every planned test waits for James's switch-on", async () => {
    expect(EMAIL_TESTS.length).toBeGreaterThan(0);
    expect(EMAIL_TESTS.every((test) => !isLive(test))).toBe(true);
    expect(new Set(EMAIL_TESTS.map((test) => test.key)).size).toBe(EMAIL_TESTS.length);
    const readArms = vi.fn();
    const { db, feedback, drafts } = fakeDb();
    const result = await runEmailTests({ db, runId: 1, dryRun: false, readArms });
    expect(readArms).not.toHaveBeenCalled();
    expect(feedback).toHaveLength(0);
    expect(drafts).toHaveLength(0);
    expect(result.reason).toContain("No test is live");
    expect(result.next.find((entry) => entry.sequence === "welcome")?.variable).toBe("subject");
    expect(summarizeEmailTests(result)).toBe("Read no email test: none is live yet (1 planned).");
    expect(narrateStepFinished("growth-email-tests", { ...result })).toBe("Read no email test; none is live yet (1 planned test).");
  });

  it("saves a decided test as a lesson and files one note for James", async () => {
    const { db, feedback, drafts } = fakeDb();
    const readArms = vi.fn(async () => ({ A: counts(200, 10), B: counts(200, 30) }));
    const result = await runEmailTests({ db, runId: 9, dryRun: false, now: new Date("2027-01-20T13:00:00Z"), tests: [live], readArms });

    expect(result.decided).toEqual(["welcome-1-subject-1"]);
    expect(result.tests[0]).toMatchObject({ live: true, verdict: { state: "winner", keep: "B" }, draftId: 77 });
    const rows = JSON.parse(String(feedback[0][0])) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      about_stage: "marketing",
      about_strategy: "email_test.welcome.subject",
      signal: "right",
      kind: "email_test_result",
      reported_by: "growth",
      check_name: "growth.email_tests",
      dedupe_key: "growth.email_test:welcome-1-subject-1",
      agent_run_id: 9,
    });
    expect(rows[0].evidence).toMatchObject({ variable: "subject", keep: "B", days: 16 });
    expect(drafts[0]).toContain("nielsen");
    expect(drafts[0]).toContain("email-tests");
    const caption = String(drafts[0].find((value) => typeof value === "string" && value.startsWith("NIELSEN email test")));
    expect(caption).toContain("Change to approve: Make the challenger the welcome sequence's email 1 for everyone, then remove the split.");
    expect(caption).toContain("- Challenger (B): 200 sent, 30 clicked (15.0%)");
    // The next welcome test moves on from the subject line.
    expect(result.next.find((entry) => entry.sequence === "welcome")?.variable).toBe("opening");
    expect(summarizeEmailTests(result)).toBe("Read 1 live email test; decided 1 and filed its note for James.");
  });

  it("saves nothing on a dry run or while a test is still collecting", async () => {
    const dry = fakeDb();
    await runEmailTests({ db: dry.db, runId: 1, dryRun: true, tests: [live], readArms: async () => ({ A: counts(200, 10), B: counts(200, 30) }) });
    expect(dry.feedback).toHaveLength(0);
    expect(dry.drafts).toHaveLength(0);

    const small = fakeDb();
    const result = await runEmailTests({ db: small.db, runId: 1, dryRun: false, now: new Date("2027-01-10T00:00:00Z"), tests: [live], readArms: async () => ({ A: counts(2, 0), B: counts(1, 1) }) });
    expect(result.tests[0].verdict?.state).toBe("collecting");
    expect(small.feedback).toHaveLength(0);
    expect(summarizeEmailTests(result)).toBe("Read 1 live email test; 1 still collecting.");
  });

  it("never reads a test it already decided, and learns from it", async () => {
    const { db } = fakeDb({
      decided: [{ dedupe_key: "growth.email_test:welcome-1-subject-1", evidence: { sequence: "welcome", variable: "subject", hypothesis: live.hypothesis, keep: "A" } }],
    });
    const readArms = vi.fn();
    const result = await runEmailTests({ db, runId: 1, dryRun: false, tests: [live], readArms });
    expect(readArms).not.toHaveBeenCalled();
    expect(result.next.find((entry) => entry.sequence === "welcome")).toEqual({ sequence: "welcome", variable: "opening", lostHypotheses: [live.hypothesis] });
  });

  it("reports a test it could not read and carries on", async () => {
    const { db, feedback } = fakeDb();
    const result = await runEmailTests({ db, runId: 1, dryRun: false, tests: [live], readArms: async () => { throw new Error("MailerLite answered 500."); } });
    expect(result.tests[0].error).toBe("MailerLite answered 500.");
    expect(feedback).toHaveLength(0);
    expect(summarizeEmailTests(result)).toBe("Read 1 live email test; 1 could not be read.");
  });
});

describe("reading MailerLite", () => {
  it("counts unique clicks capped at sends, and adds spam reports to unsubscribes", () => {
    expect(armFromStats({ sent: 10, clicks_count: 14, unique_clicks_count: null, opens_count: 6, unsubscribes_count: 1, spam_count: 1 })).toEqual({ sent: 10, clicks: 10, opens: 6, unsubscribes: 2 });
    expect(armFromStats({ sent: 10, clicks_count: 14, unique_clicks_count: 3 })).toMatchObject({ clicks: 3 });
    expect(armFromStats(undefined)).toEqual({ sent: 0, clicks: 0, opens: 0, unsubscribes: 0 });
  });

  it("finds both arms in the sequence's steps and refuses a missing one", () => {
    const steps = [
      { email_id: "111", email: { stats: { sent: 5, clicks_count: 1 } } },
      { email_id: "222", email: { stats: { sent: 4, clicks_count: 2 } } },
    ];
    expect(armsFromAutomation(live, steps)).toEqual({ A: { sent: 5, clicks: 1, opens: 0, unsubscribes: 0 }, B: { sent: 4, clicks: 2, opens: 0, unsubscribes: 0 } });
    expect(() => armsFromAutomation(live, steps.slice(0, 1))).toThrow("Email 222 of test welcome-1-subject-1 is not in its sequence.");
  });

  it("only reads, with the API key", async () => {
    vi.stubEnv("MAILERLITE_API_KEY", "key");
    const fetcher = vi.fn<Fetcher>(async () => new Response(JSON.stringify({ data: { steps: [{ email_id: "111", email: { stats: { sent: 1 } } }, { email_id: "222", email: { stats: { sent: 1 } } }] } }), { status: 200 }));
    await mailerLiteArmReader(fetcher)(live);
    expect(fetcher).toHaveBeenCalledWith("https://connect.mailerlite.com/api/automations/200322877235397866", expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer key" }) }));
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty("method");
    vi.unstubAllEnvs();
  });
});

describe("the check before sending", () => {
  it("uses the monthly email's banned phrases", () => {
    expect(preSendProblems({ subject: "Fees", preheader: "One finding", text: "Raise your fees now", buttons: 1 })).toEqual(["uses a banned phrase (raise your fees?)"]);
  });
});
