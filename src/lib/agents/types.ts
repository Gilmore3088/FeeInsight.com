export type AdminAgent = "atlas" | "magellan" | "rosetta" | "darwin" | "knox" | "hamilton" | "gutenberg" | "hoovie" | "growth";

export type AgentRunStatus =
  | "queued"
  | "running"
  | "blocked"
  | "complete"
  | "completed"
  | "failed"
  | "cancel_requested"
  | "cancelled";

export type AgentRunStepStatus =
  | "queued"
  | "running"
  | "blocked"
  | "completed"
  | "failed"
  | "cancel_requested"
  | "cancelled"
  | "skipped";

export type AgentRunKind =
  | "workflow"
  | "workflow_lane"
  | "state_agent"
  | "report"
  | "manual_repair"
  | "dry_run"
  /** A paid Pro AI request recorded after it finishes; never executed by the tick. */
  | "pro_request";

export type AgentRunTriggerSource = "schedule" | "admin" | "api" | "agent";

export interface AgentRunStepDefinition {
  key: string;
  title: string;
  agent: AdminAgent;
  input?: Record<string, unknown>;
}

export interface AgentRunSnapshot {
  id: number;
  agent: AdminAgent;
  runKind: AgentRunKind;
  title: string;
  status: AgentRunStatus;
  startedAt: string;
  completedAt: string | null;
  updatedAt: string;
  triggerSource: AgentRunTriggerSource;
  triggeredBy: string | null;
  correlationId: string;
  backend: string;
  progressCurrent: number;
  progressTotal: number;
  currentStage: string | null;
  error: string | null;
  summary: string | null;
  params: Record<string, unknown>;
}

export interface AgentRunStepSnapshot {
  id: number;
  runId: number;
  stepKey: string;
  agent: AdminAgent;
  title: string;
  input: Record<string, unknown>;
  status: AgentRunStepStatus;
  sequence: number;
  summary: string | null;
  error: string | null;
  queuedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface AgentRunEventSnapshot {
  id: number;
  runId: number;
  stepId: number | null;
  eventType: string;
  status: string;
  message: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

/**
 * Step keys that may call a paid model provider. Only these steps are gated by the
 * provider budget policy and the global (provider) automation stop. Every other step
 * is deterministic and is paused only by the separate pipeline control.
 */
/** Optional pass-3 work in state lanes; a cap must not strand the free steps behind it. */
export const OPTIONAL_PAID_PASS_STEP_KEYS: readonly string[] = [
  "discover-paid",
  "read-paid",
  "extract-paid",
  "verify-paid",
];

export const PROVIDER_STEP_KEYS: readonly string[] = [
  ...OPTIONAL_PAID_PASS_STEP_KEYS,
  "report-render",
  "marketing-write",
  // Magellan's Regulatory Wire research notes; shadow mode until REG_WIRE_SUMMARIES_LIVE=true.
  "registry-wire-research",
  // Hamilton's paid answer eval (#1079): at most five memos a day.
  "hamilton-paid-answer-eval",
  // Hamilton's one-off paid gate replay batch (#1077): batch 2026-10-26, 50 written answers and $25 for the whole batch.
  "hamilton-paid-gate-replay",
  // The answer-key re-key dry run (James, 2026-11-01): two independent reads a bank, $15 for the batch.
  "deming-answer-key-rekey",
  // The one-off Darwin release-review sample (James, 2026-11-01): verdicts only, at most 20 calls.
  "darwin-release-review-sample",
  // Knox's blind second reader (James, 2026-11-07): one capped batch, off until KNOX_SECOND_READER_LIVE.
  "knox-second-reader",
  // The consumer guide draft writes with a model (src/lib/agents/guides/draft.ts, #1580).
  "guide-draft",
];

export function isProviderStep(stepKey: string): boolean {
  return PROVIDER_STEP_KEYS.includes(stepKey);
}

/**
 * Provider steps that can make a paid call now. Darwin's `verify-paid` cannot while neither of its
 * passes can act (`verifyPaidMayCallProvider` in darwin/adjudicate.ts, #1111): it then runs only
 * its free verdict score, so the tick treats it as a free step and it holds no provider budget,
 * slot or wait on the provider stop. The step stays in PROVIDER_STEP_KEYS for everything else.
 */
export function payingProviderStepKeys(darwinVerifyPaidMayPay: boolean): readonly string[] {
  return darwinVerifyPaidMayPay ? PROVIDER_STEP_KEYS : PROVIDER_STEP_KEYS.filter((key) => key !== "verify-paid");
}

export function isPayingProviderStep(stepKey: string, darwinVerifyPaidMayPay: boolean): boolean {
  return payingProviderStepKeys(darwinVerifyPaidMayPay).includes(stepKey);
}

/** A step still `running` after this long was killed (function timeout, crash). */
export const STALE_RUNNING_STEP_MINUTES = 15;
/** Reaped attempts allowed before a step is declared dead and its run failed. */
export const MAX_STEP_ATTEMPTS = 3;

/**
 * Steps that report on the pipeline rather than change data. They still run while
 * the pipeline control is paused, so the operator keeps hearing from Atlas.
 * `score-answer-key` first applies James's answer-key relabels (atlas/answer-key-relabels.ts),
 * which write only the hand-checked answer key and never a fee row, so the step stays exempt.
 */
export const PAUSE_EXEMPT_STEP_KEYS: readonly string[] = [
  "bayes-replay-ledger",
  "briefing-refresh",
  "competitor-alerts",
  "daily-brief",
  "deming-benchmark-health",
  "deming-change-outcomes",
  "deming-error-fix-recheck",
  "deming-error-classes",
  "deming-data-quality",
  "deming-filings-reconcile",
  "deming-fresh-audit",
  "deming-knox-misses",
  "deming-monthly-review",
  "deming-playbook-check",
  // Reads fees and texts and writes run events only (deming/reconcile/run.ts).
  "deming-reconcile",
  "deming-regression",
  "deming-source-health",
  "deming-sunday-maintenance",
  "fee-alert-dispatch",
  "lead-watch",
  "pro-digest",
  "pro-seat-check",
  "schedule-check",
  "score-answer-key",
  "scoreboard-snapshot",
];

/**
 * Growth's marketing steps (content drafts, monthly email, queue intake, weekly scoring).
 * They obey the `marketing` control (`getMarketingControl`) instead of the pipeline pause:
 * pausing marketing leaves data runs going, and pausing the pipeline leaves marketing runs going.
 */
export const MARKETING_STEP_KEYS: readonly string[] = [
  "content-fee-depth",
  "content-market-spread",
  "content-od-by-state",
  "growth-contact-picks",
  "growth-contacts",
  "growth-conversion",
  "growth-email-tests",
  "growth-intel",
  "growth-outreach",
  "growth-withdraw",
  "growth-learning",
  "growth-press",
  "growth-quote",
  "growth-plan",
  "growth-proposals",
  "growth-intake",
  "growth-score",
  "growth-tools",
  "marketing-score",
  "marketing-send",
  "marketing-states",
  "marketing-write",
];

export function isMarketingStep(stepKey: string): boolean {
  return MARKETING_STEP_KEYS.includes(stepKey);
}

/**
 * Which operator pause holds a step: `marketing` for growth's steps, `none` for the
 * reporting steps that run through any pause, `pipeline` for everything else.
 */
export function pauseScopeForStep(stepKey: string): "marketing" | "pipeline" | "none" {
  if (isMarketingStep(stepKey)) return "marketing";
  if (PAUSE_EXEMPT_STEP_KEYS.includes(stepKey)) return "none";
  return "pipeline";
}
