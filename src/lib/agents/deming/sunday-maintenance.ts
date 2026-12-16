import { sql } from "@/lib/data-store/connection";
import { SITE_URL } from "@/lib/constants";
import { escapeHtml, getTransactionalFromAddress, sendResendEmail, type EmailDeliveryStatus } from "@/lib/email/resend";
import { loadLabelQueue, type ContestedName } from "@/lib/agents/knox/label-queue";
import { answerKeySchemaReady, banksToCheck, listAnswerKeyInstitutions } from "@/lib/data-store/answer-key";
import { readDataRoomCounts, type DataRoomCounts } from "@/lib/data-store/data-room";
import { getFailureAlerts, type FailureAlert } from "@/lib/agents/failure-alerts";
import { goalBriefLines, readGoalScorecard, type GoalScorecard } from "@/lib/agents/goal-scorecard";
import { briefRecipients } from "@/lib/agents/daily-brief";
import { hitRateLine, readChangeOutcomeReview, type ChangeOutcomeReview, type FlaggedChange } from "@/lib/agents/deming/change-outcomes";
import { inSavepoint } from "@/lib/agents/savepoint";
import { monthlyReviewSundayLine, readLatestMonthlyReview, type MonthlyReview } from "@/lib/agents/deming/monthly-review";

type SqlTag = typeof sql;

/**
 * James's Sunday maintenance email (#1104): the week's tasks only he can do, each with a time
 * estimate and a link, capped at about an hour; the rest rolls to next week and the email says so.
 * Built by a deterministic step on the run ledger (`deming-sunday-maintenance`, last in the daily
 * scoreboard run, Sundays UTC only). No model call. Every count comes from a query.
 *
 * It is delivered only while `SUNDAY_EMAIL_LIVE=true`; otherwise each Sunday's run records the
 * email it would have sent, so James can read it on the ledger before switching it on.
 */

export const SUNDAY_EMAIL_MINUTES = 60;
export const MINUTES_PER_LABEL = 1;
export const MINUTES_PER_ANSWER_KEY_BANK = 10;
export const MINUTES_PER_DECISION = 5;
export const MINUTES_PER_CHANGE_OUTCOME = 5;
const STUCK_IN_EMAIL = 5;

export interface SundayTask {
  kind: "label" | "decision" | "change_outcome" | "answer_key";
  title: string;
  minutes: number;
  href: string;
}

export interface SundayEmailInputs {
  labels: ContestedName[] | null;
  answerKeyToCheck: number | null;
  dataRoom: DataRoomCounts | null;
  goal: GoalScorecard | null;
  stuck: FailureAlert[] | null;
  /** Last week's 7-day change checks (#1106). Optional so older callers keep working. */
  outcomes?: ChangeOutcomeReview | null;
  /** The newest monthly agent review (#1107); shown only the week after it ran. */
  monthlyReview?: MonthlyReview | null;
  now: Date;
}

export interface SundayEmail {
  subject: string;
  lines: string[];
  /** Minutes the tasks in this email take, at most `SUNDAY_EMAIL_MINUTES`. */
  minutes: number;
  /** Tasks that did not fit and roll to next week. */
  rolledOver: number;
}

const count = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, one: string, many = `${one}s`) => `${count(value)} ${value === 1 ? one : many}`;
const UNREAD = "could not be read this week";
const REPO = "https://github.com/Gilmore3088/FeeInsight.com";

const shown = (value: number | null) => (value == null ? "unknown" : String(Number(value.toPrecision(4))));

/** Pure: one line for a change that did not move its number. */
export function flaggedChangeTitle(change: FlaggedChange): string {
  const what = change.note ? ` (${change.note})` : "";
  const how = change.verdict === "wrong_way" ? "moved the wrong way on" : "did not move";
  return `Explain or revert #${change.pr}${what}: it ${how} ${change.metric}, ${shown(change.before)} before and ${shown(change.after)} a week later`;
}

