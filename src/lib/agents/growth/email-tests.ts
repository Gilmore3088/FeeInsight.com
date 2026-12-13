import type { sql } from "@/lib/data-store/connection";
import { contentSchemaReady, insertContentDraft } from "@/lib/data-store/content-drafts";
import { feedbackSchemaReady, recordFeedback } from "@/lib/agents/learning/feedback";
import { BANNED_PHRASES } from "@/lib/agents/marketing/email";
import {
  EMAIL_TEST_RULES,
  TEST_VARIABLES,
  judgeEmailTest,
  nextTestFor,
  variantProblems,
  type ArmCounts,
  type DecidedTest,
  type EmailVariant,
  type TestVariable,
  type TestVerdict,
} from "./email-test-rules";

type SqlTag = typeof sql;

/**
 * NIELSEN's email tests (`growth-os/agents/nielsen.md`), step `growth-email-tests`. Free: no
 * model call, nothing sent, no email or automation changed. Each week it:
 *
 * 1. reads every live test's two emails from MailerLite (sends, unique clicks, opens,
 *    unsubscribes and spam reports per arm);
 * 2. judges it with `judgeEmailTest` (`email-test-rules.ts`: click rate decides, 100 sends a
 *    side before any call, 95% and one point to win, a stop for unsubscribes, 1,000 sends or 60
 *    days at most);
 * 3. saves a decided test as a lesson (`pipeline_feedback`, kind `email_test_result`) and files a
 *    note in the growth queue saying what won and the change to make, for James to approve;
 * 4. reads every decided test back to name each sequence's next test (`nextTestFor`), so the
 *    next challenger starts from what was learned and no losing idea is tried twice.
 *
 * A test is live only when both of its emails exist and it has a start date. Applying a winner,
 * adding a split to a sequence and switching a sequence on all wait for James.
 */

export const EMAIL_TESTS_WORKFLOW = "email-tests";
const FEEDBACK_KIND = "email_test_result" as const;
const DAY_MS = 86_400_000;

/** The MailerLite sequences (automations) a test can run in. */
export const EMAIL_SEQUENCES = {
  welcome: "200322877235397866",
  report: "200322882262271480",
  explorer: "200322886478595486",
  pro: "201539890376082752",
} as const;
export type EmailSequence = keyof typeof EMAIL_SEQUENCES;

export interface EmailTest {
  /** Stable and unique: `<sequence>-<email number>-<variable>-<n>`. */
  key: string;
  sequence: EmailSequence;
  /** Which email in the sequence, from 1. */
  emailNumber: number;
  variable: TestVariable;
  /** What the challenger changes and why it should click better, in one sentence. */
  hypothesis: string;
  /** The MailerLite email ids of the control (bucket A) and the challenger (bucket B). */
  controlEmailId: string | null;
  challengerEmailId: string | null;
  /** The day the split went live (YYYY-MM-DD), set by the PR that records James's switch-on. */
  startedOn: string | null;
}

/**
 * The tests, newest last. A test is added here with null ids while it is planned; the PR that
 * records James's yes to its split fills the ids and the start date. Nothing is live yet: every
 * sequence is switched off (2026-12-13).
 */
export const EMAIL_TESTS: readonly EmailTest[] = [
  {
    key: "welcome-1-subject-1",
    sequence: "welcome",
    emailNumber: 1,
    variable: "subject",
    hypothesis: "A subject that states the email's one finding gets more clicks than a subject that describes the email.",
    controlEmailId: null,
    challengerEmailId: null,
    startedOn: null,
  },
];

export function isLive(test: EmailTest): boolean {
  return Boolean(test.controlEmailId && test.challengerEmailId && test.startedOn);
}

