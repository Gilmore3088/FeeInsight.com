/**
 * The rules that decide a marketing-email A/B test (step `growth-email-tests`, `email-tests.ts`).
 * Pure: no imports, no I/O, so every threshold is tested on its own.
 *
 * MailerLite's own automation A/B split step is not on this account's plan (its automation
 * builder says so, 2026-12-13), so a test splits on a subscriber field instead: the lead sync
 * gives each subscriber a fixed bucket, A or B (`abBucket`), and the sequence's condition step
 * sends bucket A down the control email and bucket B down the challenger. Each arm is its own
 * MailerLite email with its own counts.
 *
 * Plan doc (James, 2026-12-13): https://claude.ai/artifact/BuBMf9FRjJX83KQFdcYHrP
 */

export const EMAIL_TEST_RULES = {
  /** Sends in each arm before any call. Below it, one or two clicks swing the result. */
  minSendsPerArm: 100,
  /** A winner must be this likely to be better ... */
  winProbability: 0.95,
  /** ... and at least this much higher in click rate (absolute: 0.01 is one percentage point). */
  minLift: 0.01,
  /** A challenger whose unsubscribes and spam reports run this much higher than the control ... */
  guardrailLift: 0.005,
  /** ... with this probability is stopped, winner or not. */
  guardrailProbability: 0.9,
  /** With no winner by this many sends in each arm, or this many days, the control stays. */
  maxSendsPerArm: 1_000,
  maxDays: 60,
} as const;

/** What a test changes, one at a time, in the order a sequence works through them. */
export const TEST_VARIABLES = ["subject", "opening", "cta", "length", "delay"] as const;
export type TestVariable = (typeof TEST_VARIABLES)[number];

export type Arm = "A" | "B";

/** One arm's counts as MailerLite reports them for its email. */
export interface ArmCounts {
  sent: number;
  /** Unique clicks. Click rate decides a test; opens never do (Apple Mail opens emails itself). */
  clicks: number;
  opens: number;
  /** Unsubscribes plus spam reports. */
  unsubscribes: number;
}

export type TestState = "collecting" | "winner" | "no_difference" | "stopped";

export interface TestVerdict {
  state: TestState;
  /** The arm to keep: the winner, or the control (A) when no clear difference or stopped. */
  keep: Arm | null;
  clickRateA: number | null;
  clickRateB: number | null;
  /** Probability the challenger (B) has the higher click rate; null below the minimum sample. */
  probabilityBBetter: number | null;
  reason: string;
}

/**
 * A subscriber's fixed bucket: FNV-1a of the trimmed, lower-cased address, even A, odd B. The
 * same address always lands in the same bucket, so a re-sync never moves anyone between arms.
 */