/** The week's tasks in the issue's order: labels, decisions, samples. Pure. */
export function sundayTasks(input: SundayEmailInputs): { tasks: SundayTask[]; unreadable: string[] } {
  const tasks: SundayTask[] = [];
  const unreadable: string[] = [];
  if (input.labels == null) unreadable.push(`Fee names to label: ${UNREAD}.`);
  for (const group of input.labels ?? []) {
    tasks.push({
      kind: "label",
      title: `"${group.example}" (${plural(group.banks, "bank")})`,
      minutes: MINUTES_PER_LABEL,
      href: `${SITE_URL}/admin/knox/labels`,
    });
  }
  if (input.dataRoom == null) unreadable.push(`Data decisions: ${UNREAD}.`);
  else {
    if (input.dataRoom.closedInstitutionFees > 0) {
      tasks.push({
        kind: "decision",
        // The takedown was decided on Oct 13 (#1230) and runs in Hamilton's publish step. Fees
        // still counted here mean that step has not run since the bank closed (the old pipeline
        // is paused), so the choice left is whether to run it now.
        title: `Take down ${plural(input.dataRoom.closedInstitutionFees, "live fee")} at ${plural(input.dataRoom.closedInstitutions, "closed institution")}? Hamilton's publish step does it and has not run since they closed (#1200)`,
        minutes: MINUTES_PER_DECISION,
        href: "https://github.com/Gilmore3088/FeeInsight.com/issues/1200",
      });
    }
    // The city-name repair (#1213) was decided on Oct 15 and runs daily (`atlas-city-repair`).
  }
  // Changes that did not move the number they named a week after merge (#1106 step 3).
  if (input.outcomes === null) unreadable.push(`Changes to explain or revert: ${UNREAD}.`);
  for (const change of input.outcomes?.flagged ?? []) {
    tasks.push({
      kind: "change_outcome",
      title: flaggedChangeTitle(change),
      minutes: MINUTES_PER_CHANGE_OUTCOME,
      href: `${REPO}/pull/${change.pr}`,
    });
  }
  if (input.answerKeyToCheck == null) unreadable.push(`Answer-key banks: ${UNREAD}.`);
  for (let index = 0; index < (input.answerKeyToCheck ?? 0); index += 1) {
    tasks.push({
      kind: "answer_key",
      title: "Check an answer-key bank's fees against its schedule",
      minutes: MINUTES_PER_ANSWER_KEY_BANK,
      href: `${SITE_URL}/admin/answer-key`,
    });
  }
  return { tasks, unreadable };
}

/** The email: tasks that fit the hour, the week in numbers, anything stuck. Pure. */
export function buildSundayEmail(input: SundayEmailInputs): SundayEmail {
  const { tasks, unreadable } = sundayTasks(input);
  const fitting: SundayTask[] = [];
  let minutes = 0;
  for (const task of tasks) {
    if (minutes + task.minutes > SUNDAY_EMAIL_MINUTES) break;
    fitting.push(task);
    minutes += task.minutes;
  }
  const rolledOver = tasks.length - fitting.length;
  const day = input.now.toISOString().slice(0, 10);

  const lines: string[] = [];
  lines.push(fitting.length === 0
    ? "Nothing needs you this week."
    : `This week: ${plural(fitting.length, "task")}, about ${minutes} minutes.${rolledOver > 0 ? ` ${plural(rolledOver, "more task")} roll to next week.` : ""}`);

  const labels = fitting.filter((task) => task.kind === "label");
  if (labels.length > 0) {
    lines.push(`Fee names to label (${plural(labels.length, "name")}, about ${labels.length * MINUTES_PER_LABEL} minutes): ${labels.map((task) => task.title).join("; ")}.\n${SITE_URL}/admin/knox/labels`);
  }
  for (const task of fitting.filter((item) => item.kind === "decision")) {
    lines.push(`${task.title}, about ${task.minutes} minutes.\n${task.href}`);
  }
  const changes = fitting.filter((task) => task.kind === "change_outcome");
  if (changes.length > 0) {
    lines.push(`Changes that did not move their number last week (${plural(changes.length, "change")}, about ${changes.length * MINUTES_PER_CHANGE_OUTCOME} minutes):\n${changes.map((task) => `- ${task.title}. ${task.href}`).join("\n")}`);
  }
  const banks = fitting.filter((task) => task.kind === "answer_key");
  if (banks.length > 0) {
    lines.push(`Answer-key banks to check: ${plural(banks.length, "bank")}, about ${banks.length * MINUTES_PER_ANSWER_KEY_BANK} minutes.\n${SITE_URL}/admin/answer-key`);
  }
  lines.push(...unreadable);

  if (input.goal) {
    const goalLines = goalBriefLines(input.goal).filter((line) =>
      /^(Coverage|Accuracy|Wrong after publish|Provider spend)/.test(line),
    );
    lines.push(`The week in numbers:\n${goalLines.map((line) => `- ${line}`).join("\n")}\n- Held lines leaving the pile: not measured yet.${hitRateItem(input.outcomes)}\n${SITE_URL}/admin/scoreboard`);
  } else {
    lines.push(`The week in numbers: ${UNREAD}.${hitRateItem(input.outcomes)}`);
  }

  const review = monthlyReviewSundayLine(input.monthlyReview, input.now);
  if (review) lines.push(review);

  if (input.stuck == null) lines.push(`Anything stuck: ${UNREAD}.`);
  else if (input.stuck.length === 0) lines.push("Anything stuck: no failure alert is open.");
  else {
    const shown = input.stuck.slice(0, STUCK_IN_EMAIL);
    lines.push(`Anything stuck (${plural(input.stuck.length, "open alert")}):\n${shown.map((alert) => `- ${alert.title}: ${alert.message}`).join("\n")}${input.stuck.length > shown.length ? `\n- and ${count(input.stuck.length - shown.length)} more` : ""}\n${SITE_URL}/admin`);
  }

  return {
    subject: `Fee Insight: your Sunday hour, ${day}${fitting.length === 0 ? " (nothing waiting)" : ` (${minutes} minutes)`}`,
    lines,
    minutes,
    rolledOver,
  };
}

