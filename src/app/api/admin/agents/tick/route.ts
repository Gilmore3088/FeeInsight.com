import { withApiRoutePolicy } from "@/lib/api-hardening/route-wrapper";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, hasPermission } from "@/lib/auth";
import {
  executeQueuedAgentRuns,
  hasQueuedProviderSteps,
  reapStaleAgentSteps,
} from "@/lib/agents/run-store";
import { schedulePriorityInstitutionRuns } from "@/lib/agents/atlas/priority-institutions";
import { schedulePriorityStateResearchRuns } from "@/lib/agents/atlas/priority-state-research";
import { scheduleGuardCatchUpRun } from "@/lib/agents/hamilton/guard-catch-up";
import { schedulePublishSweepsRun } from "@/lib/agents/hamilton/publish-sweeps-schedule";
import { scheduleAudienceRelabelRun } from "@/lib/agents/darwin/audience-relabel-schedule";
import { scheduleStaleOutreachWithdrawal } from "@/lib/agents/growth/withdraw";
import { scheduleLiveSourceAudit } from "@/lib/agents/deming/live-source-schedule";
import { scheduleAnswerKeyRekeyRun } from "@/lib/agents/deming/answer-key-rekey-schedule";
import { scheduleReconcileRun } from "@/lib/agents/deming/reconcile/schedule";
import { scheduleReleaseReviewSample } from "@/lib/agents/darwin/release-review-sample";
import { scheduleKnoxSecondReaderRun } from "@/lib/agents/knox/second-reader-schedule";
import { scheduleDueStateLaneRuns, STATE_LANE_LIMIT_PER_TICK } from "@/lib/agents/state-lane-scheduler";
import { getMarketingControl, getPipelineControl } from "@/lib/automation-control";
import { matchesConfiguredCronSecret } from "@/lib/cron-secret";
import { getExecutionBackendStatus } from "@/lib/execution-backend";
import { assertCronTickBudgetAllowed } from "@/lib/api-hardening/budget";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 300;
/**
 * Steps a run may take per tick. A full state pass is about 14 steps, most of them
 * seconds long; with 5 steps per run and 2 runs a tick stopped after 10 steps, often
 * within seconds, and full passes took an hour. The deadline below, not these caps,
 * is what bounds a tick's work.
 */
const DEFAULT_MAX_STEPS_PER_RUN = 10;
/**
 * Runs advanced per tick, one after another except up to PARALLEL_STATE_LANES state lanes side by side (see executeQueuedAgentRuns),
 * until the step-start deadline. Other first runs may take a progress step; the
 * daily scoreboard must fit the deadline even when selected first.
 */
const DEFAULT_RUN_LIMIT = 10;
/**
 * Started steps should finish this long after the tick began: a step starts only when its
 * expected runtime (run-store STEP_EXPECTED_MS) fits. Ticks fire hourly (every 10 minutes until 2026-11-29) and a
 * killed tick leaves its query running on the database, so a tick must end inside its
 * interval and maxDuration. Until 2026-10-07 no step started after 150 s, which left
 * ticks idle for 10 to 150 s and lane passes spread over three ticks.
 */
const STEP_FINISH_BUDGET_MS = 270_000;

async function isAuthorized(request: NextRequest): Promise<boolean> {
  if (matchesConfiguredCronSecret(request.headers.get("authorization"))) return true;
  if (matchesConfiguredCronSecret(request.headers.get("x-cron-secret"))) return true;
  const user = await getCurrentUser();
  return Boolean(user && hasPermission(user, "trigger_jobs"));
}