export function abBucket(email: string): Arm {
  let hash = 0x811c9dc5;
  for (const char of email.trim().toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 2 === 0 ? "A" : "B";
}

const rate = (count: number, sent: number) => (sent > 0 ? Math.min(count, sent) / sent : 0);

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error under 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * P(rate B > rate A) with a uniform prior on each rate: each arm's posterior is
 * Beta(1 + hits, 1 + misses), and their difference is taken as normal. The approximation is
 * close at the minimum sample of 100 a side and better above it.
 */
export function probabilityBHigher(hitsA: number, sentA: number, hitsB: number, sentB: number): number {
  const posterior = (hits: number, sent: number) => {
    const a = 1 + Math.min(hits, sent);
    const b = 1 + sent - Math.min(hits, sent);
    return { mean: a / (a + b), variance: (a * b) / ((a + b) ** 2 * (a + b + 1)) };
  };
  const pa = posterior(hitsA, sentA);
  const pb = posterior(hitsB, sentB);
  const sd = Math.sqrt(pa.variance + pb.variance);
  return sd > 0 ? normalCdf((pb.mean - pa.mean) / sd) : 0.5;
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
/** A probability as words: never "100%", which no sample proves. */
const likely = (p: number) => (p >= 0.995 ? "over 99%" : `${Math.round(p * 100)}%`);

/**
 * Judges one test: A is the control, B the challenger. In order: below the minimum sample it
 * is still collecting; a challenger that drives readers away is stopped; a clear winner wins;
 * past the longest test it ends with no clear difference and the control stays.
 */
export function judgeEmailTest(a: ArmCounts, b: ArmCounts, daysRunning: number, rules = EMAIL_TEST_RULES): TestVerdict {
  const clickRateA = rate(a.clicks, a.sent);
  const clickRateB = rate(b.clicks, b.sent);
  const smaller = Math.min(a.sent, b.sent);
  const timedOut = daysRunning >= rules.maxDays;
  if (smaller < rules.minSendsPerArm) {
    return {
      state: timedOut ? "no_difference" : "collecting",
      keep: timedOut ? "A" : null,
      clickRateA: a.sent ? clickRateA : null,
      clickRateB: b.sent ? clickRateB : null,
      probabilityBBetter: null,
      reason: timedOut
        ? `Ran ${daysRunning} days and reached only ${smaller} sends in its smaller arm (minimum ${rules.minSendsPerArm}); the control stays.`
        : `${smaller} of ${rules.minSendsPerArm} sends in the smaller arm; no call yet.`,
    };
  }

  const unsubA = rate(a.unsubscribes, a.sent);
  const unsubB = rate(b.unsubscribes, b.sent);
  const pUnsubHigher = probabilityBHigher(a.unsubscribes, a.sent, b.unsubscribes, b.sent);
  if (unsubB - unsubA >= rules.guardrailLift && pUnsubHigher >= rules.guardrailProbability) {
    return {
      state: "stopped",
      keep: "A",
      clickRateA,
      clickRateB,
      probabilityBBetter: probabilityBHigher(a.clicks, a.sent, b.clicks, b.sent),
      reason: `The challenger's unsubscribes and spam reports ran ${pct(unsubB)} against ${pct(unsubA)} (${likely(pUnsubHigher)} likely higher); stopped, the control stays.`,
    };
  }

  const pB = probabilityBHigher(a.clicks, a.sent, b.clicks, b.sent);
  const lift = clickRateB - clickRateA;
  if (pB >= rules.winProbability && lift >= rules.minLift) {
    return { state: "winner", keep: "B", clickRateA, clickRateB, probabilityBBetter: pB, reason: `The challenger clicked at ${pct(clickRateB)} against ${pct(clickRateA)} (${likely(pB)} likely better).` };
  }
  if (1 - pB >= rules.winProbability && -lift >= rules.minLift) {
    return { state: "winner", keep: "A", clickRateA, clickRateB, probabilityBBetter: pB, reason: `The control clicked at ${pct(clickRateA)} against ${pct(clickRateB)} (${likely(1 - pB)} likely better); the challenger lost.` };
  }
  if (smaller >= rules.maxSendsPerArm || timedOut) {
    return {
      state: "no_difference",
      keep: "A",
      clickRateA,
      clickRateB,
      probabilityBBetter: pB,
      reason: `No clear difference after ${smaller} sends a side and ${daysRunning} days (${pct(clickRateA)} against ${pct(clickRateB)}); the control stays.`,
    };
  }
  return { state: "collecting", keep: null, clickRateA, clickRateB, probabilityBBetter: pB, reason: `${pct(clickRateA)} against ${pct(clickRateB)}, ${likely(pB)} likely the challenger is better; not clear yet.` };
}

/** A decided test, as the lessons store keeps it. */
export interface DecidedTest {
  sequence: string;
  variable: TestVariable;
  hypothesis: string;
  /** True when the challenger won. */
  challengerWon: boolean;
}

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The next variable a sequence tests: the one tested least often so far, in `TEST_VARIABLES`
 * order on a tie, and the hypotheses already lost there, so a losing idea isn't tried again.
 */
export function nextTestFor(sequence: string, decided: DecidedTest[]): { variable: TestVariable; lostHypotheses: string[] } {
  const own = decided.filter((test) => test.sequence === sequence);
  const times = (variable: TestVariable) => own.filter((test) => test.variable === variable).length;
  const variable = [...TEST_VARIABLES].sort((x, y) => times(x) - times(y) || TEST_VARIABLES.indexOf(x) - TEST_VARIABLES.indexOf(y))[0];
  const lostHypotheses = own.filter((test) => !test.challengerWon).map((test) => test.hypothesis);
  return { variable, lostHypotheses };
}

/** True when a hypothesis was already tried and lost in this sequence (wording and case aside). */
export function alreadyLost(hypothesis: string, lostHypotheses: string[]): boolean {
  const key = normalize(hypothesis);
  return lostHypotheses.some((lost) => normalize(lost) === key);
}

/** A variant as the check before sending reads it. */
export interface EmailVariant {
  subject: string;
  preheader: string;
  /** All words a reader sees: subject, preheader and body text. */
  text: string;
  /** Buttons in the email (links styled as the call to action). */
  buttons: number;
}

export const MAX_SUBJECT_CHARS = 60;

/**
 * Problems that keep a variant out of a test, before any send. `banned` is the monthly email's
 * list (`BANNED_PHRASES` in `../marketing/email.ts`); `unbacked` is every number in the text
 * that no source fact backs (`unbackedNumbers`), worked out by the caller.
 */
export function variantProblems(variant: EmailVariant, banned: readonly RegExp[], unbacked: string[] = []): string[] {
  const problems: string[] = [];
  const subject = variant.subject.trim();
  if (!subject) problems.push("has no subject");
  else if (subject.length > MAX_SUBJECT_CHARS) problems.push(`subject is ${subject.length} characters (most ${MAX_SUBJECT_CHARS})`);
  if (!variant.preheader.trim()) problems.push("has no preview text");
  if (variant.buttons !== 1) problems.push(`has ${variant.buttons} buttons (exactly 1)`);
  for (const pattern of banned) if (pattern.test(variant.text)) problems.push(`uses a banned phrase (${pattern.source})`);
  if (unbacked.length) problems.push(`has numbers no source backs: ${unbacked.join(", ")}`);
  return problems;
}

/** The MailerLite field that holds a subscriber's bucket; a sequence's split is a condition on it. */
export const AB_BUCKET_FIELD = "ab_bucket";

/** Whether the lead sync writes each subscriber's bucket to MailerLite (`MAILERLITE_AB_TESTS=true`, off by default). */
export function abTestsEnabled(): boolean {
  return (process.env.MAILERLITE_AB_TESTS || "").trim().toLowerCase() === "true";
}

/** The bucket field for the lead sync, or nothing while tests are off. */
export function abBucketField(email: string): Record<string, string> {
  return abTestsEnabled() ? { [AB_BUCKET_FIELD]: abBucket(email) } : {};
}