/** The "week in numbers" item for the change hit rate (#1106 step 4); empty when not asked for. */
function hitRateItem(outcomes: ChangeOutcomeReview | null | undefined): string {
  if (outcomes === undefined) return "";
  if (outcomes === null) return `\n- Changes that moved their number: ${UNREAD}.`;
  if (!outcomes.ready || outcomes.hitRate == null) return "\n- Changes that moved their number: not recorded yet.";
  return `\n- Changes that moved their number: ${hitRateLine(outcomes.hitRate)}.`;
}

export function isSundayUtc(now: Date): boolean {
  return now.getUTCDay() === 0;
}

export function sundayEmailLive(env: Record<string, string | undefined> = process.env): boolean {
  return env.SUNDAY_EMAIL_LIVE === "true";
}

export interface SundayMaintenanceResult {
  ran: boolean;
  reason: string | null;
  email: SundayEmail | null;
  deliveryStatus: EmailDeliveryStatus | "skipped";
  deliveryReason: string | null;
  /** Reads that failed: the email shows them as unread, and the step records each as a failure. */
  unread?: SundayReadFailure[];
}
export interface SundayReadFailure { what: string; error: string }

/**
 * One read in its own savepoint. The step runs inside the run-ledger transaction, where a failed
 * statement aborts every later one: on Nov 1 the seven reads ran in parallel, only two in a
 * savepoint, and one failure turned the rest into "current transaction is aborted" and failed the
 * step, which cancelled the scoreboard's live-source draw after it. A failed read is rolled back
 * alone and shown as unread; the email still goes out with the others.
 */