function parsePositiveInt(value: string | null, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

async function handleGET(request: NextRequest) {
  const tickStartedAt = Date.now();
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [pipeline, marketing, execution] = await Promise.all([
    getPipelineControl(),
    getMarketingControl(),
    Promise.resolve(getExecutionBackendStatus()),
  ]);
  const controls = {
    pipeline: {
      enabled: pipeline.enabled,
      reason: pipeline.reason,
      changedAt: pipeline.changedAt,
      changedBy: pipeline.changedBy,
    },
    marketing: {
      enabled: marketing.enabled,
      reason: marketing.reason,
      changedAt: marketing.changedAt,
      changedBy: marketing.changedBy,
    },
  };
  // Backend off is a hard stop. Paused controls may still permit the existing
  // daily scoreboard's measurement steps, handled by a narrowly scoped drain below.
  if (!execution.enabled) {
    return NextResponse.json({
      ok: true,
      paused: true,
      pauseReason: !execution.enabled
        ? execution.detail
        : pipeline.reason ?? "Pipeline is paused.",
      ...controls,
      execution: {
        backend: execution.backend,
        enabled: execution.enabled,
        detail: execution.detail,
      },
      scheduledStateLanes: {
        selected: 0,
        scheduled: 0,
        reused: 0,
        failed: [],
        results: [],
      },
      selected: 0,
      results: [],
    });
  }

  const runLimit = parsePositiveInt(request.nextUrl.searchParams.get("runLimit"), DEFAULT_RUN_LIMIT, 10);
  const maxStepsPerRun = parsePositiveInt(request.nextUrl.searchParams.get("maxStepsPerRun"), DEFAULT_MAX_STEPS_PER_RUN, 10);
  const stateLaneLimit = parsePositiveInt(request.nextUrl.searchParams.get("stateLaneLimit"), STATE_LANE_LIMIT_PER_TICK, 10);

  if (!pipeline.enabled && !marketing.enabled) {
    // Do not broaden the pause exception to alerts, digests or other reporting runs.
    // This path schedules nothing and never consults/opens a provider budget.
    const scope = { agent: "atlas", kind: "workflow", source: "atlas.scoreboard" } as const;
    const reaped = await reapStaleAgentSteps({ scope });
    const result = await executeQueuedAgentRuns({
      runLimit,
      maxStepsPerRun,
      allowProviderSteps: false,
      deadlineAt: tickStartedAt + STEP_FINISH_BUDGET_MS,
      paused: { pipeline: true, marketing: true },
      scope,
      pauseExemptOnly: true,
    });
    return NextResponse.json({
      ok: true,
      paused: true,
      measurementOnly: true,
      pauseReason: "Pipeline and marketing are paused; only queued daily scoreboard measurements may advance.",
      ...controls,
      reaped,
      scheduledStateLanes: { selected: 0, scheduled: 0, reused: 0, failed: [], results: [] },
      ...result,
    });
  }

  // Recover steps a killed invocation left running before selecting new work.
  const reaped = await reapStaleAgentSteps();

  // The provider budget policy gates only steps that can call a paid provider.
  // Deterministic steps (discover, fetch, read, extract, verify, publish) never
  // spend provider money, so a disabled or exhausted budget must not stop them.
  let providerBudget: {
    checked: boolean;
    allowed: boolean;
    policyId: number | null;
    reasonCode: string | null;
    message: string | null;
  } = { checked: false, allowed: false, policyId: null, reasonCode: null, message: null };
  let budgetPolicyId: number | null = null;
  let maxProviderCallsPerRun: number | null = null;
  let maxEstimatedCostMicrousd: number | null = null;
  let providerRunLimit: number | null = null;

  if (await hasQueuedProviderSteps()) {
    const budget = await assertCronTickBudgetAllowed({
      routeId: "api.admin.agents.tick",
      requestedRunLimit: runLimit,
      requestedMaxStepsPerRun: maxStepsPerRun,
      requestedStateLaneLimit: stateLaneLimit,
      triggeredBy: "api.admin.agents.tick",
    });
    providerBudget = {
      checked: true,
      allowed: budget.allowed,
      policyId: budget.policyId ?? null,
      reasonCode: budget.allowed ? null : budget.reasonCode ?? null,
      message: budget.allowed ? null : budget.message ?? "Agent tick budget policy blocks provider steps.",
    };
    if (budget.allowed) {
      budgetPolicyId = budget.policyId ?? null;
      maxProviderCallsPerRun = budget.maxProviderCalls ?? null;
      maxEstimatedCostMicrousd = budget.maxEstimatedMicrousd ?? null;
      providerRunLimit = budget.maxRuns ?? null;
    }
  }

  // New data runs are scheduled only while the pipeline runs; a paused pipeline still
  // lets the tick drain growth's marketing runs below.
  const emptySchedule = { selected: 0, scheduled: 0, reused: 0, failed: [], results: [] };
  const scheduledStateLanes = pipeline.enabled
    ? await scheduleDueStateLaneRuns({
        limit: stateLaneLimit,
        triggeredBy: "api.admin.agents.tick",
      })
    : emptySchedule;
  // Institutions that must not wait on their state's lane get their own run.
  let priorityInstitutions: Awaited<ReturnType<typeof schedulePriorityInstitutionRuns>> | { error: string } | null = null;
  // A state whose missed banks must not wait on its lane gets a direct re-search run.
  let priorityStateResearch: Awaited<ReturnType<typeof schedulePriorityStateResearchRuns>> | { error: string } | null = null;
  // A deployed guard or frequency fix re-checks every live fee now, not at the next publish step.
  let guardCatchUp: Awaited<ReturnType<typeof scheduleGuardCatchUpRun>> | { error: string } | null = null;
  // The sweeps a state lane's publish hands off (hamilton/publish-sweeps.ts): one run at a time,
  // at most hourly and only after a publish (#1070); a dry run while PUBLISH_SWEEPS_SPLIT_LIVE is off.
  let publishSweeps: Awaited<ReturnType<typeof schedulePublishSweepsRun>> | { error: string } | null = null;
  // Darwin's audience relabel (#1059): a daily dry run while off, once when switched on.
  let audienceRelabel: Awaited<ReturnType<typeof scheduleAudienceRelabelRun>> | { error: string } | null = null;
  if (pipeline.enabled) {
    try {
      guardCatchUp = await scheduleGuardCatchUpRun();
    } catch (error) {
      console.error("Guard catch-up scheduling failed:", error);
      guardCatchUp = { error: error instanceof Error ? error.message : String(error) };
    }
    try {
      publishSweeps = await schedulePublishSweepsRun();
    } catch (error) {
      console.error("Publish sweeps scheduling failed:", error);
      publishSweeps = { error: error instanceof Error ? error.message : String(error) };
    }
    try {
      audienceRelabel = await scheduleAudienceRelabelRun();
    } catch (error) {
      console.error("Audience relabel scheduling failed:", error);
      audienceRelabel = { error: error instanceof Error ? error.message : String(error) };
    }
    try {
      priorityInstitutions = await schedulePriorityInstitutionRuns();
    } catch (error) {
      console.error("Priority institution scheduling failed:", error);
      priorityInstitutions = { error: error instanceof Error ? error.message : String(error) };
    }
    try {
      priorityStateResearch = await schedulePriorityStateResearchRuns();
    } catch (error) {
      console.error("Priority state re-search scheduling failed:", error);
      priorityStateResearch = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  // Unreviewed outreach drafts that no longer qualify are withdrawn by a one-step growth run
  // (`growth-withdraw`), at most one a day and only when there is something to withdraw; it
  // waits with growth's other steps while marketing is paused.
  let staleOutreachWithdraw: Awaited<ReturnType<typeof scheduleStaleOutreachWithdrawal>> | { error: string } | null = null;
  try {
    staleOutreachWithdraw = await scheduleStaleOutreachWithdrawal({ marketingEnabled: marketing.enabled });
  } catch (error) {
    console.error("Stale outreach withdrawal scheduling failed:", error);
    staleOutreachWithdraw = { error: error instanceof Error ? error.message : String(error) };
  }
  const liveSourceAudit=pipeline.enabled
    ?await scheduleLiveSourceAudit({pipelineEnabled:true,backendEnabled:true}).catch((error:unknown)=>({error:error instanceof Error?error.message:"Live-source admission failed"}))
    :null;
  // The answer-key re-key dry run (James, 2026-11-01): one run at a time until its banks are read
  // or its $15 cap is reached. Queued whatever this tick's budget check said (the check runs only
  // when a provider step is already queued, so gating on it would never queue the first run); the
  // run is a provider step, so it starts only on a tick whose provider budget and stop allow it.
  const answerKeyRekey = await scheduleAnswerKeyRekeyRun()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : "Answer-key re-key admission failed" }));
  // The full-pipeline reconciliation pilot (James, 2026-11-03): one run at a time until its banks are
  // done. Rules only, run events only, so no provider budget or pause holds it.
  const reconcile = await scheduleReconcileRun()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : "Reconcile admission failed" }));
  // The Darwin release-review sample (James, 2026-11-01): one run at a time, verdicts only, at most
  // three runs, until no unreviewed "review" fee is left. A provider step, like the re-key above.
  const releaseReviewSample = await scheduleReleaseReviewSample()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : "Release-review sample admission failed" }));
  // Knox's blind second reader (James, 2026-11-07): queues no run until KNOX_SECOND_READER_LIVE is
  // on; then one run at a time of the approved batch, while a text's worst case fits under its cap.
  const knoxSecondReader = await scheduleKnoxSecondReaderRun()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : "Knox second reader admission failed" }));
  const result = await executeQueuedAgentRuns({
    runLimit,
    maxStepsPerRun,
    allowProviderSteps: providerBudget.checked && providerBudget.allowed,
    budgetPolicyId,
    maxProviderCallsPerRun,
    maxEstimatedCostMicrousd,
    providerRunLimit,
    deadlineAt: tickStartedAt + STEP_FINISH_BUDGET_MS,
    paused: { pipeline: !pipeline.enabled, marketing: !marketing.enabled },
  });
  return NextResponse.json({
    ok: true,
    // One of the two pauses is in force: say which, while the other side keeps draining.
    ...(!pipeline.enabled || !marketing.enabled
      ? {
          partlyPaused: !pipeline.enabled ? "pipeline" : "marketing",
          ...controls,
        }
      : {}),
    reaped,
    providerBudget,
    scheduledStateLanes,
    priorityInstitutions,
    priorityStateResearch,
    guardCatchUp,
    publishSweeps,
    audienceRelabel,
    staleOutreachWithdraw,
    liveSourceAudit,
    answerKeyRekey,
    reconcile,
    releaseReviewSample,
    knoxSecondReader,
    ...result,
  });
}

async function handlePOST(request: NextRequest) {
  return handleGET(request);
}

export const GET = withApiRoutePolicy("api.admin.agents.tick", "GET", handleGET);
export const POST = withApiRoutePolicy("api.admin.agents.tick", "POST", handlePOST);