/** The check before sending, with the monthly email's banned phrases. */
export function preSendProblems(variant: EmailVariant, unbacked: string[] = []): string[] {
  return variantProblems(variant, BANNED_PHRASES, unbacked);
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export type ArmReader = (test: EmailTest) => Promise<{ A: ArmCounts; B: ArmCounts }>;

interface RawEmailStats {
  sent?: number;
  opens_count?: number;
  unique_opens_count?: number | null;
  clicks_count?: number;
  unique_clicks_count?: number | null;
  unsubscribes_count?: number;
  spam_count?: number;
}
interface RawStep {
  email_id?: string | number | null;
  email?: { id?: string | number; stats?: RawEmailStats } | null;
}

/** One arm's counts from MailerLite's email stats: unique counts when given, capped at sends. */
export function armFromStats(stats: RawEmailStats | undefined): ArmCounts {
  const sent = Number(stats?.sent ?? 0) || 0;
  const unique = (value: number | null | undefined, total: number | undefined) => Math.min(Number(value ?? total ?? 0) || 0, sent);
  return {
    sent,
    clicks: unique(stats?.unique_clicks_count, stats?.clicks_count),
    opens: unique(stats?.unique_opens_count, stats?.opens_count),
    unsubscribes: (Number(stats?.unsubscribes_count ?? 0) || 0) + (Number(stats?.spam_count ?? 0) || 0),
  };
}

/** Finds both arms' emails in the automation's steps (`GET /api/automations/{id}`). */
export function armsFromAutomation(test: EmailTest, steps: RawStep[]): { A: ArmCounts; B: ArmCounts } {
  const find = (emailId: string | null) => {
    const step = steps.find((candidate) => String(candidate.email_id ?? candidate.email?.id ?? "") === String(emailId));
    if (!step) throw new Error(`Email ${emailId} of test ${test.key} is not in its sequence.`);
    return armFromStats(step.email?.stats);
  };
  return { A: find(test.controlEmailId), B: find(test.challengerEmailId) };
}

/** Reads a live test's arms from MailerLite with `MAILERLITE_API_KEY`. Reads only. */
export function mailerLiteArmReader(fetcher: Fetcher = fetch): ArmReader {
  return async (test) => {
    const key = (process.env.MAILERLITE_API_KEY || "").trim();
    if (!key) throw new Error("MAILERLITE_API_KEY is not set.");
    const response = await fetcher(`https://connect.mailerlite.com/api/automations/${EMAIL_SEQUENCES[test.sequence]}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`MailerLite GET automations/${EMAIL_SEQUENCES[test.sequence]} answered ${response.status}.`);
    const body = (await response.json()) as { data?: { steps?: RawStep[] } };
    return armsFromAutomation(test, body.data?.steps ?? []);
  };
}

export interface TestOutcome {
  key: string;
  sequence: EmailSequence;
  variable: TestVariable;
  live: boolean;
  verdict: TestVerdict | null;
  arms: { A: ArmCounts; B: ArmCounts } | null;
  error: string | null;
  draftId: number | null;
}

export interface EmailTestsResult {
  dryRun: boolean;
  tests: TestOutcome[];
  /** Tests decided this run and saved as lessons. */
  decided: string[];
  /** Each sequence's next test, from every decided test so far. */
  next: Array<{ sequence: EmailSequence; variable: TestVariable; lostHypotheses: string[] }>;
  rules: typeof EMAIL_TEST_RULES;
  reason: string | null;
}

interface DecidedRow extends DecidedTest {
  dedupeKey: string;
}

/** Decided tests read back from the lessons store (this file is the kind's reader). */
export async function decidedEmailTests(db: SqlTag): Promise<DecidedRow[]> {
  if (!(await feedbackSchemaReady(db))) return [];
  const rows = await db`
    SELECT dedupe_key, evidence FROM pipeline_feedback
     WHERE kind = ${FEEDBACK_KIND} AND reported_by = 'growth' AND signal IN ('right', 'wrong')
     ORDER BY created_at, id
  `;
  return rows.flatMap((row) => {
    const evidence = (typeof row.evidence === "string" ? JSON.parse(row.evidence) : row.evidence ?? {}) as Record<string, unknown>;
    const variable = String(evidence.variable ?? "") as TestVariable;
    if (!TEST_VARIABLES.includes(variable)) return [];
    return [{ dedupeKey: String(row.dedupe_key), sequence: String(evidence.sequence ?? ""), variable, hypothesis: String(evidence.hypothesis ?? ""), challengerWon: evidence.keep === "B" }];
  });
}

export function emailTestKey(test: EmailTest): string {
  return `growth.email_test:${test.key}`;
}

const pct = (value: number | null) => (value === null ? "no sends" : `${(value * 100).toFixed(1)}%`);

/** The queue note James reads for a decided test. */
export function decisionText(test: EmailTest, verdict: TestVerdict, arms: { A: ArmCounts; B: ArmCounts }): string {
  const change = verdict.keep === "B"
    ? `Make the challenger the ${test.sequence} sequence's email ${test.emailNumber} for everyone, then remove the split.`
    : `Keep the current ${test.sequence} email ${test.emailNumber} and remove the split.`;
  return [
    `NIELSEN email test ${test.key}. Internal: nothing here changes an email or sends anything.`,
    "",
    `Tested: ${test.variable}. Idea: ${test.hypothesis}`,
    `Result: ${verdict.reason}`,
    "",
    `- Control (A): ${arms.A.sent} sent, ${arms.A.clicks} clicked (${pct(verdict.clickRateA)}), ${arms.A.unsubscribes} unsubscribed or reported spam`,
    `- Challenger (B): ${arms.B.sent} sent, ${arms.B.clicks} clicked (${pct(verdict.clickRateB)}), ${arms.B.unsubscribes} unsubscribed or reported spam`,
    "",
    `Change to approve: ${change}`,
    "Counts come from MailerLite's own per-email stats. Opens are shown in the step result but never decide a test.",
  ].join("\n");
}

export async function runEmailTests(input: {
  db: SqlTag;
  runId: number | null;
  dryRun: boolean;
  now?: Date;
  tests?: readonly EmailTest[];
  readArms?: ArmReader;
}): Promise<EmailTestsResult> {
  const now = input.now ?? new Date();
  const tests = input.tests ?? EMAIL_TESTS;
  const readArms = input.readArms ?? mailerLiteArmReader();
  const result: EmailTestsResult = { dryRun: input.dryRun, tests: [], decided: [], next: [], rules: EMAIL_TEST_RULES, reason: null };
  const decidedBefore: DecidedTest[] = await decidedEmailTests(input.db);
  const decidedKeys = new Set((decidedBefore as DecidedRow[]).map((row) => row.dedupeKey));
  const feedbackReady = await feedbackSchemaReady(input.db);
  const queueReady = await contentSchemaReady(input.db);

  for (const test of tests) {
    const outcome: TestOutcome = { key: test.key, sequence: test.sequence, variable: test.variable, live: isLive(test), verdict: null, arms: null, error: null, draftId: null };
    result.tests.push(outcome);
    if (!outcome.live) continue;
    const dedupeKey = emailTestKey(test);
    if (decidedKeys.has(dedupeKey)) continue;
    try {
      outcome.arms = await readArms(test);
    } catch (error) {
      outcome.error = error instanceof Error ? error.message : String(error);
      continue;
    }
    const days = Math.floor((now.getTime() - Date.parse(`${test.startedOn}T00:00:00Z`)) / DAY_MS);
    outcome.verdict = judgeEmailTest(outcome.arms.A, outcome.arms.B, days);
    if (outcome.verdict.state === "collecting" || input.dryRun || !feedbackReady) continue;

    const evidence = {
      test: test.key,
      sequence: test.sequence,
      email_number: test.emailNumber,
      variable: test.variable,
      hypothesis: test.hypothesis,
      state: outcome.verdict.state,
      keep: outcome.verdict.keep,
      reason: outcome.verdict.reason,
      probability_b_better: outcome.verdict.probabilityBBetter,
      arms: outcome.arms,
      days,
    };
    await recordFeedback(input.db, [
      {
        aboutStage: "marketing",
        aboutStrategy: `email_test.${test.sequence}.${test.variable}`,
        signal: outcome.verdict.keep === "B" ? "right" : "wrong",
        kind: FEEDBACK_KIND,
        reportedBy: "growth",
        checkName: "growth.email_tests",
        evidence,
        runId: input.runId,
        dedupeKey,
      },
    ]);
    result.decided.push(test.key);
    decidedBefore.push({ sequence: test.sequence, variable: test.variable, hypothesis: test.hypothesis, challengerWon: outcome.verdict.keep === "B" });
    if (queueReady) {
      outcome.draftId = await insertContentDraft(
        {
          agent: "nielsen",
          kind: "brief",
          workflow: EMAIL_TESTS_WORKFLOW,
          channel: "internal",
          subjectKey: `email-test:${test.key}`,
          title: `Email test ${test.key}: ${outcome.verdict.keep === "B" ? "the challenger won" : outcome.verdict.state === "winner" ? "the control won" : outcome.verdict.state === "stopped" ? "stopped" : "no clear difference"}`,
          caption: decisionText(test, outcome.verdict, outcome.arms),
          facts: { source: "growth-email-tests", ...evidence },
          asOf: now,
          agentRunId: input.runId,
        },
        input.db,
      );
    }
  }

  result.next = (Object.keys(EMAIL_SEQUENCES) as EmailSequence[]).map((sequence) => ({ sequence, ...nextTestFor(sequence, decidedBefore) }));
  if (!result.tests.some((test) => test.live)) result.reason = "No test is live: every sequence is switched off and no split has been added yet.";
  return result;
}

export function summarizeEmailTests(result: EmailTestsResult): string {
  const live = result.tests.filter((test) => test.live);
  if (!live.length) return `Read no email test: none is live yet (${result.tests.length} planned).`;
  const collecting = live.filter((test) => test.verdict?.state === "collecting").length;
  const failed = live.filter((test) => test.error).length;
  const parts = [`Read ${live.length} live email test${live.length === 1 ? "" : "s"}`];
  if (result.decided.length) parts.push(`decided ${result.decided.length} and filed ${result.decided.length === 1 ? "its note" : "their notes"} for James`);
  if (collecting) parts.push(`${collecting} still collecting`);
  if (failed) parts.push(`${failed} could not be read`);
  return `${parts.join("; ")}.${result.dryRun ? " Dry run: nothing saved." : ""}`;
}