async function read<T>(db: SqlTag, what: string, load: (scope: SqlTag) => Promise<T>, unread: SundayReadFailure[]): Promise<T | null> {
  try {
    return await inSavepoint(db, load);
  } catch (error) {
    console.error(`Sunday maintenance email: ${what} could not be read`, error);
    unread.push({ what, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
    return null;
  }
}

/**
 * The email's reads, one after another. Savepoints on one transaction are a stack, so they cannot
 * run in parallel: a rollback to one would release the others.
 */
export async function readSundayInputs(db: SqlTag, now: Date): Promise<{ inputs: Omit<SundayEmailInputs, "now">; unread: SundayReadFailure[] }> {
  const unread: SundayReadFailure[] = [];
  const labels = await read(db, "fee-name labels", (scope) => loadLabelQueue(scope), unread);
  const answerKeyToCheck = await read(db, "answer key", async (scope) => ((await answerKeySchemaReady(scope)) ? banksToCheck(await listAnswerKeyInstitutions(scope)).length : 0), unread);
  const dataRoom = await read(db, "data room", (scope) => readDataRoomCounts(scope), unread);
  const goal = await read(db, "scorecard", (scope) => readGoalScorecard(scope, now), unread);
  const stuck = await read(db, "failure alerts", (scope) => getFailureAlerts(scope), unread);
  const outcomes = await read(db, "change outcomes", (scope) => readChangeOutcomeReview(scope, now), unread);
  const monthlyReview = await read(db, "monthly agent review", (scope) => readLatestMonthlyReview(scope), unread);
  return { inputs: { labels, answerKeyToCheck, dataRoom, goal, stuck, outcomes, monthlyReview }, unread };
}

export async function runSundayMaintenance({
  db = sql,
  now = new Date(),
  dryRun = false,
  force = false,
}: { db?: SqlTag; now?: Date; dryRun?: boolean; force?: boolean } = {}): Promise<SundayMaintenanceResult> {
  if (!force && !isSundayUtc(now)) {
    return { ran: false, reason: "Not Sunday (UTC).", email: null, deliveryStatus: "skipped", deliveryReason: null };
  }
  const { inputs, unread } = await readSundayInputs(db, now);
  const email = buildSundayEmail({ ...inputs, now });

  if (dryRun) return { ran: true, reason: null, email, deliveryStatus: "not_configured", deliveryReason: "dry run", unread };
  if (!sundayEmailLive()) {
    return { ran: true, reason: null, email, deliveryStatus: "not_configured", deliveryReason: "SUNDAY_EMAIL_LIVE is not true; written to the ledger only.", unread };
  }
  const from = getTransactionalFromAddress();
  if (!from) {
    return { ran: true, reason: null, email, deliveryStatus: "not_configured", deliveryReason: "TRANSACTIONAL_EMAIL_FROM is not configured.", unread };
  }
  const { to, cc } = briefRecipients();
  const text = email.lines.join("\n\n");
  const html = email.lines.map((line) => `<p style="margin:0 0 12px">${escapeHtml(line).replace(/\n/g, "<br>")}</p>`).join("");
  const result = await sendResendEmail(
    { from, to, cc, subject: email.subject, text, html, idempotencyKey: `sunday-maintenance-${now.toISOString().slice(0, 10)}` },
    "the Sunday maintenance email",
  );
  return {
    ran: true,
    reason: null,
    email,
    deliveryStatus: result.status,
    deliveryReason: result.status === "sent" ? null : result.status === "failed" ? result.error : result.reason,
    unread,
  };
}

/**
 * The step's failures, each shown in the run ledger as a `step.warning`: a read that failed and a
 * send that failed. The step itself completes so the scoreboard steps after it still run (on Nov 1
 * a failed step cancelled the live-source draw), but a failure is never only a server log line.
 */
export function sundayMaintenanceFailures(result: Pick<SundayMaintenanceResult, "unread" | "deliveryStatus" | "deliveryReason">): SundayReadFailure[] {
  const failures = [...(result.unread ?? [])];
  if (result.deliveryStatus === "failed") failures.push({ what: "email send", error: result.deliveryReason ?? "send failed" });
  return failures;
}

export function summarizeSundayMaintenance(result: SundayMaintenanceResult): string {
  if (!result.ran) return `Skipped the Sunday maintenance email: ${result.reason ?? "not due"}`;
  const minutes = result.email?.minutes ?? 0;
  const unread = result.unread ?? [];
  const failed = unread.length ? ` FAILED reads (shown as unread): ${unread.map((f) => f.what).join(", ")}.` : "";
  if (result.deliveryStatus === "failed") return `FAILED to email the Sunday hour (${minutes} minutes of tasks): ${result.deliveryReason ?? "send failed"}.${failed}`;
  return (result.deliveryStatus === "sent"
    ? `Deming emailed James the Sunday hour: ${minutes} minutes of tasks.`
    : `Deming wrote the Sunday hour (${minutes} minutes of tasks) but did not email it: ${result.deliveryReason ?? result.deliveryStatus}.`) + failed;
}
