import { runStorageCompaction, STORAGE_COMPACTION_LIVE } from "@/lib/agents/hoovie/storage-compaction";
import { STORAGE_ROLLOUT_SOURCE, storageRolloutAction, storageRolloutTarget } from "@/lib/agents/hoovie/storage-rollout";
import { verifyNextArchivedCallRead } from "@/lib/agents/hoovie/storage-read-acceptance";
import { sql, withTransaction } from "@/lib/data-store/connection";
import { sweepInterruptedReportRuns } from "@/lib/hamilton/report-run";
import { feeSourceFetch } from "@/lib/agents/fee-source-fetch";
import { mapEvent, mapRun, mapStep } from "./run-row-mappers";
import { lessonsAppliedDetail, lessonsForStep } from "./learning/lesson-reader";
import { lessonSyncDetail, summarizeLessonSync, syncAgentLessons } from "./learning/lesson-sync";
import { getExecutionBackend } from "@/lib/execution-backend";
import { LIVE_AUDIT_STEPS, LIVE_AUDIT_SOURCE, LIVE_SOURCE_AUDIT, positiveId } from "./deming/live-source-audit";
import { createLiveAuditDraw, LIVE_AUDIT_DRAW_DEADLINE_MS } from "@/lib/data-store/live-source-audit";
import { liveAuditChunkSummary, runLiveAuditChunk } from "./deming/live-source-audit-run";
import { runLiveSourceCapture } from "./magellan/live-audit-capture";
import { expireLiveCaptureEpisodes } from "@/lib/data-store/live-source-capture";
import { LiveAuditSqlBudgetError, withLiveAuditReceiptPhase } from "@/lib/data-store/live-source-sql";
import { archiveLiveSourceAudit,finalizeDueLiveAudits } from "@/lib/data-store/live-source-audit-read";
import { reportReviewStates } from "@/lib/agents/atlas/report-review-states";
import { runDarwinVerify } from "@/lib/agents/darwin/verify";
import { recheckReceiptNote, verifiedRecheckReceipt } from "@/lib/agents/darwin/verified-recheck-receipt";
import { runHamiltonCategoryGuard } from "@/lib/agents/hamilton/category-guard";
import { collapsePublishedDuplicates } from "@/lib/agents/hamilton/duplicate-collapse";
import { fillBlankFrequencies, FREQUENCY_FILL_VERSION } from "@/lib/agents/hamilton/frequency-fill";
import { repairSourceLinks, resourceSourceLinks, SOURCE_LINK_VERSION } from "@/lib/agents/hamilton/source-link";
import { requeueGuardRejectedFees } from "@/lib/agents/hamilton/guard-requeue";
import { rollBackRetiredCompanionFees } from "@/lib/agents/hamilton/companion-retire";
import { rollBackUnreproducedFees } from "@/lib/agents/hamilton/rules-recheck";
import { sourceCheckReceiptNote, takeDownUntraceableFees } from "@/lib/agents/hamilton/source-check";
import { reviewKnoxBatches } from "@/lib/agents/knox/batch-review";
import { newerCopyReceiptNote, retireFeesDroppedFromNewerCopy } from "@/lib/agents/hamilton/newer-copy-retire";
import { refreshFeesFromCurrentCopy } from "@/lib/agents/hamilton/refresh-copy";
import { repointLiveFeesToCurrentCopy } from "@/lib/agents/hamilton/current-copy-repoint";
import { secondLookFeesNotOnCurrentCopy } from "@/lib/agents/hamilton/current-copy";
import {
  currentMonth,
  mailingAddress,
  runMarketingScore,
  runMarketingSend,
  runMarketingWrite,
  summarizeScore,
  summarizeSend,
  summarizeWrite,
} from "@/lib/agents/marketing/monthly";
import { runStateEditions, summarizeStateEditions } from "@/lib/agents/marketing/state-edition";
import { runHamiltonPublish } from "@/lib/agents/hamilton/publish";
import {
  movedSweepCounts,
  PUBLISH_SWEEPS_SPLIT_LIVE,
  PUBLISH_SWEEPS_STEP_KEY,
  publishSweepMode,
  runPublishSweepsStep,
  runsMovedSweep,
  sweepsAfterRows,
  sweepsBeforeGuardRequeue,
  sweepsBeforeNewerCopy,
  sweepsBeforeRefreshCopy,
  sweepsBeforeRows,
  timedSweep,
  type MovedSweepContext,
} from "@/lib/agents/hamilton/publish-sweeps";
import { runGuideDraft } from "@/lib/agents/guides/draft";
import { runKnoxExtract } from "@/lib/agents/knox/extract";
import { rereadBacklogSummary } from "@/lib/agents/knox/reread-backlog";
import { consumeRereadRequests, rereadFeedbackDetail } from "@/lib/agents/knox/reread-feedback";
import { ancillaryOwnerCorrectDetail, ancillaryOwnerCorrectNote, correctAncillaryOwners } from "@/lib/agents/knox/ancillary-owner-correct";
import { accountSubjectCorrectDetail, accountSubjectCorrectNote, correctAccountSubjects } from "@/lib/agents/knox/account-subject-correct";
import { reportUntracedToRosetta, untracedReadErrorNote } from "@/lib/agents/knox/untraced-read-error";
import { fileHeldByName, previewHeldNameRules, recheckHeldRates, recheckHeldRows, recheckPromotedRows, recheckSupersededRows, recheckUntracedRows, refileSupersededRows, rescorePromotedRates, RANGE_BAND_LIMIT, setAsideRangeBands } from "@/lib/agents/knox/held-recheck";
import { refreshFeeIndexCache } from "@/lib/data-store/fee-index";
import { runMagellanDiscovery } from "@/lib/agents/magellan/discovery";
import { runMagellanFetch } from "@/lib/agents/magellan/fetch";
import { runAddressVariantFetch, type RunAddressVariantFetchResult } from "@/lib/agents/magellan/address-variant-fetch";
import { SAVED_LINK_BUDGET_MS, runSavedLinkFetch, type RunSavedLinkFetchResult } from "@/lib/agents/magellan/saved-link-fetch";
import { runLiveSourceRefetch, type RunLiveSourceRefetchResult } from "@/lib/agents/magellan/live-source-refetch";
import { runStatedDatePass, type StatedDatePassResult } from "@/lib/agents/magellan/stated-date";
import { reviewLinkBatches } from "@/lib/agents/magellan/batch-review";
import { recordLinkOutcomes } from "@/lib/agents/magellan/outcomes";
import { recordAuditMisses } from "@/lib/agents/deming/audit-misses";
import { runChangeOutcomes, summarizeChangeOutcomes } from "@/lib/agents/deming/change-outcomes";
import { errorFixDetail, runErrorFixRecheck, summarizeErrorFixRecheck } from "@/lib/agents/deming/error-fixes";
import { errorClassesDetail, runErrorClasses, summarizeErrorClasses } from "@/lib/agents/deming/error-classes";
import { refreshPageClassifier } from "@/lib/agents/magellan/page-classifier";
import { isRegistryStepKey, runRegistryStep } from "@/lib/agents/magellan/registry";
import {
  executeHmdaIdentityRepair,
  HMDA_IDENTITY_REPAIR_STEP_KEY,
  parseHmdaRepairParams,
} from "@/lib/agents/hoovie/hmda-identity-repair";
import {
  clusterPublicDiscoveryFindings,
  runPublicDiscoveryAudit,
  summarizePublicDiscoveryDiagnosis,
} from "@/lib/agents/public-discovery";
import { runRosettaRead } from "@/lib/agents/rosetta/read";
import { runRosettaPaidRead } from "@/lib/agents/rosetta/paid-read";
import { runMagellanPaidFind } from "@/lib/agents/magellan/paid-find";
import { runKnoxPaidExtract } from "@/lib/agents/knox/paid-extract";
import { runDarwinReleaseHeld } from "@/lib/agents/darwin/release-held";
import { releaseRecordedPasses } from "@/lib/agents/darwin/release-review";
import { runDarwinConditionalZeroResolve } from "@/lib/agents/darwin/conditional-zero-resolve";
import { runDarwinScheduleRefile } from "@/lib/agents/darwin/schedule-refile";
import { runDarwinAdjudicate, verifyPaidMayCallProvider } from "@/lib/agents/darwin/adjudicate";
import { countLiveFragmentNames, liveFragmentDetail, liveFragmentFindingsDetail, recheckLiveFragmentNames } from "@/lib/agents/darwin/live-fragment-check";
import { countHourlyFees, hourlyDetail, hourlyFindingsDetail, recheckHourlyFrequencies } from "@/lib/agents/darwin/hourly-frequency-check";
import { countOwnUnitFees, ownUnitDetail, ownUnitFindingsDetail, recheckOwnUnits } from "@/lib/agents/darwin/own-unit-check";
import { accountOwnerDetail, accountOwnerFindingsDetail, accountOwnerNote, countAccountOwners, recheckAccountOwners } from "@/lib/agents/darwin/account-owner-check";
import { maintenanceFrequencyDetail, recheckMaintenanceFrequencies } from "@/lib/agents/darwin/maintenance-frequency-check";
import { countNonDepositFees, nonDepositDetail, nonDepositFindingsDetail, recheckNonDepositDocuments } from "@/lib/agents/darwin/non-deposit-document-check";
import { recheckTranslatedCopies, translatedCopyDetail } from "@/lib/agents/darwin/translated-copy-check";
import { productPageRepeatDetail, recheckProductPageRepeats } from "@/lib/agents/darwin/product-page-repeat-check";
import { recheckRereadCategories, rereadCategoryDetail } from "@/lib/agents/darwin/reread-category-check";
import { holdRereadDetail, runHoldSourceReread } from "@/lib/agents/darwin/hold-source-reread";
import { liveNameRefreshDetail, refreshLiveFeeNames } from "@/lib/agents/hamilton/live-name-refresh";
import { recheckSameLineReplacements, sameLineReplacementDetail } from "@/lib/agents/darwin/same-line-replacement-check";
import { recheckSameLineReads, sameLineReadDetail } from "@/lib/agents/darwin/same-line-read-check";
import { recheckProductSplits, productSplitDetail } from "@/lib/agents/darwin/product-split-check";
import { recheckRereadCategoryMoves, rereadCategoryMoveDetail } from "@/lib/agents/darwin/reread-category-move-check";
import { checkTwoReadAgreement, twoReadAgreementDetail, twoReadAgreementNote } from "@/lib/agents/knox/two-read-agreement";
import { editionCheckDetail, recheckScheduleEditions } from "@/lib/agents/darwin/edition-effective-check";
import { canadianDocumentDetail, recheckCanadianDocuments } from "@/lib/agents/darwin/canadian-document-check";
import { oldLabelledDocumentDetail, recheckOldLabelledDocuments } from "@/lib/agents/darwin/old-labelled-document-check";
import { lateChargeBoundDetail, recheckLateChargeBounds } from "@/lib/agents/darwin/late-charge-bound-check";
import { rateFloorDetail, recheckRateFloors } from "@/lib/agents/darwin/rate-floor-check";
import { noFeeSentenceDetail, recheckNoFeeSentences } from "@/lib/agents/darwin/no-fee-sentence-check";
import { loanPaymentExampleDetail, recheckLoanPaymentExamples } from "@/lib/agents/darwin/loan-payment-example-check";
import { recheckWorkedExamples, workedExampleDetail } from "@/lib/agents/darwin/worked-example-check";
import { odTransferDetail, recheckOdTransfers } from "@/lib/agents/darwin/od-transfer-refile-check";
import { protectionItemDetail, recheckProtectionItems } from "@/lib/agents/darwin/protection-item-refile-check";
import { loanPaymentNsfDetail, recheckLoanPaymentNsf } from "@/lib/agents/darwin/loan-payment-nsf-refile-check";
import { internationalDirectionDetail, recheckInternationalDirections } from "@/lib/agents/darwin/international-direction-check";
import { readVerifyMisses, verifyMissDetail, verifyMissNote } from "@/lib/agents/darwin/verify-misses";
import { bandedZeroDetail, recheckBandedZeros } from "@/lib/agents/darwin/banded-zero-check";
import { recheckTierCompleteness, tierCompletenessDetail } from "@/lib/agents/darwin/tier-completeness-check";
import { accountBenefitZeroDetail, recheckAccountBenefitZeros } from "@/lib/agents/darwin/account-benefit-zero-check";
import { recheckZeroWaiverRows, zeroWaiverRowDetail } from "@/lib/agents/darwin/zero-waiver-row-check";
import { freeListItemDetail, recheckFreeListItems } from "@/lib/agents/darwin/free-list-item-check";
import { notAccountFeeLineDetail, recheckNotAccountFeeLines } from "@/lib/agents/darwin/not-account-fee-line-check";
import { recheckSectionMisreads, sectionMisreadDetail } from "@/lib/agents/darwin/section-misread-check";
import { creditCardSectionDetail, recheckCreditCardSectionFees } from "@/lib/agents/darwin/credit-card-section-check";
import { recheckServiceMaintenance, serviceMaintenanceDetail } from "@/lib/agents/darwin/service-maintenance-check";
import { cardProgramSectionDetail, recheckCardProgramSections } from "@/lib/agents/darwin/card-program-section-check";
import { loanSectionDetail, recheckLoanSections } from "@/lib/agents/darwin/loan-section-check";
import { lineConflictDetail, recheckLineConflicts } from "@/lib/agents/darwin/line-conflict-check";
import { recheckStaleCopies, staleCopyDetail } from "@/lib/agents/darwin/stale-copy-check";
import { documentOwnerDetail } from "@/lib/agents/darwin/document-owner";
import { findingsDetail as releaseRepairFindingsDetail, releaseRepairDetail, runReleaseRepairStep } from "@/lib/agents/darwin/release-repair";
import { AUDIENCE_RELABEL_V5_LIVE, AUDIENCE_RELABEL_VERSION, dryRunFullTotals, runAudienceRelabel, totalsMessage, type AudienceRelabelMode } from "@/lib/agents/darwin/audience-relabel";
import { runDailyBrief } from "@/lib/agents/daily-brief";
import { hamiltonHealthDetail } from "@/lib/hamilton/health-check";
import { runSundayMaintenance, summarizeSundayMaintenance, sundayMaintenanceFailures } from "@/lib/agents/deming/sunday-maintenance";
import { recordStepWarning } from "@/lib/agents/hamilton/step-warning";
import { MONTHLY_REVIEW_VERSION, runMonthlyReview, summarizeMonthlyReview } from "@/lib/agents/deming/monthly-review";
import { runFeeAlertDispatch, summarizeFeeAlertDispatch } from "@/lib/agents/fee-alerts";
import { runProDigest, summarizeProDigest } from "@/lib/agents/pro-digest";
import { runProSeatCheck, summarizeProSeatCheck } from "@/lib/hamilton/pro-seat-check";
import { PREVIEW_INSTITUTION_ID, runCompetitorAlerts, summarizeCompetitorAlerts } from "@/lib/hamilton/competitor-alerts";
import { runBriefingRefresh, summarizeBriefingRefresh } from "@/lib/hamilton/briefing-snapshots";
import { runLeadWatch, summarizeLeadWatch } from "@/lib/leads/lead-alerts";
import { runIndexNowPing, summarizeIndexNow } from "@/lib/seo/indexnow";
import { runAnswerKeyScore, summarizeAnswerKeyScore } from "@/lib/agents/answer-key-score";
import { runFixedCohortScore, summarizeFixedCohort } from "@/lib/agents/deming/fixed-cohort";
import { runScoreboardSnapshot, summarizeScoreboard } from "@/lib/agents/scoreboard";
import { persistCorrectiveArtifact, recordCorrectiveWarnings } from "@/lib/agents/deming/corrective-source-store";
import { runDemingRegression, summarizeDemingRegression, recordRegressionNotes, DEMING_REGRESSION_VERSION } from "@/lib/agents/deming/regression";
import { freshAuditDetail, runFreshAudit, summarizeFreshAudit } from "@/lib/agents/deming/fresh-audit";
import { benchmarkHealthDetail, runBenchmarkHealth, summarizeBenchmarkHealth } from "@/lib/agents/deming/benchmark-health";
import { playbookContradictionsDetail, runPlaybookContradictions, summarizePlaybookContradictions } from "@/lib/agents/deming/playbook-contradictions";
import { dataQualityDetail, runDataQuality, summarizeDataQuality } from "@/lib/agents/deming/data-quality";
import { readSourceHealth, sourceHealthDetail, summarizeSourceHealth } from "@/lib/agents/hoovie/source-health";
import { filingsReconcileDetail, runFilingsReconcile, summarizeFilingsReconcile } from "@/lib/agents/deming/filings-reconcile";
import { knoxMissesDetail, runKnoxMisses, summarizeKnoxMisses } from "@/lib/agents/deming/knox-misses";
import { runBayesLedger, summarizeBayesLedger, BAYES_LEDGER_VERSION } from "@/lib/agents/bayes/ledger";
import { runScheduleCheck, summarizeScheduleCheck, SCHEDULE_CHECK_VERSION } from "@/lib/agents/atlas/schedule-check";
import { cityRepairDetail, runCityRepair, summarizeCityRepair } from "@/lib/agents/atlas/city-repair";
import { handLinkRepairDetail, runHandLinkRepair, summarizeHandLinkRepair } from "@/lib/agents/atlas/hand-link-repair";
import { runStorageRetention, storageRetentionDetail, summarizeStorageRetention } from "@/lib/agents/atlas/storage-retention";
import { coldTierDetail, runColdTier, summarizeColdTier } from "@/lib/agents/hoovie/storage-tiers";
import { runVaultRetention, summarizeVaultRetention, vaultRetentionDetail } from "@/lib/agents/atlas/vault-retention";
import { r2Client } from "@/lib/agents/document-vault";
import { answerKeyRelabelDetail, runAnswerKeyRelabels, summarizeAnswerKeyRelabels } from "@/lib/agents/atlas/answer-key-relabels";
import { inSavepoint } from "@/lib/agents/savepoint";
import { MARKET_SPREAD_WORKFLOW, runMarketSpread, summarizeMarketSpread } from "@/lib/agents/content/market-spread";
import { FEE_DEPTH_WORKFLOW, runFeeDepth, summarizeFeeDepth } from "@/lib/agents/content/fee-depth";
import { runOdByState, summarizeOdByStateResult } from "@/lib/agents/content/od-by-state";
import { DEFAULT_DRAFT_AGENT } from "@/lib/data-store/content-drafts";
import { refreshContactPicks, runContactFinder, summarizeContactFinder, summarizeContactPicks } from "@/lib/agents/growth/contacts";
import { outreachCampaignsFromEnv, runOutreachDrafts, runOutreachFollowUps, summarizeOutreach, withdrawNonBuyerDrafts } from "@/lib/agents/growth/outreach";
import { runLearningReport, summarizeLearning } from "@/lib/agents/growth/learning";
import { runQuoteDrafts, summarizeQuoteDrafts } from "@/lib/agents/growth/quote";
import { runMondayPlan, runProposals, summarizeMondayPlan, summarizeProposals } from "@/lib/agents/growth/draper";
import { runMarketIntel, summarizeMarketIntel } from "@/lib/agents/growth/sherlock";
import { runEmailTests, summarizeEmailTests } from "@/lib/agents/growth/email-tests";
import { runConversionCheck, summarizeConversionCheck } from "@/lib/agents/growth/norman";
import { runToolCheck, summarizeToolCheck } from "@/lib/agents/growth/edison";
import { runGrowthIntake, summarizeGrowthIntake } from "@/lib/agents/growth/intake";
import { lessonsLine, recentLessons, skippedSubjects } from "@/lib/agents/growth/lessons";
import { PRESS_WORKFLOW, runPressPitches, summarizePressPitches } from "@/lib/agents/growth/bernays";
import { runGrowthScore, summarizeGrowthScore } from "@/lib/agents/growth/score";
import { isStudyStep, runStudyStep, summarizeStudyStep } from "@/lib/agents/hamilton/studies";
import { assertAutomationEnabled, getAutomationControl, getMarketingControl, getPipelineControl, type AutomationControlState } from "@/lib/automation-control";
import { normalizeStateCode, syncStateLaneProfiles } from "./state-lane-memory";
import { laneRecheckParam, numericRunParam, stringRunParam } from "./run-params";
export { laneRecheckParam } from "./run-params";
import { runStateExpertStep } from "./state-expert/step";
import { workListLedger } from "./state-expert/work-list";
import { tallyByInstitution, type Sample } from "./flow-model";
import { runReportCloseStep, runReportReconcileStep, runReportRenderStep } from "@/lib/report-engine/render-job";
import type {
  AdminAgent,
  AgentRunEventSnapshot,
  AgentRunKind,
  AgentRunStatus,
  AgentRunSnapshot,
  AgentRunStepDefinition,
  AgentRunStepStatus,
  AgentRunStepSnapshot,
  AgentRunTriggerSource,
} from "./types";
import {
  isPayingProviderStep,
  isProviderStep,
  payingProviderStepKeys,
  MARKETING_STEP_KEYS,
  MAX_STEP_ATTEMPTS,
  PAUSE_EXEMPT_STEP_KEYS,
  pauseScopeForStep,
  OPTIONAL_PAID_PASS_STEP_KEYS,
  STALE_RUNNING_STEP_MINUTES,
} from "./types";

const ACTIVE_STATUSES = ["queued", "running", "cancel_requested"];
/** Category-guard rollbacks per publish step; a larger guard change comes down over several steps. */
const CATEGORY_GUARD_STEP_LIMIT = 100;
const RUN_KINDS_WITH_LEDGER = ["workflow", "workflow_lane", "state_agent", "report", "manual_repair", "dry_run"] as const;
const RUN_SUMMARY_MAX_LENGTH = 2_000;

function admissionDeferralSamples(samples: readonly { feeRawId: number; reason: string }[] | undefined) {
  return (samples ?? []).slice(0, 25).map(({ feeRawId, reason }) => ({
    feeRawId,
    reason: /^[a-z0-9_:]{1,100}$/.test(reason) ? reason : "admission_unresolved",
  }));
}

type SqlTag = typeof sql;
export interface AgentRunSelectionScope {
  agent: AdminAgent;
  kind: AgentRunKind;
  source: string;
}

/**
 * Every institution's totals for a fee step, so the live board's counts are the step's real
 * numbers rather than whatever fell into the ten sample rows. Capped to keep events small.
 */
/**
 * The deploy (git commit) this code runs from, or null outside Vercel. Recorded on every
 * step failure so a failure from an old deploy can be told apart from one the current
 * code still has (wakeLanesAfterRecovery).
 */
export function currentDeploy(): string | null {
  return process.env.VERCEL_GIT_COMMIT_SHA || null;
}

function institutionResults(stepKey: string, rows: Sample[]) {
  return tallyByInstitution(stepKey, rows).slice(0, 50);
}

/** A completed run's summary is what its steps actually reported, never stock text. */
export async function completedRunSummary(db: SqlTag, runId: number, completed: number, total: number): Promise<string> {
  const steps = await db<Array<{ summary: string | null }>>`
    SELECT summary
      FROM agent_run_steps
     WHERE agent_run_id = ${runId}
       AND summary IS NOT NULL
     ORDER BY sequence, id
  `;
  const head = `Completed ${completed} of ${total} step${total === 1 ? "" : "s"}.`;
  const text = [head, ...steps.map((step) => String(step.summary).trim()).filter(Boolean)].join(" ");
  return text.length > RUN_SUMMARY_MAX_LENGTH ? `${text.slice(0, RUN_SUMMARY_MAX_LENGTH - 1)}…` : text;
}

interface AgenticStepExecution {
  status: Extract<AgentRunStepStatus, "completed" | "skipped">;
  summary: string;
  detail?: Record<string, unknown>;
}

export interface AgentRunExecutionResult {
  runId: number;
  status: AgentRunStatus | "missing";
  terminal: boolean;
  executedSteps: number;
  message: string;
  /** True when the run was left queued because its first real step would not finish by the tick deadline. */
  heldForDeadline?: boolean;
}

export interface ExecuteQueuedAgentRunsResult {
  selected: number;
  results: AgentRunExecutionResult[];
}

export interface StartAgentRunInput {
  agent: AdminAgent;
  kind: AgentRunKind;
  title: string;
  stateCode?: string;
  params?: Record<string, unknown>;
  triggeredBy: string;
  triggerSource?: AgentRunTriggerSource;
  idempotencyKey?: string;
  /** Once-per-key scheduled work: serialize lookup/create and also reuse terminal history. */
  reuseTerminal?: boolean;
  steps: AgentRunStepDefinition[];
  summary?: string;
}

export interface StartAgentRunResult {
  run: AgentRunSnapshot;
  steps: AgentRunStepSnapshot[];
  reused: boolean;
}

function isTerminalRunStatus(status: string): boolean {
  return !ACTIVE_STATUSES.includes(status);
}

function runParamsForStep(
  run: AgentRunSnapshot,
  step: AgentRunStepSnapshot,
): Record<string, unknown> {
  return { ...run.params, ...step.input };
}

async function countRows(tx: SqlTag, table: string, where = "TRUE"): Promise<number> {
  const [row] = await tx.unsafe(`SELECT COUNT(*)::int AS count FROM ${table} WHERE ${where}`);
  return Number(row?.count ?? 0);
}

interface KnoxDecisionQueueSnapshot {
  pending: number;
  confirmed: number;
  overridden: number;
  total: number;
}

async function getKnoxDecisionQueueSnapshot(tx: SqlTag): Promise<KnoxDecisionQueueSnapshot> {
  const rows = await tx<{ bucket: string; cnt: string | number }[]>`
    SELECT
      CASE
        WHEN ko.decision IS NULL THEN 'pending'
        WHEN ko.decision = 'confirm' THEN 'confirmed'
        WHEN ko.decision = 'override' THEN 'overridden'
        ELSE 'other'
      END AS bucket,
      COUNT(*) AS cnt
    FROM agent_messages am
    LEFT JOIN knox_overrides ko ON ko.rejection_msg_id = am.message_id
    WHERE am.sender_agent = 'knox'
      AND am.intent = 'reject'
    GROUP BY 1
  `;
  const counts: KnoxDecisionQueueSnapshot = {
    pending: 0,
    confirmed: 0,
    overridden: 0,
    total: 0,
  };
  for (const row of rows) {
    const count = Number(row.cnt ?? 0);
    if (row.bucket === "pending") counts.pending = count;
    if (row.bucket === "confirmed") counts.confirmed = count;
    if (row.bucket === "overridden") counts.overridden = count;
    counts.total += count;
  }
  return counts;
}

async function countInstitutionRows(
  tx: SqlTag,
  stateCode?: string,
): Promise<{ total: number; missingWebsite: number }> {
  if (stateCode) {
    const [row] = await tx`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE website_url IS NULL OR btrim(website_url) = '')::int AS missing_website
        FROM institution_sources
       WHERE upper(btrim(state_code)) = ${stateCode}
    `;
    return {
      total: Number(row?.total ?? 0),
      missingWebsite: Number(row?.missing_website ?? 0),
    };
  }

  return {
    total: await countRows(tx, "institution_sources"),
    missingWebsite: await countRows(tx, "institution_sources", "website_url IS NULL"),
  };
}

async function executeAgenticStep(
  tx: SqlTag,
  run: AgentRunSnapshot,
  step: AgentRunStepSnapshot,
): Promise<AgenticStepExecution> {
  const params = runParamsForStep(run, step);
  const stateCode = normalizeStateCode(
    stringRunParam(params, ["state_code", "stateCode", "state"]),
  ) ?? undefined;

  // This reviewed repair is manual-only. Its source verification happens before
  // its own bounded transaction; step input must not override the reviewed run config.
  if (step.stepKey === HMDA_IDENTITY_REPAIR_STEP_KEY) {
    const repairParams = parseHmdaRepairParams(run.params);
    const expectedKind = repairParams.mode === "preview" ? "dry_run" : "manual_repair";
    if (run.triggerSource !== "admin" || run.runKind !== expectedKind) {
      throw new Error("HMDA identity repair requires an explicit admin run with the matching execution mode.");
    }
    const result = await executeHmdaIdentityRepair({ db: tx, runId: run.id, stepId: step.id, params: repairParams });
    return { status: "completed", ...result };
  }

  // Regulator-data steps (registry-*) share one dispatcher in magellan/registry.
  if (isRegistryStepKey(step.stepKey)) {
    return runRegistryStep({
      stepKey: step.stepKey,
      runId: run.id,
      partitionKey: stringRunParam(params, ["partition_key"]),
      dryRun: run.runKind === "dry_run",
      db: tx,
    });
  }

  // Hamilton's answer eval: the quality bar asked of a spread of real institutions. Read-only, no model calls.
  // Atlas's hourly nationwide lane sync (state-lane-scheduler.ts), from its own route.
  if (step.stepKey === "lane-sync") {
    const { runNationwideLaneSync } = await import("@/lib/agents/state-lane-scheduler");
    const synced = await runNationwideLaneSync({ runId: run.id, stepId: step.id });
    const seconds = Math.round((synced.ms.profiles + synced.ms.unchecked + synced.ms.second_looks + synced.ms.priorities) / 1000);
    // A failed unchecked read is said as a failure, never as "woke 0" (#2424).
    const uncheckedPart = synced.uncheckedError
      ? `woke ${synced.uncheckedWoken.toLocaleString()} lane(s) with unchecked live fees, but the read failed for ${synced.uncheckedFailedStates.length > 0 ? `${synced.uncheckedFailedStates.length} state(s) (${synced.uncheckedFailedStates.join(", ")})` : "every state"} (${synced.uncheckedError})`
      : `woke ${synced.uncheckedWoken.toLocaleString()} lane(s) with unchecked live fees`;
    // States the time budget left unread are named as not checked this run, never as nothing due.
    const skippedPart = synced.uncheckedSkippedStates.length > 0
      ? ` (${synced.uncheckedSkippedStates.length} state(s) not checked this run, time budget spent: ${synced.uncheckedSkippedStates.join(", ")})`
      : "";
    return {
      status: "completed",
      summary: `Synced every state's lane and profiles (${synced.profiles.lanesTouched.toLocaleString()} lanes, ${synced.profiles.profilesTouched.toLocaleString()} profiles); ${uncheckedPart}${skippedPart} and ${synced.secondLookWoken.toLocaleString()} with a pending second look; ${synced.priorities.error ? `the priority refresh failed (${synced.priorities.error}), so every lane kept its score` : `rescored ${synced.priorities.updated.toLocaleString()} lane(s)`}; ${seconds} s.`,
      detail: {
        lanes_touched: synced.profiles.lanesTouched,
        profiles_touched: synced.profiles.profilesTouched,
        profile_sync_failures: synced.profiles.failures,
        unchecked_woken: synced.uncheckedWoken,
        unchecked_wake_error: synced.uncheckedError,
        unchecked_failed_states: synced.uncheckedFailedStates,
        unchecked_skipped_states: synced.uncheckedSkippedStates,
        second_look_woken: synced.secondLookWoken,
        priorities_updated: synced.priorities.updated,
        priorities_error: synced.priorities.error,
        part_ms: synced.ms,
      },
    };
  }

  if (step.stepKey === "hamilton-answer-eval") {
    const { runAnswerEval } = await import("@/lib/hamilton/answer-eval");
    const result = await runAnswerEval({ perGroup: Number(params.per_group) > 0 ? Number(params.per_group) : 1 });
    return {
      status: "completed",
      summary: `Answered ${result.answers} questions for ${result.institutions} of ${result.planned} institutions; ${result.passed} met the bar; ${result.correctness.correct} of ${result.correctness.checked} checked tie to the live catalog.${result.pro ? ` Replayed ${result.pro.questions}${result.pro.planned && result.pro.planned > result.pro.questions ? ` of ${result.pro.planned}` : ""} Pro questions: ${result.pro.passed} met the bar, ${result.pro.correctness.correct} of ${result.pro.correctness.checked} checked tie to the catalog, ${result.pro.askedBack} still asked back.` : ""}${result.timedOut ? " Stopped at the time budget." : ""}`,
      detail: { ...result },
    };
  }

  // The one output gate replayed on real questions through the free Ask engine (#1077): no model calls.
  if (step.stepKey === "hamilton-gate-replay") {
    const { runGateReplay, gateReplaySummaryLine } = await import("@/lib/hamilton/gate-replay");
    const result = await runGateReplay();
    return { status: "completed", summary: gateReplaySummaryLine(result), detail: { ...result } };
  }

  // The answer-key re-key dry run (James, 2026-11-01): two independent paid reads of two banks'
  // current documents, reconciled; run events only, no key writes. Capped at $15 for the batch.
  if (step.stepKey === "deming-answer-key-rekey") {
    const { runAnswerKeyRekey, rekeySummaryLine } = await import("@/lib/agents/deming/answer-key-rekey");
    const result = await runAnswerKeyRekey({ runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run" });
    return { status: "completed", summary: rekeySummaryLine(result), detail: { ...result } };
  }

  // Knox's blind second reader (James, 2026-11-07): one blind paid read per text of an approved
  // batch, diffed with Knox's free read. With its switch off a live run selects nothing and makes no
  // call; a dry_run run still selects and lists the texts, with no call.
  if (step.stepKey === "knox-second-reader") {
    const { runKnoxSecondReader, secondReaderSummaryLine } = await import("@/lib/agents/knox/second-reader");
    const batchId = typeof params.batch_id === "string" ? params.batch_id : null;
    const result = await runKnoxSecondReader({ runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run", batchId });
    return { status: "completed", summary: secondReaderSummaryLine(result), detail: { ...result } };
  }

  // The full-pipeline reconciliation (James, 2026-11-03): a shadow run of today's pipeline on each
  // bank's current documents, diffed fee by fee with what is live and graded; run events only.
  if (step.stepKey === "deming-reconcile") {
    const { runReconcileStep, reconcileDetail } = await import("@/lib/agents/deming/reconcile/run");
    const result = await runReconcileStep({ db: tx, runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run" });
    return { status: "completed", summary: result.summary, detail: reconcileDetail(result) };
  }

  // The one-off Darwin release-review sample (James, 2026-11-01): reviews the held fees the release
  // step marked "review" that were never reviewed, with acts off: verdicts only, nothing released.
  if (step.stepKey === "darwin-release-review-sample") {
    const { runReleaseReviewSample, releaseReviewSampleSummary } = await import("@/lib/agents/darwin/release-review-sample");
    const result = await runReleaseReviewSample({ runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run", db: tx });
    return { status: "completed", summary: releaseReviewSampleSummary(result), detail: { ...result } };
  }

  // Hamilton's one-off paid gate replay batch (#1077): a provider step, capped per batch (batch 2026-10-26: 50 written answers, $25).
  // A run started for an earlier batch starts nothing (its params' batch_id is not the current batch's).
  if (step.stepKey === "hamilton-paid-gate-replay") {
    const { runPaidGateReplay, paidReplaySummaryLine } = await import("@/lib/hamilton/paid-gate-replay");
    const result = await runPaidGateReplay({ agentRunId: run.id, runBatchId: params.batch_id });
    return { status: "completed", summary: paidReplaySummaryLine(result), detail: { ...result } };
  }

  // Hamilton's paid answer eval (#1079): a provider step, capped at five paid samples a day.
  if (step.stepKey === "hamilton-paid-answer-eval") {
    const { runPaidAnswerEval, shadowCountsLine } = await import("@/lib/hamilton/paid-answer-eval");
    const result = await runPaidAnswerEval({ agentRunId: run.id });
    const memo = result.paths[0];
    const names: Record<string, string> = { simulate: "Simulate", written_answer: "Written answer", report: "Report answer page" };
    const simulateLine = result.paths
      .filter((p) => p.path !== "memo" && p.sampled > 0)
      .map((p) => ` ${names[p.path] ?? p.path}: ${p.passed} of ${p.answers} passed; ${p.correctness.correct} of ${p.correctness.checked} checked tie.`)
      .join("");
    return {
      status: "completed",
      // The shadow gate's last-week counts ride on every run, readers' answers apart from the eval's (#1077).
      summary: `${result.note ?? `Wrote ${memo.passed} of ${memo.answers} paid memos (cap ${result.cap} a day, ${result.usedBefore} used before); ${memo.correctness.correct} of ${memo.correctness.checked} checked tie to the live catalog.${simulateLine}`}${shadowCountsLine(result.shadow)}`,
      detail: { ...result },
    };
  }

  // Hamilton's studies (study-*) share one dispatcher in hamilton/studies.
  if (isStudyStep(step.stepKey)) {
    const result = await runStudyStep(step.stepKey, {
      db: tx,
      runId: run.id,
      dryRun: run.runKind === "dry_run",
      force: params.force === true || params.force === "true",
    });
    return {
      status: "completed",
      summary: summarizeStudyStep(result),
      detail: {
        schema_ready: result.schemaReady,
        study_key: result.studyKey,
        as_of: result.asOf,
        stored: result.stored,
        already_current: result.alreadyCurrent,
        study_id: result.studyId,
        n: result.n,
        placements: result.placements,
        headline: result.headline,
        dry_run: result.dryRun,
      },
    };
  }

  switch (step.stepKey) {
    case "enhance": {
      const memory = await syncStateLaneProfiles(tx, stateCode);
      const { total, missingWebsite } = await countInstitutionRows(tx, stateCode);
      return {
        status: "completed",
        summary: `Profile inventory checked${stateCode ? ` for ${stateCode}` : ""}: ${total.toLocaleString()} institutions, ${missingWebsite.toLocaleString()} missing websites, ${memory.backlogMissingUrls.toLocaleString()} missing fee URLs.`,
        detail: {
          state_code: stateCode ?? null,
          total_institutions: total,
          missing_website_url: missingWebsite,
          profiles_touched: memory.profilesTouched,
          backlog_missing_urls: memory.backlogMissingUrls,
          backlog_stale_sources: memory.backlogStaleSources,
          backlog_ocr: memory.backlogOcr,
          backlog_manual_review: memory.backlogManualReview,
          failures: memory.failures,
          corrections: memory.corrections,
        },
      };
    }
    case "state-expert": {
      return runStateExpertStep({
        db: tx,
        runId: run.id,
        stepId: step.id,
        stateCode,
        dryRun: run.runKind === "dry_run",
      });
    }
    case "discover":
    case "rescue": {
      // A quarterly re-check run asks discovery to re-validate every link and re-search
      // dead and needs-human banks; Magellan reads `recheck` from the run params.
      const recheck = laneRecheckParam(params);
      // Each document's own stated date, kept apart from when it was read; a schedule dated more
      // than two years ago goes to this step's freshness search (#1878, magellan/stated-date.ts).
      // Waits for its columns (schema_ready false until the migration runs). Never fails the step.
      // A pass that throws leaves its error in the step detail, so a broken pass is visible.
      let statedDates: StatedDatePassResult | { error: string } | null = null;
      if (step.stepKey === "discover") {
        try {
          statedDates = await runStatedDatePass(sql, { runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run" });
        } catch (error) {
          console.error("Stated date pass failed:", error);
          statedDates = { error: error instanceof Error ? error.message : String(error) };
        }
      }
      const discovery = await runMagellanDiscovery({
        runId: run.id,
        stepId: step.id,
        mode: step.stepKey === "rescue" ? "rescue" : "discover",
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["discovery_limit", "rescue_limit", "limit", "size"]),
        upgradeSlots: numericRunParam(params, ["upgrade_slots"]),
        stateCode,
      });
      // Outcome ledger: judge one slot of banks' links by the live fees they produced and
      // write the judgements to the shared learning store.
      const linkOutcomes = await recordLinkOutcomes(tx, {
        runId: run.id,
        stateCode,
        dryRun: run.runKind === "dry_run",
      });
      // Error review: every chunk of judged links is scored against Darwin and the answer
      // key, per finder; finders that keep failing run last (magellan/batch-review.ts).
      const batchReview = await reviewLinkBatches(tx, { runId: run.id, dryRun: run.runKind === "dry_run" });
      // MG-4: retrain the shadow fee-page classifier from the ledger when it is 6+ hours old.
      const pageClassifier = await refreshPageClassifier(tx, { runId: run.id, dryRun: run.runKind === "dry_run" });
      return {
        status: "completed",
        summary: `Magellan processed ${discovery.processed.toLocaleString()} institutions and discovered ${discovery.discovered.toLocaleString()} fee schedule URLs (${discovery.retryAfter.toLocaleString()} retry later, ${discovery.dead.toLocaleString()} no source, ${discovery.needsHuman.toLocaleString()} need human review).`,
        detail: {
          stated_dates: statedDates,
          link_outcomes: linkOutcomes,
          batch_review: batchReview,
          page_classifier: { ...pageClassifier, scored_with: discovery.pageClassifier },
          selected_institutions: discovery.selected,
          processed_institutions: discovery.processed,
          discovered_fee_urls: discovery.discovered,
          dead_institutions: discovery.dead,
          needs_human: discovery.needsHuman,
          retry_after: discovery.retryAfter,
          failures: discovery.failures,
          attempted_urls: discovery.attemptedUrls,
          discovery_codes: discovery.codes,
          resumed_searches: discovery.resumed,
          found_by: discovery.foundBy,
          websites_repaired: discovery.websitesRepaired,
          blocked_homepage_rescues: discovery.blockedHomepageRescues,
          method_version: discovery.methodVersion,
          learning_log: discovery.learning,
          second_documents_status: discovery.secondDocuments?.status ?? null,
          second_documents_checked: discovery.secondDocuments?.checked ?? 0,
          second_documents_found: discovery.secondDocuments?.found ?? 0,
          restored_fee_pages: discovery.restoredFeePages?.restored ?? 0,
          restored_fee_page_samples: discovery.restoredFeePages?.samples ?? [],
          kept_refused_answers: discovery.keptRefusedAnswers?.kept ?? 0,
          kept_refused_answer_samples: discovery.keptRefusedAnswers?.samples ?? [],
          // Websites another institution also stores, judged before the search (#1455).
          website_owners: discovery.websiteOwners,
          search_miss_lessons: discovery.searchMisses,
          // Pipeline feedback read this step (#2062): stale prices and schedule conflicts that sent a
          // search, and banks whose last search miss reordered their specialists.
          feedback_reads: discovery.feedbackReads
            ? {
                stale_price_searches: discovery.feedbackReads.stalePriceSearches,
                stale_price_refusals: discovery.feedbackReads.stalePriceRefusals,
                schedule_conflict_searches: discovery.feedbackReads.scheduleConflictSearches,
                search_miss_reorders: discovery.feedbackReads.searchMissReorders,
              }
            : null,
          // Freshness finds that kept the link: the page found states no date later than the old one's.
          stated_date_refusals: discovery.statedDateRefusals.length,
          stated_date_refusal_samples: discovery.statedDateRefusals.slice(0, 10),
          discovery_limit: discovery.limit,
          dry_run: discovery.dryRun,
          recheck,
          sample_results: discovery.results.slice(0, 10).map((result) => ({
            institution_id: result.institutionId,
            outcome: result.outcome,
            code: result.code,
            found_by: result.foundBy,
            url: result.url,
            confidence: result.confidence,
            reason: result.reason,
            platform: result.platform,
          })),
        },
      };
    }
    case "fetch": {
      // The saved-link pass's budget counts from the step's start, not its own (#1881 review).
      const fetchStepStartedAt = Date.now();
      const recheck = laneRecheckParam(params);
      const fetched = await runMagellanFetch({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["fetch_limit", "limit", "size"]),
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
        newLinksOnly: params.new_links_only === true,
        requestedUrl: typeof params.fee_schedule_url === "string" ? params.fee_schedule_url : null,
      });
      // Fee links the plain fetch keeps failing to reach, tried at the bank's other
      // spellings of the address (#1051). Free; a failure here never fails the step.
      let addressVariants: RunAddressVariantFetchResult | null = null;
      if (run.runKind !== "dry_run") {
        try {
          addressVariants = await runAddressVariantFetch({
            db: sql,
            fetchImpl: feeSourceFetch,
            runId: run.id,
            stepId: step.id,
            institutionId: numericRunParam(params, ["institution_id"]) ?? null,
          });
        } catch (error) {
          console.error("Address variant fetch failed:", error);
        }
      }
      // Saved fee links the plain fetch never asked for (it asks for the remembered address
      // first), stored beside it for the current-copy check (#1881). Free; never fails the step.
      let savedLinks: RunSavedLinkFetchResult | null = null;
      if (run.runKind !== "dry_run") {
        try {
          savedLinks = await runSavedLinkFetch({
            db: sql,
            fetchImpl: feeSourceFetch,
            runId: run.id,
            stepId: step.id,
            deadline: fetchStepStartedAt + SAVED_LINK_BUDGET_MS,
            institutionId: numericRunParam(params, ["institution_id"]) ?? null,
          });
        } catch (error) {
          console.error("Saved link fetch failed:", error);
        }
      }
      // Pages live fees come from that nothing else fetches any more (their bank's address moved,
      // or one failure long ago stopped it), oldest first (#1200). Free; never fails the step.
      let liveSources: RunLiveSourceRefetchResult | null = null;
      if (run.runKind !== "dry_run") {
        try {
          liveSources = await runLiveSourceRefetch({
            db: sql,
            fetchImpl: feeSourceFetch,
            runId: run.id,
            stepId: step.id,
            institutionId: numericRunParam(params, ["institution_id"]) ?? null,
          });
        } catch (error) {
          console.error("Live source refetch failed:", error);
        }
      }
      return {
        status: "completed",
        summary: `Magellan fetched ${fetched.succeeded.toLocaleString()} new source documents from ${fetched.processed.toLocaleString()} selected institutions (${fetched.unchanged.toLocaleString()} unchanged, ${fetched.failed.toLocaleString()} failed, ${fetched.skipped.toLocaleString()} skipped)${liveSources && liveSources.unreachable.length > 0 ? `; ${liveSources.unreachable.length} live-fee pages unreachable 3 tries in a row, need rediscovery` : ""}.`,
        detail: {
          address_variants: addressVariants
            ? {
                selected: addressVariants.selected,
                tried: addressVariants.tried,
                recovered: addressVariants.recovered,
                failed: addressVariants.failed,
                results: addressVariants.results.slice(0, 10),
              }
            : null,
          saved_links: savedLinks
            ? {
                selected: savedLinks.selected,
                tried: savedLinks.tried,
                stored: savedLinks.stored,
                matched: savedLinks.matched,
                refused: savedLinks.refused,
                failed: savedLinks.failed,
                switch_live: savedLinks.live,
                results: savedLinks.results.slice(0, 10),
                would_fetch: savedLinks.wouldFetch,
              }
            : null,
          live_sources: liveSources
            ? {
                selected: liveSources.selected,
                tried: liveSources.tried,
                stored: liveSources.stored,
                matched: liveSources.matched,
                failed: liveSources.failed,
                moved: liveSources.moved,
                // Pages live fees cite that failed 3 tries in a row (a redirect elsewhere counts):
                // the bank's current page needs finding again. Their fees are not touched here.
                unreachable: liveSources.unreachable,
                switch_live: liveSources.live,
                results: liveSources.results.slice(0, 10),
                would_fetch: liveSources.wouldFetch,
              }
            : null,
          // The browser pass (#2830): launch_error is set when the browser could not start, which
          // agent health reads, so a broken browser shows instead of reading as 0 renders.
          browser: fetched.browser
            ? {
                selected: fetched.browser.selected,
                stored: fetched.browser.stored,
                failed: fetched.browser.failed,
                launch_error: fetched.browser.launchError,
              }
            : null,
          selected_institutions: fetched.selected,
          processed_institutions: fetched.processed,
          fetched_documents: fetched.succeeded,
          unchanged_documents: fetched.unchanged,
          reused_documents: fetched.reusedDocuments,
          companion_pages_status: fetched.companions?.status ?? null,
          companion_pages_fetched: fetched.companions?.fetched ?? 0,
          companion_pages_unchanged: fetched.companions?.unchanged ?? 0,
          companion_pages_failed: fetched.companions?.failed ?? 0,
          companion_pages_retired: fetched.companions?.review.retired.length ?? 0,
          companion_pages_renamed: fetched.companions?.review.renamed.length ?? 0,
          companion_pages_retired_samples: (fetched.companions?.review.retired ?? []).slice(0, 10).map((page) => ({
            companion_source_id: page.companionId,
            institution_id: page.institutionId,
            url: page.url,
          })),
          stored_documents: fetched.storedDocuments,
          vault: fetched.vault,
          failed_fetches: fetched.failed,
          skipped_fetches: fetched.skipped,
          fetched_bytes: fetched.bytes,
          fetch_limit: fetched.limit,
          dry_run: fetched.dryRun,
          recheck,
          outcomes: fetched.outcomes,
          learning_log: fetched.learning,
          sample_results: fetched.results.slice(0, 10).map((result) => ({
            institution_id: result.institutionId,
            outcome: result.outcome,
            final_url: result.finalUrl,
            status_code: result.statusCode,
            document_type: result.documentType,
            content_hash: result.contentHash,
            attempt_outcome: result.attemptOutcome,
            reason: result.reason,
          })),
        },
      };
    }
    case "discover-paid":
    case "read-paid":
    case "extract-paid":
    case "verify-paid": {
      const runner = step.stepKey === "discover-paid"
        ? runMagellanPaidFind
        : step.stepKey === "read-paid"
          ? runRosettaPaidRead
          : step.stepKey === "extract-paid"
            ? runKnoxPaidExtract
            : runDarwinAdjudicate;
      // Never pass `measure` or `releaseActs` from run params here: the tick classes verify-paid as
      // free from `verifyPaidMayCallProvider()` (the code switches alone), so a run-level override
      // would let it pay without the provider budget or stop (#1111).
      const paid = await runner({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["paid_limit"]),
        stateCode,
        db: tx,
      });
      const dollars = (paid.costMicrousd / 1_000_000).toFixed(2);
      const unknownCosts = paid.unknownCostResponses ?? 0;
      const costSummary = unknownCosts > 0
        ? `$${dollars} in known estimates; cost unavailable for ${unknownCosts.toLocaleString()} returned response${unknownCosts === 1 ? "" : "s"}`
        : `$${dollars}`;
      // A pass switched off because its verdicts could not act (#1111) says so.
      const skipped = paid.results.flatMap((entry) => (typeof entry.skipped === "string" ? [`${entry.pass}: ${entry.skipped}`] : []));
      return {
        status: "completed",
        summary: paid.budgetStopped && paid.processed === 0
          ? `Paid pass skipped: ${paid.budgetReason ?? "budget cap"}.`
          : paid.processed === 0 && skipped.length > 0
            ? `Paid pass skipped, $0 spent (${skipped.join("; ")}).`
            : `Paid pass: ${paid.succeeded.toLocaleString()} of ${paid.processed.toLocaleString()} succeeded for ${costSummary}${paid.budgetStopped ? `; then stopped: ${(paid.budgetReason ?? "a budget cap (which cap was not recorded)").replace(/\.$/, "")}` : ""}.`,
        detail: {
          selected: paid.selected,
          processed: paid.processed,
          succeeded: paid.succeeded,
          failed: paid.failed,
          budget_stopped: paid.budgetStopped,
          budget_reason: paid.budgetReason,
          cost_microusd: paid.costMicrousd,
          ...(paid.unknownCostResponses !== undefined ? { unknown_cost_responses: unknownCosts, known_cost_subtotal_microusd: paid.costMicrousd } : {}),
          dry_run: paid.dryRun,
          // Passes switched off because their verdicts could not act (#1111), each with its reason.
          ...(skipped.length > 0 ? { skipped_passes: skipped } : {}),
          sample_results: paid.results.slice(0, 10),
          // #2068: the lessons Knox's paid reads carried (`lessons_applied` lists the step's static ones).
          ...(paid.lessonsSent ? { lessons_sent: paid.lessonsSent } : {}),
          // Gap 4 (Nov 2): the paid and free reads of the texts just read, compared (`knox/two-read-agreement.ts`).
          ...(paid.twoReadAgreement ? { two_read_agreement: paid.twoReadAgreement } : {}),
          // Every work-list entry, which the 10-entry sample usually cuts (#1269).
          ...(step.stepKey === "discover-paid" ? { work_lists: workListLedger(paid.results) } : {}),
        },
      };
    }
    case "read": {
      const read = await runRosettaRead({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["read_limit", "limit", "size"]),
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      return {
        status: "completed",
        summary: `Rosetta read ${read.completed.toLocaleString()} text artifacts from ${read.processed.toLocaleString()} selected documents (${read.needsOcr.toLocaleString()} need OCR, ${read.failed.toLocaleString()} failed, ${read.empty.toLocaleString()} empty).`,
        detail: {
          selected_documents: read.selected,
          processed_documents: read.processed,
          text_artifacts: read.completed,
          empty_documents: read.empty,
          needs_ocr: read.needsOcr,
          failed_reads: read.failed,
          skipped_reads: read.skipped,
          skipped_known_failures: read.skippedKnownFailures,
          wrong_documents: read.wrongDocuments + read.triagedWrongDocuments,
          sent_back_to_magellan: read.sentBackToMagellan,
          read_from_vault: read.readFromVault,
          reread_documents: read.reread,
          table_rows: read.tableRows,
          ocr_read: read.ocrRead,
          js_fallback_read: read.jsFallbackRead,
          handed_to_magellan: read.handedToMagellan,
          deferred_scans: read.deferred,
          triaged_texts: read.triagedTexts,
          reopened_fee_pages: read.reopenedFeePages,
          reopened_bans_lifted: read.reopenedBansLifted,
          reopened_links_restored: read.reopenedLinksRestored,
          reopened_unreadable_pdfs: read.reopenedUnreadablePdfs,
          reopened_for_error_fixes: read.reopenedForErrorFixes,
          error_fix_reopen_error: read.errorFixReopenError ?? null,
          thin_copies_set_aside: read.thinCopiesSetAside,
          same_text_copies_kept: read.sameTextCopiesKept,
          same_text_copy_reopen: read.sameTextCopyReopen,
          text_survival_refreshed: read.textSurvivalRefreshed,
          texts_held_up: read.textsHeldUp,
          texts_lost_fees: read.textsLostFees,
          reader_escalations: read.readerEscalations,
          reader_escalations_used: read.readerEscalationsUsed,
          formats_backfilled: read.formatsBackfilled,
          document_kinds_backfilled: read.documentKindsBackfilled,
          layout_rechecked: read.layoutRechecked,
          layout_recheck_not_compared: read.layoutRecheckNotCompared,
          layout_recheck_text_changed: read.layoutRecheckTextChanged,
          layout_recheck_lost: read.layoutRecheckLost,
          layout_recheck_gained: read.layoutRecheckGained,
          layout_recheck_error: read.layoutRecheckError,
          reader_replayed: read.readerReplayed,
          reader_replay_text_changed: read.readerReplayTextChanged,
          outcomes: read.outcomes,
          learning_log: read.learning,
          read_chars: read.chars,
          read_limit: read.limit,
          dry_run: read.dryRun,
          sample_results: read.results.slice(0, 10).map((result) => ({
            source_document_id: result.sourceDocumentId,
            institution_id: result.institutionId,
            institution_name: result.institutionName,
            status: result.status,
            source_url: result.sourceUrl,
            document_type: result.documentType,
            content_type: result.contentType,
            char_count: result.charCount,
            attempt_outcome: result.attemptOutcome,
            format: result.format,
            error: result.error,
          })),
        },
      };
    }
    case "extract": {
      const extraction = await runKnoxExtract({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["extract_limit", "limit", "size"]),
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
        db: tx,
        // Gap 10: backlog reads start only while the step's priced time holds them.
        stepBudgetMs: expectedStepMs("extract", typeof run.params?.source === "string" ? run.params.source : null),
      });
      // Lines promoted from held that today's rules no longer file the same go back on hold.
      const promotionRecheck = await recheckPromotedRows(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // Lines older rules held as unclassified get today's rules too.
      const heldRecheck = await recheckHeldRows(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Held lines whose name a person labelled, or the live store settles across banks, go to
      // Darwin under that category (#1102).
      const nameFile = await fileHeldByName(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Lines held because the self-check could not trace them get today's self-check too.
      const untracedRecheck = await recheckUntracedRows(tx, {
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Untraced lines the re-check has failed under 3+ rules versions go to Rosetta as possible
      // reading errors (#1102): one learning-store row per text, read by Rosetta's next reader version.
      const untracedReadError = await reportUntracedToRosetta(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Lines a re-read retired that the current text still prints the same way go back to Darwin.
      // Not scoped to the run's lane: the paid-reader rows are few (43 on 9 Oct), and a lane
      // reaches its own banks' rows only when that state comes round.
      const supersededRecheck = await recheckSupersededRows(tx, {
        dryRun: run.runKind === "dry_run",
      });
      // Free-pass rows a re-read retired before #1147 (1,626 on 12 Oct), 200 a pass (#1093 step 2).
      const supersededFreeRecheck = await recheckSupersededRows(tx, {
        dryRun: run.runKind === "dry_run",
        source: "free",
      });
      // Retired rows today's free team reads under a new category, and taken-over rows with a stale
      // category flag (#1093; James switched it on Oct 15). A state lane re-files only its state's
      // rows and a direct run only its bank's: unscoped, every lane read all banks' rows, which took
      // zero-document extracts from 7 s to 53 s. Switched off, a lane skips the read-only sample.
      const supersededRefile = await refileSupersededRows(tx, {
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
        // A state lane only (a state and no institution): a direct run for one bank carries its
        // state too, and still reads the sample, which is the evidence for turning the pass on.
        skipSample: Boolean(stateCode) && numericRunParam(params, ["institution_id"]) == null,
      });
      // Held percentage fees in categories that publish rates go to Darwin as rate fees.
      const rateRecheck = await recheckHeldRates(tx, {
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Rates promoted before #1055 still carry the held 0.5 placeholder; each scores its own line.
      const rateRescore = await rescorePromotedRates(tx, {
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // Held range lines with no category that are deposit or loan rate bands, set aside as not fees
      // (#1102). Switch off: counted only, nothing written.
      const rangeBands = await setAsideRangeBands(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Held unclassified lines the held-name rules would send to Darwin (#1102). Switch off: read only.
      const heldNamePreview = await previewHeldNameRules(tx, { institutionId: numericRunParam(params, ["institution_id"]), stateCode });
      // Darwin's re-read requests for fee names it could not name (#1511): each line read again with
      // today's rules, once per rules version. Switch off: a one-bank run counts and reads a sample
      // read only (one event); a state or all-bank lane skips it (no index on the request kind).
      const rereadFeedback = await consumeRereadRequests(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
        skipSample: numericRunParam(params, ["institution_id"]) == null,
      });
      // #1911: live fees read before Knox's ancillary ownership keep a NULL product; their own
      // single-product document's fee block gives it back. On since 2026-10-31 (KNOX_ANCILLARY_OWNER_CORRECT_LIVE
      // off, 0 or false rolls it back to counted only).
      const ancillaryOwner = await correctAncillaryOwners(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // #1912: live monthly or minimum balance fees read before v126 keep a NULL account; the account
      // their own sentence names as subject gives it back. Switch off (KNOX_ACCOUNT_SUBJECT_CORRECT_LIVE): counted only.
      const accountSubject = await correctAccountSubjects(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      // Gap 4 (Nov 2): texts both the free and the paid reader read, compared by category and amount;
      // a disagreement waiting for Darwin is held. Switch off (KNOX_TWO_READ_AGREEMENT_LIVE): report only.
      const twoReadAgreement = await checkTwoReadAgreement(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
      });
      const rereadNote = rereadFeedback.pending > 0
        ? ` Darwin's re-read requests: ${rereadFeedback.pending.toLocaleString()} pending, ${rereadFeedback.read.toLocaleString()} read with today's rules (${rereadFeedback.live && !rereadFeedback.dryRun ? `${rereadFeedback.resolved.toLocaleString()} settled, ${rereadFeedback.renamed.length.toLocaleString()} renamed, ${rereadFeedback.sentToDarwin.length.toLocaleString()} sent to Darwin` : "switch off: nothing written"}).`
        : "";
      // Every 500 settled reads: the batch's error rate and its misses, written for learning.
      const batchReview = await reviewKnoxBatches(tx, { runId: run.id, dryRun: run.runKind === "dry_run" });
      const batchNote = batchReview.batches
        .map((batch) => ` Batch review of reads ${batch.firstFeeRawId}-${batch.lastFeeRawId}: ${batch.errorRate == null ? "none judged" : `${(batch.errorRate * 100).toFixed(1)}% wrong`} (${batch.darwinRejected} rejected by Darwin, ${batch.takenDown} taken down, of ${batch.judged} judged).`)
        .join("");
      return {
        status: "completed",
        summary: `Knox extracted ${extraction.insertedFees.toLocaleString()} raw fee observations and ${extraction.freeFees.toLocaleString()} free fees from ${extraction.processedDocuments.toLocaleString()} Rosetta text artifacts (${extraction.extractedFees.toLocaleString()} candidates, ${extraction.skippedFees.toLocaleString()} skipped). Re-read ${heldRecheck.checked.toLocaleString()} held lines with today's rules: ${heldRecheck.promoted.toLocaleString()} categorized and sent to Darwin, ${heldRecheck.setAside.toLocaleString()} set aside (kept, logged), ${promotionRecheck.withdrawn.toLocaleString()} earlier promotions put back on hold. Filed ${nameFile.filed.toLocaleString()} held lines by their name (${nameFile.bySource.label.toLocaleString()} labelled, ${nameFile.bySource.store.toLocaleString()} settled across banks) and ${nameFile.dryRun ? "would send them" : "sent them"} to Darwin, of ${nameFile.checked.toLocaleString()} a name decision covers. Re-traced ${untracedRecheck.checked.toLocaleString()} untraced held lines: ${untracedRecheck.promoted.toLocaleString()} sent to Darwin.${untracedReadErrorNote(untracedReadError)} Re-read ${supersededRecheck.checked.toLocaleString()} lines a re-read retired: ${supersededRecheck.promoted.toLocaleString()} ${supersededRecheck.live ? "sent to Darwin" : "would go to Darwin (dry read)"}, ${supersededRecheck.liveTwin.toLocaleString()} kept back for a live twin. Re-read ${supersededFreeRecheck.checked.toLocaleString()} free lines a re-read retired: ${supersededFreeRecheck.promoted.toLocaleString()} ${supersededFreeRecheck.live ? "sent to Darwin" : "would go to Darwin (dry read)"}, ${supersededFreeRecheck.liveTwin.toLocaleString()} kept back for a live twin, ${supersededFreeRecheck.notRead.toLocaleString()} not read the same way today. Re-file of retired lines under today's category (${supersededRefile.mode === "live" ? "live" : supersededRefile.mode === "dry_run" ? "dry run, nothing written" : supersededRefile.mode === "skipped" ? "switch off: not sampled in a state lane" : "switch off: a read-only sample, nothing written"}): ${supersededRefile.candidates.toLocaleString()} candidates at ${supersededRefile.candidateInstitutions.toLocaleString()} banks (${supersededRefile.candidatesDarwinDecided.toLocaleString()} already judged by Darwin, left retired); of ${supersededRefile.checked.toLocaleString()} read, ${supersededRefile.refiled.toLocaleString()} ${supersededRefile.dryRun ? "would go" : "sent"} to Darwin under today's category, ${supersededRefile.liveTwin.toLocaleString()} kept back for a live twin, ${supersededRefile.notRead.toLocaleString()} not read today; ${supersededRefile.staleHintRows.toLocaleString()} taken-over rows with a stale category flag${supersededRefile.dryRun ? "" : ` (${supersededRefile.staleHintRepaired.toLocaleString()} repaired)`}. Re-read ${rateRecheck.checked.toLocaleString()} held percentage fees: ${rateRecheck.promoted.toLocaleString()} sent to Darwin as rates.${rateRescore.checked > 0 ? ` Re-scored ${rateRescore.rescored.toLocaleString()} promoted rates still at the held 0.5 placeholder${rateRescore.dryRun ? " (dry run, nothing written)" : ` (${rateRescore.verifiedRescored.toLocaleString()} verified copies)`}.` : ""} Held range lines with no category (${rangeBands.live ? "" : "switch off, "}${rangeBands.dryRun ? "nothing written" : "live"}): ${rangeBands.candidates.toLocaleString()} in this lane read as deposit or loan rate bands; ${rangeBands.bands.toLocaleString()} of the ${rangeBands.checked.toLocaleString()} read this step (at most ${RANGE_BAND_LIMIT.toLocaleString()} a step) are bands at ${rangeBands.institutions.toLocaleString()} banks${rangeBands.dryRun ? " and would be set aside as not fees" : `, ${rangeBands.setAside.toLocaleString()} set aside as not fees`}.${heldNamePreview.live ? "" : ` Held-name rules (switch off, read only): ${heldNamePreview.passChecks.toLocaleString()} held lines would go to Darwin and pass its category and source checks, at ${heldNamePreview.institutions.toLocaleString()} banks (${heldNamePreview.wouldRelease.toLocaleString()} read under them, of ${heldNamePreview.candidates.toLocaleString()} candidates).`}${rereadNote}${ancillaryOwnerCorrectNote(ancillaryOwner)}${accountSubjectCorrectNote(accountSubject)}${twoReadAgreementNote(twoReadAgreement)}${extraction.rereadBacklog && rereadBacklogSummary(extraction.rereadBacklog) ? ` ${rereadBacklogSummary(extraction.rereadBacklog)}` : ""}${batchNote}`,
        detail: {
          held_recheck: heldRecheck,
          held_name_file: nameFile,
          untraced_recheck: untracedRecheck,
          untraced_read_error: untracedReadError,
          superseded_recheck: supersededRecheck,
          superseded_free_recheck: supersededFreeRecheck,
          superseded_refile: supersededRefile,
          promotion_recheck: promotionRecheck,
          held_rate_recheck: rateRecheck,
          promoted_rate_rescore: rateRescore,
          range_band_set_aside: rangeBands,
          held_name_preview: heldNamePreview,
          reread_feedback: rereadFeedbackDetail(rereadFeedback),
          ancillary_owner_correct: ancillaryOwnerCorrectDetail(ancillaryOwner),
          account_subject_correct: accountSubjectCorrectDetail(accountSubject),
          two_read_agreement: twoReadAgreementDetail(twoReadAgreement),
          batch_review: batchReview,
          selected_text_artifacts: extraction.selectedDocuments,
          processed_text_artifacts: extraction.processedDocuments,
          extracted_fee_candidates: extraction.extractedFees,
          inserted_raw_fee_observations: extraction.insertedFees,
          inserted_free_fees: extraction.freeFees,
          skipped_fee_candidates: extraction.skippedFees,
          held_for_review: extraction.heldForReview,
          // v68: priced lines no rule names that were neither read nor held, by reason.
          dropped_priced_lines: extraction.droppedLines,
          // #2070: discontinued account rows flagged before the read; off, removed is 0 and the flag is the dry run.
          discontinued_rows_flagged: extraction.discontinuedRows ?? { flagged: 0, documents: 0, removed: 0, live: false },
          replaced_older_rows: extraction.retiredOlderRows,
          retired_older_copy_rows: extraction.retiredOlderCopyRows,
          // Gap 10 (Nov 2): the re-read backlog's scoped size and this step's share; off, counted only.
          reread_backlog: extraction.rereadBacklog ?? null,
          outcomes: extraction.outcomes,
          learning_log: extraction.learning,
          lessons_loaded: extraction.lessonsLoaded,
          lesson_refiles: extraction.lessonRefiles,
          // All-time tally, not this step's new rows: every finding the lessons read, by kind and verdict.
          hand_findings_read_all_time: extraction.handFindingsRead ?? {},
          hand_findings_read_failed: extraction.handFindingsReadFailed === true,
          takedown_lessons_loaded: extraction.takedownLessonsLoaded,
          takedown_holds: extraction.takedownHolds,
          takedown_lessons_unknown: extraction.takedownLessonsUnknown ?? {},
          takedown_guard_declines: extraction.takedownGuardDeclines ?? {},
          // #2062: the lessons behind their own switches; off, the matches are the live dry run.
          audience_lessons_loaded: extraction.audienceLessonsLoaded ?? 0,
          audience_lesson_matches: extraction.audienceLessonMatches ?? {},
          audience_lessons_live: extraction.audienceLessonsLive === true,
          audience_lessons_read_failed: extraction.audienceLessonsReadFailed === true,
          read_lessons_loaded: extraction.readLessonsLoaded ?? {},
          read_lesson_matches: extraction.readLessonMatches ?? {},
          read_lessons_live: extraction.readLessonsLive === true,
          read_lessons_read_failed: extraction.readLessonsReadFailed === true,
          read_lessons_gone: extraction.readLessonsGone ?? {},
          read_lessons_paid_returned: extraction.readLessonsPaidReturned ?? {},
          // Gap 11: role lessons with a machine part, run on every free read; off, `fired` is the dry run.
          free_path_lessons: extraction.freePathLessons,
          calibration_groups: extraction.calibrationGroups,
          calibrated_below_publish_floor: extraction.calibratedBelowPublishFloor,
          layouts: Object.fromEntries(Object.entries(extraction.layouts).slice(0, 12)),
          extract_limit: extraction.limit,
          dry_run: extraction.dryRun,
          institution_results: institutionResults(
            "extract",
            extraction.results.map((result) => ({
              institution_id: result.institutionId,
              inserted: result.inserted,
              free_inserted: result.freeInserted,
              held_inserted: result.heldInserted,
            })),
          ),
          sample_results: extraction.results.slice(0, 10).map((result) => ({
            document_text_id: result.documentTextId,
            source_document_id: result.sourceDocumentId,
            institution_id: result.institutionId,
            source_url: result.sourceUrl,
            extracted: result.extracted,
            inserted: result.inserted,
            free_inserted: result.freeInserted,
            held_inserted: result.heldInserted,
            skipped: result.skipped,
            sample_candidates: result.candidates.slice(0, 5).map((candidate) => ({
              fee_name: candidate.feeName,
              amount: candidate.amount,
              frequency: candidate.frequency,
              canonical_hint: candidate.canonicalHint,
              confidence: candidate.confidence,
            })),
          })),
        },
      };
    }
    case "classify":
    case "verify": {
      const verification = await runDarwinVerify({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["verify_limit", "classify_limit", "limit", "size"]),
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
        db: tx,
      });
      const recheck = verifiedRecheckReceipt(verification.recheck, {
        dryRun: run.runKind === "dry_run", learning: verification.learning, runId: run.id, stepId: step.id,
      });
      // Held fees get a way out: each is judged against the bank's schedule.
      const release = await runDarwinReleaseHeld({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        stateCode,
        db: tx,
      });
      // Pipeline wiring audit gap 2 (Nov 2): the oldest range and peer holds are sent back to the
      // bank's page (a fresh fetch for a stale copy, else Knox's free re-read of the current copy;
      // hold-source-reread.ts). A report only while HOLD_SOURCE_REREAD_LIVE is off or on a dry run.
      const holdReread = await runHoldSourceReread(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const holdRereadNote = holdReread.selected > 0
        ? ` Hold source re-read: ${holdReread.selected.toLocaleString()} oldest range/peer hold(s), ${(holdReread.routes.refetch ?? 0).toLocaleString()} on a stale copy, ${(holdReread.routes.reread ?? 0).toLocaleString()} on a current copy, ${(holdReread.routes.no_text ?? 0).toLocaleString()} with no text (${holdReread.live && !holdReread.dryRun ? `${holdReread.refetchRequested.toLocaleString()} page(s) sent for a fresh fetch, ${holdReread.handedBack.toLocaleString()} handed back to verify, ${holdReread.replaced.length.toLocaleString()} replaced, ${holdReread.archived.length.toLocaleString()} archived` : holdReread.dryRun ? "dry run: nothing written" : "switch off: nothing written"}).`
        : "";
      // Fees the v17 review passed while the release did not act: released after today's free holds
      // under their own switch (DARWIN_RECORDED_RELEASE_ACTS), after a ledger dry run; off, a count only.
      const recordedRelease = await releaseRecordedPasses(tx, { runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run" });
      // A "returned check" Hamilton took off NSF beside the schedule's own NSF fee is filed as an RDI.
      const scheduleRefile = await runDarwinScheduleRefile({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        db: tx,
      });
      // #1115: a $0 held as conditional is a duplicate of a priced twin, free on the bank's own
      // schedule, or rejected for Knox's next read.
      const conditionalZero = await runDarwinConditionalZeroResolve({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        db: tx,
      });
      // #1443: Darwin re-reads a share of live fees' names each step against the narrow live twin
      // of the cut-off name hold (live-fragment-check.ts); a report only while its switch is off.
      const liveFragments = await recheckLiveFragmentNames(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // The whole live table in one read, on request (`fragment_full_count: true`), for the dry-run count.
      const liveFragmentsFull = params.fragment_full_count === true || params.fragment_full_count === "true"
        ? await countLiveFragmentNames(tx)
        : null;
      // #1456: Darwin re-reads a share of live fees' names each step for an hourly price
      // (hourly-frequency-check.ts); a report only while its switch is off.
      const hourly = await recheckHourlyFrequencies(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // The whole live table in one read, on request (`hourly_full_count: true`), for the dry-run count.
      const hourlyFull = params.hourly_full_count === true || params.hourly_full_count === "true"
        ? await countHourlyFees(tx)
        : null;
      // #2248: a live flat fee whose own stored line prices it by the page, document, image,
      // statement or part of an hour takes that unit (own-unit-check.ts); a count only on a dry run
      // (OWN_UNIT_REFILE_LIVE, on since 2026-11-02; blank part-hour fees keep their own switch, off).
      const ownUnit = await recheckOwnUnits(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // The whole live table in one read, on request (`own_unit_full_count: true`), for the dry-run count.
      const ownUnitFull = params.own_unit_full_count === true || params.own_unit_full_count === "true"
        ? await countOwnUnitFees(tx)
        : null;
      // Oct 30: a live monthly maintenance fee stored per item is taken down when its own line prices
      // it per item, else set to its line's period or blank (maintenance-frequency-check.ts); a count
      // only when MAINTENANCE_FREQUENCY_ACTS is turned off or on a dry run (it is on since 2026-11-02).
      const maintenanceFrequency = await recheckMaintenanceFrequencies(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // Inst 608: a live monthly or minimum balance fee filed under the account above a numbered
      // heading ("360 Checking") takes that nearer account (account-owner-check.ts); a count only
      // on a dry run (ACCOUNT_OWNER_REFILE_LIVE, on since 2026-11-02).
      const accountOwner = await recheckAccountOwners(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // The whole live table in one read, on request (`account_owner_full_count: true`), for the dry-run count.
      const accountOwnerFull = params.account_owner_full_count === true || params.account_owner_full_count === "true"
        ? await countAccountOwners(tx)
        : null;
      // #1442: Darwin re-reads a share of live fees' source document addresses each step for a
      // brokerage, wealth, loan, card or rate page (non-deposit-document-check.ts); a report only
      // while its switch is off.
      const nonDeposit = await recheckNonDepositDocuments(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // #1915: a live fee from a schedule not in effect yet waits for its date; on that date it is
      // live again and the older edition's line comes down (edition-effective-check.ts).
      const editions = await recheckScheduleEditions(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // T1: what an edition line past a page's menu would add while EDITION_LATE_HEADING_LIVE is off.
      const lateEditionNote = editions.lateHeadingWouldHold > 0
        ? ` Edition lines past the menu (switch off, nothing written): ${editions.lateHeadingWouldHold.toLocaleString()} more live fee(s) would come down.`
        : "";
      const datedEditions = editions.datedTakeovers ?? 0;
      const editionNote = lateEditionNote + (editions.holds + editions.restores + editions.takeovers + datedEditions > 0
        ? ` Schedule editions: ${editions.holds.toLocaleString()} live fee(s) from schedules not in effect yet, ${editions.restores.toLocaleString()} now in effect, ${(editions.takeovers + datedEditions).toLocaleString()} older-edition line(s), ${datedEditions.toLocaleString()} of them by a later dated edition (${editions.live && !editions.dryRun ? `${editions.held.length.toLocaleString()} held, ${editions.restored.length.toLocaleString()} restored, ${editions.retired.length.toLocaleString()} retired` : "dry run or switch off: nothing written"}).`
        : "");
      // #1909: fees read from a bank's Spanish copy of a schedule whose English line is live
      // (translated-copy-check.ts); a report only on a dry run or with its switch off.
      const translatedCopy = await recheckTranslatedCopies(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // #1910: a product page's fee that repeats a live schedule line at the same price
      // (product-page-repeat-check.ts); a report only on a dry run or with its switch off.
      const productPageRepeat = await recheckProductPageRepeats(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const productPageRepeatNote = productPageRepeat.matched > 0
        ? ` Product-page repeat re-check: ${productPageRepeat.matched.toLocaleString()} of ${productPageRepeat.checked.toLocaleString()} live product-page fee(s) repeat a live schedule line at the same price (${productPageRepeat.live && !productPageRepeat.dryRun ? `${productPageRepeat.flagged.toLocaleString()} flagged, ${productPageRepeat.takenDown.length.toLocaleString()} archived` : productPageRepeat.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1513: a live fee whose own line Knox's re-read files under another category
      // (reread-category-check.ts); a report only on a dry run or with its switch off.
      const rereadCategory = await recheckRereadCategories(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const rereadCategoryNote = rereadCategory.matched > 0
        ? ` Re-read category re-check: ${rereadCategory.matched.toLocaleString()} of ${rereadCategory.checked.toLocaleString()} live fee(s) are read on their own line under another category (${rereadCategory.live && !rereadCategory.dryRun ? `${rereadCategory.flagged.toLocaleString()} flagged, ${rereadCategory.refiled.length.toLocaleString()} re-filed, ${rereadCategory.takenDown.length.toLocaleString()} archived` : rereadCategory.dryRun ? "dry run: would move, nothing written" : "switch off: would move, nothing written"}).`
        : "";
      // #1912: a live fee whose own line Knox's re-read names better (repaired glyphs, a wire's
      // channel) takes that name (hamilton/live-name-refresh.ts); a report only on a dry run or with
      // LIVE_NAME_REFRESH_LIVE set to false, 0 or off (on by default since 2026-10-31, #2072).
      const liveNameRefresh = await refreshLiveFeeNames(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const liveNameRefreshNote = liveNameRefresh.matched > 0
        ? ` Live name refresh: ${liveNameRefresh.matched.toLocaleString()} of ${liveNameRefresh.checked.toLocaleString()} live fee(s) take their re-read's repaired name, ${liveNameRefresh.wouldRefile.toLocaleString()} then failed by the category guard (${liveNameRefresh.live && !liveNameRefresh.dryRun ? `${liveNameRefresh.renamed.length.toLocaleString()} renamed` : liveNameRefresh.dryRun ? "dry run: would rename, nothing written" : "switch off: would rename, nothing written"}).`
        : "";
      // #1673: a same-line copy the v1 restore brought back beside its older line's live replacement
      // (same-line-replacement-check.ts); a report only on a dry run or with its switch off.
      const sameLineReplacement = await recheckSameLineReplacements(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const sameLineReplacementNote = sameLineReplacement.matched > 0
        ? ` Same-line replacement re-check: ${sameLineReplacement.matched.toLocaleString()} of ${sameLineReplacement.checked.toLocaleString()} restored same-line copies sit beside their older line's live replacement (${sameLineReplacement.live && !sameLineReplacement.dryRun ? `${sameLineReplacement.flagged.toLocaleString()} flagged, ${sameLineReplacement.takenDown.length.toLocaleString()} archived` : sameLineReplacement.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1876: a live fee that is a second read of another live fee's printed line
      // (same-line-read-check.ts); a report only on a dry run or with its switch off.
      const sameLineRead = await recheckSameLineReads(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const sameLineReadNote = sameLineRead.matched > 0
        ? ` Same-line read re-check: ${sameLineRead.matched.toLocaleString()} live fee(s) at ${sameLineRead.institutions.toLocaleString()} institution(s) are a second read of one printed line (${sameLineRead.live && !sameLineRead.dryRun ? `${sameLineRead.flagged.toLocaleString()} flagged, ${sameLineRead.takenDown.length.toLocaleString()} archived` : sameLineRead.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // One printed line live twice under two products (product-split-check.ts); a report only on a
      // dry run or with its switch off (PRODUCT_SPLIT_MERGE_LIVE).
      const productSplit = await recheckProductSplits(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const productSplitNote = productSplit.matched > 0
        ? ` Product split re-check: ${productSplit.matched.toLocaleString()} live fee(s) at ${productSplit.institutions.toLocaleString()} institution(s) repeat one printed line under another product (${productSplit.live && !productSplit.dryRun ? `${productSplit.flagged.toLocaleString()} flagged, ${productSplit.takenDown.length.toLocaleString()} archived` : productSplit.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // One printed line live twice under two categories, the earlier read not yet superseded
      // (reread-category-move-check.ts); a report only on a dry run or with its switch off
      // (REREAD_CATEGORY_MOVE_LIVE).
      const rereadCategoryMove = await recheckRereadCategoryMoves(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const rereadCategoryMoveNote = rereadCategoryMove.matched > 0
        ? ` Re-read category move re-check: ${rereadCategoryMove.matched.toLocaleString()} live fee(s) at ${rereadCategoryMove.institutions.toLocaleString()} institution(s) are an earlier read of a line a later read files under another category (${rereadCategoryMove.live && !rereadCategoryMove.dryRun ? `${rereadCategoryMove.flagged.toLocaleString()} flagged, ${rereadCategoryMove.takenDown.length.toLocaleString()} archived` : rereadCategoryMove.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #2022: fees read from a Canadian bank's document (canadian-document-check.ts), at most hourly.
      const canadianDocument = await recheckCanadianDocuments(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // #1026, #1455 class (Nov 3): fees read from a document whose address calls it old or archived
      // (old-labelled-document-check.ts), at most hourly; a report only on a dry run or with its
      // switch off (OLD_LABELLED_DOCUMENT_TAKEDOWN_LIVE).
      const oldLabelledDocument = await recheckOldLabelledDocuments(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const oldLabelledDocumentNote = oldLabelledDocument.matched > 0
        ? ` Old-labelled document re-check: ${oldLabelledDocument.matched.toLocaleString()} live fee(s) on ${oldLabelledDocument.documents.toLocaleString()} document(s) labelled old or archived that the bank's current link does not state (${oldLabelledDocument.live && !oldLabelledDocument.dryRun ? `${oldLabelledDocument.flagged.toLocaleString()} flagged, ${oldLabelledDocument.takenDown.length.toLocaleString()} archived` : oldLabelledDocument.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1905: live late fees that are a late charge's cap or floor (late-charge-bound-check.ts);
      // a report only on a dry run or with its switch off.
      const lateChargeBound = await recheckLateChargeBounds(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const lateChargeBoundNote = lateChargeBound.matched > 0
        ? ` Late charge bound re-check: ${lateChargeBound.matched.toLocaleString()} live late fee(s) at ${lateChargeBound.institutions.toLocaleString()} institution(s) are a late charge's cap or floor (${lateChargeBound.live && !lateChargeBound.dryRun ? `${lateChargeBound.flagged.toLocaleString()} flagged, ${lateChargeBound.takenDown.length.toLocaleString()} archived` : lateChargeBound.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1615: live flat fees that are a percentage charge's floor (rate-floor-check.ts); a report
      // only on a dry run or with its switch off (RATE_FLOOR_TAKEDOWN_LIVE).
      const rateFloor = await recheckRateFloors(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const rateFloorNote = rateFloor.matched > 0
        ? ` Rate floor re-check: ${rateFloor.matched.toLocaleString()} live flat fee(s) at ${rateFloor.institutions.toLocaleString()} institution(s) are a percentage charge's floor, ${rateFloor.rateTwinLive.toLocaleString()} beside the live rate fee (${rateFloor.live && !rateFloor.dryRun ? `${rateFloor.flagged.toLocaleString()} flagged, ${rateFloor.takenDown.length.toLocaleString()} archived` : rateFloor.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // Hamilton proof run (Oct 30): live fees priced after a "no ... fees" sentence (no-fee-sentence-check.ts);
      // a report only on a dry run or with its switch off (NO_FEE_SENTENCE_TAKEDOWN_LIVE).
      const noFeeSentence = await recheckNoFeeSentences(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const noFeeSentenceNote = noFeeSentence.matched > 0
        ? ` No-fee sentence re-check: ${noFeeSentence.matched.toLocaleString()} live fee(s) at ${noFeeSentence.institutions.toLocaleString()} institution(s) are priced after a "no ... fees" sentence (${noFeeSentence.live && !noFeeSentence.dryRun ? `${noFeeSentence.flagged.toLocaleString()} flagged, ${noFeeSentence.takenDown.length.toLocaleString()} archived` : noFeeSentence.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #2854: live fees that are a loan's payment example (loan-payment-example-check.ts); a report
      // only on a dry run or with its switch off (DARWIN_LOAN_PAYMENT_EXAMPLE_TAKEDOWN_LIVE).
      const loanPaymentExample = await recheckLoanPaymentExamples(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const loanPaymentExampleNote = loanPaymentExample.matched > 0
        ? ` Loan payment example re-check: ${loanPaymentExample.matched.toLocaleString()} live fee(s) at ${loanPaymentExample.institutions.toLocaleString()} institution(s) are a loan's payment example, not a charge (${loanPaymentExample.live && !loanPaymentExample.dryRun ? `${loanPaymentExample.flagged.toLocaleString()} flagged, ${loanPaymentExample.takenDown.length.toLocaleString()} archived` : loanPaymentExample.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // Prod sample (Nov 2): live fees that are a worked example's figure (worked-example-check.ts); a
      // report only on a dry run or with its switch off (DARWIN_WORKED_EXAMPLE_TAKEDOWN_LIVE).
      const workedExample = await recheckWorkedExamples(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const workedExampleNote = workedExample.matched > 0
        ? ` Worked example re-check: ${workedExample.matched.toLocaleString()} live fee(s) at ${workedExample.institutions.toLocaleString()} institution(s) are a worked example's figure, not a charge (${workedExample.live && !workedExample.dryRun ? `${workedExample.flagged.toLocaleString()} flagged, ${workedExample.takenDown.length.toLocaleString()} archived` : workedExample.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // Hamilton proof run (Oct 30): live overdraft fees whose own line is the overdraft transfer
      // (od-transfer-refile-check.ts); a report only on a dry run or with its switch off (OD_TRANSFER_REFILE_LIVE).
      const odTransfer = await recheckOdTransfers(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const odTransferNote = odTransfer.matched > 0
        ? ` Overdraft transfer re-check: ${odTransfer.matched.toLocaleString()} live overdraft fee(s) at ${odTransfer.institutions.toLocaleString()} institution(s) are the overdraft protection transfer their own line reads (${odTransfer.live && !odTransfer.dryRun ? `${odTransfer.flagged.toLocaleString()} flagged, ${odTransfer.refiled.length.toLocaleString()} re-filed` : odTransfer.dryRun ? "dry run: would re-file, nothing written" : "switch off: would re-file, nothing written"}).`
        : "";
      // Knox v150: live bare "Overdraft Protection" transfer fees whose schedule makes them the overdraft
      // item fee (protection-item-refile-check.ts); a report only on a dry run or with its switch off (PROTECTION_ITEM_REFILE_LIVE).
      const protectionItem = await recheckProtectionItems(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const protectionItemNote = protectionItem.matched > 0
        ? ` Protection item re-check: ${protectionItem.matched.toLocaleString()} live overdraft protection transfer fee(s) at ${protectionItem.institutions.toLocaleString()} institution(s) are the overdraft item fee their schedule reads (${protectionItem.live && !protectionItem.dryRun ? `${protectionItem.flagged.toLocaleString()} flagged, ${protectionItem.refiled.length.toLocaleString()} re-filed` : protectionItem.dryRun ? "dry run: would re-file, nothing written" : "switch off: would re-file, nothing written"}).`
        : "";
      // Knox v144: live NSF fees whose name prices a bounced loan, mortgage or lease payment
      // (loan-payment-nsf-refile-check.ts); a report only on a dry run or with its switch off (LOAN_PAYMENT_NSF_REFILE_LIVE).
      const loanPaymentNsf = await recheckLoanPaymentNsf(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const loanPaymentNsfNote = loanPaymentNsf.matched > 0
        ? ` Loan payment NSF re-check: ${loanPaymentNsf.matched.toLocaleString()} live NSF fee(s) at ${loanPaymentNsf.institutions.toLocaleString()} institution(s) price a bounced loan payment, the loan's servicing fee: ${(loanPaymentNsf.outcomes.refile ?? 0).toLocaleString()} to re-file, ${(loanPaymentNsf.outcomes.twin ?? 0).toLocaleString()} twin(s) of a live other lending fee to take down (${loanPaymentNsf.live && !loanPaymentNsf.dryRun ? `${loanPaymentNsf.flagged.toLocaleString()} flagged, ${loanPaymentNsf.refiled.length.toLocaleString()} re-filed, ${loanPaymentNsf.takenDown.length.toLocaleString()} taken down` : loanPaymentNsf.dryRun ? "dry run: would act, nothing written" : "switch off: would act, nothing written"}).`
        : "";
      // #1912: live international wire fees whose own line states no direction, or another one
      // (international-direction-check.ts); on since 2026-11-02 (INTERNATIONAL_DIRECTION_TAKEDOWN_LIVE),
      // a report only on a dry run.
      const internationalDirection = await recheckInternationalDirections(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const internationalDirectionNote = internationalDirection.matched > 0
        ? ` International wire direction re-check: ${internationalDirection.matched.toLocaleString()} live international wire fee(s) at ${internationalDirection.institutions.toLocaleString()} institution(s) fail the direction review, ${internationalDirection.unproven.toLocaleString()} unproven left live (${internationalDirection.live && !internationalDirection.dryRun ? `${internationalDirection.flagged.toLocaleString()} flagged, ${internationalDirection.takenDown.length.toLocaleString()} archived` : internationalDirection.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1882: live $0 overdraft and NSF fees that are one band of a priced fee, or the next
      // column's free word (banded-zero-check.ts); a report only on a dry run or with its switch off
      // (BANDED_ZERO_TAKEDOWN_LIVE).
      const bandedZero = await recheckBandedZeros(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const bandedZeroNote = bandedZero.matched > 0
        ? ` Banded $0 re-check: ${bandedZero.matched.toLocaleString()} of ${bandedZero.checked.toLocaleString()} live $0 overdraft or NSF fee(s) at ${bandedZero.institutions.toLocaleString()} institution(s) are not the fee's price (${bandedZero.live && !bandedZero.dryRun ? `${bandedZero.flagged.toLocaleString()} flagged, ${bandedZero.takenDown.length.toLocaleString()} archived` : bandedZero.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1110: live fees priced in tiers whose live name lost its tier's condition, or whose other tiers
      // are not live (tier-completeness-check.ts); a report only on a dry run or with its switch off
      // (TIER_COMPLETENESS_TAKEDOWN_LIVE, off).
      const tierCompleteness = await recheckTierCompleteness(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const tierCompletenessNote = tierCompleteness.matched > 0
        ? ` Tier completeness re-check: ${tierCompleteness.matched.toLocaleString()} of ${tierCompleteness.tiered.toLocaleString()} live tier fee(s) at ${tierCompleteness.institutions.toLocaleString()} institution(s) are unscoped or one tier short (${tierCompleteness.live && !tierCompleteness.dryRun ? `${tierCompleteness.flagged.toLocaleString()} flagged, ${tierCompleteness.takenDown.length.toLocaleString()} archived` : tierCompleteness.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1397: live $0 fees that are one item in one named account's list of benefits
      // (account-benefit-zero-check.ts); a report only on a dry run or with its switch off
      // (DARWIN_ACCOUNT_BENEFIT_ZERO_LIVE, off by default).
      const accountBenefitZero = await recheckAccountBenefitZeros(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const accountBenefitZeroNote = accountBenefitZero.matched > 0
        ? ` Account-benefit $0 re-check: ${accountBenefitZero.matched.toLocaleString()} of ${accountBenefitZero.checked.toLocaleString()} live free-item $0 fee(s) at ${accountBenefitZero.institutions.toLocaleString()} institution(s) are one account's benefit (${accountBenefitZero.live && !accountBenefitZero.dryRun ? `${accountBenefitZero.flagged.toLocaleString()} flagged, ${accountBenefitZero.takenDown.length.toLocaleString()} archived` : accountBenefitZero.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1092: live $0 fees read from a no-fee item of a list of free items or the balance row that
      // avoids a fee (zero-waiver-row-check.ts); a report only on a dry run or with its switch off
      // (ZERO_WAIVER_ROW_TAKEDOWN_LIVE, off).
      const zeroWaiverRow = await recheckZeroWaiverRows(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const zeroWaiverRowNote = zeroWaiverRow.matched > 0
        ? ` Waiver-row $0 re-check: ${zeroWaiverRow.matched.toLocaleString()} of ${zeroWaiverRow.checked.toLocaleString()} live $0 fee(s) at ${zeroWaiverRow.institutions.toLocaleString()} institution(s) were read from a no-fee item or a waiver row (${zeroWaiverRow.live && !zeroWaiverRow.dryRun ? `${zeroWaiverRow.flagged.toLocaleString()} flagged, ${zeroWaiverRow.takenDown.length.toLocaleString()} archived` : zeroWaiverRow.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1092 (Mountain Star FCU, live 159428): live priced fees named as an item of a free services list
      // whose price was taken from another line (free-list-item-check.ts); a report only on a dry run or
      // with its switch off (FREE_LIST_ITEM_TAKEDOWN_LIVE, off).
      const freeListItem = await recheckFreeListItems(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const freeListItemNote = freeListItem.matched > 0
        ? ` Free-list item re-check: ${freeListItem.matched.toLocaleString()} of ${freeListItem.checked.toLocaleString()} live priced fee(s) at ${freeListItem.institutions.toLocaleString()} institution(s) are named as an item of a free services list and priced from another line (${freeListItem.live && !freeListItem.dryRun ? `${freeListItem.flagged.toLocaleString()} flagged, ${freeListItem.takenDown.length.toLocaleString()} archived` : freeListItem.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // Knox v170 (backlog dry run 3): live fees whose line is no account fee, a rate disclosure's balance
      // threshold (73916) or an online services section's monthly charge (152003) (not-account-fee-line-check.ts);
      // a report only on a dry run or with its switch off (NOT_ACCOUNT_FEE_LINE_TAKEDOWN_LIVE, off).
      const notAccountFeeLine = await recheckNotAccountFeeLines(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const notAccountFeeLineNote = notAccountFeeLine.matched > 0
        ? ` Not-an-account-fee line re-check: ${notAccountFeeLine.matched.toLocaleString()} of ${notAccountFeeLine.checked.toLocaleString()} live fee(s) at ${notAccountFeeLine.institutions.toLocaleString()} institution(s) read a dividend threshold or an online service's monthly charge (${notAccountFeeLine.live && !notAccountFeeLine.dryRun ? `${notAccountFeeLine.flagged.toLocaleString()} flagged, ${notAccountFeeLine.takenDown.length.toLocaleString()} archived` : notAccountFeeLine.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // Knox v177 (backlog dry run 8): live fees named or filed by another part of the page, a waiver column's
      // advice (77750), a page's front matter (167014), a wire service's monthly module (152355) or an IRA
      // section's closing fee filed as early closure (94053) (section-misread-check.ts); a report only on a dry
      // run or with its switch off (SECTION_MISREAD_TAKEDOWN_LIVE, off).
      const sectionMisread = await recheckSectionMisreads(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const sectionMisreadNote = sectionMisread.matched > 0
        ? ` Section misread re-check: ${sectionMisread.matched.toLocaleString()} of ${sectionMisread.checked.toLocaleString()} live fee(s) at ${sectionMisread.institutions.toLocaleString()} institution(s) were named or filed by another part of the page (${sectionMisread.live && !sectionMisread.dryRun ? `${sectionMisread.flagged.toLocaleString()} flagged, ${sectionMisread.takenDown.length.toLocaleString()} archived` : sectionMisread.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // Knox v175 (backlog dry run 6, review on PR #2967): live card replacements printed under a credit card
      // title in their own column (credit-card-section-check.ts; Greylock FCU 73521); a report only on a dry
      // run or with its switch off (CREDIT_CARD_SECTION_TAKEDOWN_LIVE, off).
      const creditCardSection = await recheckCreditCardSectionFees(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      // #1092 (state key 5608): live monthly maintenance fees read from a row under a service's heading
      // (service-maintenance-check.ts); a report only on a dry run or with its switch off
      // (SERVICE_MAINTENANCE_TAKEDOWN_LIVE, off).
      const serviceMaintenance = await recheckServiceMaintenance(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const creditCardSectionNote = creditCardSection.matched > 0
        ? ` Credit card section re-check: ${creditCardSection.matched.toLocaleString()} of ${creditCardSection.checked.toLocaleString()} live card replacement(s) on ${creditCardSection.documents.toLocaleString()} document(s) are printed in a credit card section (${creditCardSection.live && !creditCardSection.dryRun ? `${creditCardSection.flagged.toLocaleString()} flagged, ${creditCardSection.takenDown.length.toLocaleString()} archived` : creditCardSection.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      const serviceMaintenanceNote = serviceMaintenance.matched + serviceMaintenance.unconfirmed + serviceMaintenance.unjudged > 0
        ? ` Service-heading maintenance re-check: ${serviceMaintenance.matched.toLocaleString()} of ${serviceMaintenance.checked.toLocaleString()} live monthly maintenance fee(s) at ${serviceMaintenance.institutions.toLocaleString()} institution(s) sit under a service's heading (${serviceMaintenance.live && !serviceMaintenance.dryRun ? `${serviceMaintenance.flagged.toLocaleString()} flagged, ${serviceMaintenance.takenDown.length.toLocaleString()} archived` : serviceMaintenance.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}); ${serviceMaintenance.unconfirmed.toLocaleString()} unconfirmed (the shared check traces no line), ${serviceMaintenance.unjudged.toLocaleString()} left unjudged past the page limit.`
        : "";
      // #2057/#2062: a person's holds and corrections filed against verify, read into
      // lessons and a per-check missed tally, at most hourly (verify-misses.ts). Read-only: no fee changes.
      const verifyMisses = await readVerifyMisses(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const canadianDocumentNote = canadianDocument.matched > 0
        ? ` Canadian document re-check: ${canadianDocument.matched.toLocaleString()} live fee(s) on ${canadianDocument.documents.toLocaleString()} Canadian bank document(s) (${canadianDocument.live && !canadianDocument.dryRun ? `${canadianDocument.flagged.toLocaleString()} flagged, ${canadianDocument.takenDown.length.toLocaleString()} archived` : canadianDocument.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      const translatedCopyNote = translatedCopy.matched > 0
        ? ` Spanish copy re-check: ${translatedCopy.matched.toLocaleString()} of ${translatedCopy.checked.toLocaleString()} live fee(s) on Spanish copies of a schedule have an English twin at the same price (${translatedCopy.live && !translatedCopy.dryRun ? `${translatedCopy.flagged.toLocaleString()} flagged, ${translatedCopy.takenDown.length.toLocaleString()} archived` : translatedCopy.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}); ${(translatedCopy.keptSpanishOnly + translatedCopy.keptEnglishName).toLocaleString()} stay.`
        : "";
      // #1908/#1905: fees printed in a prepaid, payroll, gift or travel card section of a general
      // schedule (card-program-section-check.ts), at most hourly; takes them down through the second
      // look while its code switch CARD_PROGRAM_SECTION_TAKEDOWN_LIVE is on (a report only when off).
      const cardProgramSection = await recheckCardProgramSections(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const cardProgramSectionNote = cardProgramSection.matched > 0
        ? ` Card program section re-check: ${cardProgramSection.matched.toLocaleString()} live fee(s) on ${cardProgramSection.documents.toLocaleString()} document(s) are printed in a prepaid, payroll, gift or travel card section (${cardProgramSection.live && !cardProgramSection.dryRun ? `${cardProgramSection.flagged.toLocaleString()} flagged, ${cardProgramSection.takenDown.length.toLocaleString()} archived` : cardProgramSection.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1905: deposit-category fees printed in a loan section of a general schedule
      // (loan-section-check.ts), the next batch of documents after a cursor; takes them down through
      // the second look while its code switch LOAN_SECTION_TAKEDOWN_LIVE is on (a report only when off).
      const loanSection = await recheckLoanSections(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const loanSectionNote = loanSection.matched > 0
        ? ` Loan section re-check: ${loanSection.matched.toLocaleString()} live deposit-category fee(s) on ${loanSection.documents.toLocaleString()} document(s) are printed in a loan section (${loanSection.live && !loanSection.dryRun ? `${loanSection.flagged.toLocaleString()} flagged, ${loanSection.takenDown.length.toLocaleString()} archived` : loanSection.dryRun ? "dry run: would take down, nothing written" : "switch off: would take down, nothing written"}).`
        : "";
      // #1440: one printed line live under two categories or two frequencies; Darwin keeps one
      // reading (line-conflict-check.ts). Every conflicting line each step; a report only while its
      // switch is off.
      const lineConflict = await recheckLineConflicts(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const lineConflictNote = lineConflict.lines > 0
        ? ` One line, two reads: ${lineConflict.lines.toLocaleString()} live line(s) (${lineConflict.byKind.category.toLocaleString()} under two categories, ${lineConflict.byKind.frequency.toLocaleString()} with two frequencies), ${lineConflict.wouldRetire.toLocaleString()} row(s) would be retired, ${lineConflict.byExempt.undecided.toLocaleString()} undecided, ${lineConflict.byExempt.own_unit.toLocaleString()} unit line(s) kept apart (${lineConflict.live && !lineConflict.dryRun ? `${lineConflict.flagged.toLocaleString()} flagged, ${lineConflict.takenDown.length.toLocaleString()} archived` : "switch off: nothing written"}).${lineConflict.restore.restorable.length > 0 ? ` Unit-read restore: ${lineConflict.restore.restorable.length.toLocaleString()} restorable, ${lineConflict.restore.restored.length.toLocaleString()} restored and as many stale twins retired${lineConflict.ownUnitLive && !lineConflict.dryRun ? "" : " (switch off: counted only)"}.` : ""}`
        : "";
      // The whole live table in one read, on request (`non_deposit_full_count: true`), for the dry-run count.
      const nonDepositFull = params.non_deposit_full_count === true || params.non_deposit_full_count === "true"
        ? await countNonDepositFees(tx)
        : null;
      // #1367 repair: fees the release published before it checked the category are read again under
      // today's release check (release-repair.ts); a report only while its switch is off.
      // Never fails the verify step: any throw comes back as `error` with no result.
      const { result: releaseRepair, full: releaseRepairFull, error: releaseRepairError } = await runReleaseRepairStep(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        // Every released fee in one read-only pass, on request (`release_repair_full_count: true`).
        fullCount: params.release_repair_full_count === true || params.release_repair_full_count === "true",
      });
      const releaseRepairNote = releaseRepair && releaseRepair.wouldTakeDown > 0
        ? ` Release re-check: ${releaseRepair.wouldTakeDown.toLocaleString()} of ${releaseRepair.checked.toLocaleString()} released fee(s) read fail both the text check and the category model (${releaseRepair.live && !releaseRepair.dryRun ? `${releaseRepair.flagged.toLocaleString()} flagged, ${releaseRepair.takenDown.length.toLocaleString()} archived` : "switch off: would take down, nothing written"}).`
        : "";
      const releaseRepairFullNote = releaseRepairFull
        ? ` All released fees: ${releaseRepairFull.wouldTakeDown.toLocaleString()} of ${releaseRepairFull.checked.toLocaleString()} fail both the text check and the category model (${releaseRepairFull.textOnly.toLocaleString()} text only, ${releaseRepairFull.modelOnly.toLocaleString()} model only).`
        : "";
      // Nov 2 audit: live fees still read from a superseded copy of their page, retired when the current
      // copy's own live read is the same line (twin) or Knox's current-version read of it drops the line
      // (stale-copy-check.ts); a report only on a dry run or with its switch off (STALE_COPY_RETIRE_LIVE).
      // Runs after the step's last other takedown, and keeps an old fee live when its kept twin is
      // rolled back or has a takedown pending, so the two never both come down (review of #2906).
      const staleCopy = await recheckStaleCopies(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const staleCopyNote = staleCopy.checked > 0
        ? ` Superseded-copy re-check: ${staleCopy.checked.toLocaleString()} live fee(s) on ${staleCopy.documents.toLocaleString()} superseded cop${staleCopy.documents === 1 ? "y" : "ies"}, ${staleCopy.byVerdict.twin.toLocaleString()} twin(s) of a live current-copy fee and ${staleCopy.byVerdict.dropped.toLocaleString()} not on the current copy would retire; ${staleCopy.byVerdict.stated.toLocaleString()} still stated, ${staleCopy.byVerdict.waiting_reread.toLocaleString()} waiting on a Knox v${staleCopy.knoxVersion} read (${staleCopy.live && !staleCopy.dryRun ? `${staleCopy.flagged.toLocaleString()} flagged, ${staleCopy.takenDown.length.toLocaleString()} archived` : staleCopy.dryRun ? "dry run: would retire, nothing written" : "switch off: would retire, nothing written"}).`
        : "";
      const liveFragmentNote = liveFragments.matched > 0
        ? ` Live name re-check: ${liveFragments.matched.toLocaleString()} of ${liveFragments.checked.toLocaleString()} live fee(s) read have a fragment name: ${liveFragments.wouldTakeDown.toLocaleString()} takedown, ${liveFragments.wouldRename.toLocaleString()} rename (${liveFragments.wouldRenameByVia.tail.toLocaleString()} by the fee the line ends on), ${liveFragments.exempt.toLocaleString()} exempt, ${liveFragments.wouldReread.toLocaleString()} kept live to ask Knox to re-read (${liveFragments.live && !liveFragments.dryRun ? `${liveFragments.takenDown.length.toLocaleString()} archived, ${liveFragments.renamed.length.toLocaleString()} renamed, ${liveFragments.rereadRequested.length.toLocaleString()} re-read request(s)` : "switch off: nothing written"}).`
        : "";
      const hourlyNote = hourly.matched > 0
        ? ` Hourly re-check: ${hourly.wouldSet.toLocaleString()} of ${hourly.checked.toLocaleString()} live fee(s) read are priced by the hour with no hourly frequency (${hourly.wouldSetFromLine.toLocaleString()} only on their line${hourly.lineLive ? "" : ", line switch off: not written"}), ${hourly.exempt.toLocaleString()} exempt (${hourly.live && !hourly.dryRun ? `${hourly.set.length.toLocaleString()} set hourly` : "switch off: nothing written"}).`
        : "";
      const ownUnitNote = ownUnit.proven > 0
        ? ` Own-unit re-check: ${(ownUnit.outcomes.refile ?? 0).toLocaleString()} of ${ownUnit.checked.toLocaleString()} live flat fee(s) read are priced by their own line's page, document, image, statement or part-hour unit (${(ownUnit.live || ownUnit.blankPartHourLive) && !ownUnit.dryRun ? `${ownUnit.refiled.length.toLocaleString()} re-filed` : ownUnit.dryRun ? "dry run: would re-file, nothing written" : "switch off: would re-file, nothing written"}).`
        : "";
      const maintenanceFrequencyNote = maintenanceFrequency.checked > 0
        ? ` Maintenance frequency re-check: ${maintenanceFrequency.checked.toLocaleString()} live monthly maintenance fee(s) stored per item (${(maintenanceFrequency.outcomes.hold ?? 0).toLocaleString()} priced per item by their own line; ${maintenanceFrequency.live && !maintenanceFrequency.dryRun ? `${maintenanceFrequency.heldDown.length.toLocaleString()} taken down, ${maintenanceFrequency.changed.length.toLocaleString()} changed` : maintenanceFrequency.dryRun ? "dry run, nothing written" : "switch off, nothing written"}).`
        : "";
      const ownUnitFullNote = ownUnitFull
        ? ` Whole live table: ${(ownUnitFull.outcomes.refile ?? 0).toLocaleString()} live flat fees would take their own line's unit.`
        : "";
      const hourlyFullNote = hourlyFull
        ? ` Whole live table: ${hourlyFull.wouldSet.toLocaleString()} live fees would be set hourly (${hourlyFull.wouldSetFromLine.toLocaleString()} only on their line), ${hourlyFull.exempt.toLocaleString()} exempt.`
        : "";
      const nonDepositNote = nonDeposit.matched > 0 || nonDeposit.brokerageDocument > 0 || nonDeposit.openingDocument > 0
        ? ` Non-deposit document re-check: ${nonDeposit.matched.toLocaleString()} of ${nonDeposit.checked.toLocaleString()} live fee(s) read would come down from a brokerage or wealth (${nonDeposit.byKind.brokerage.toLocaleString()}) or loan, card or rate (${nonDeposit.byKind.loan.toLocaleString()}) document (${nonDeposit.byRule.lending_category.toLocaleString()} lending category, ${nonDeposit.byRule.lending_wording_on_loan_document.toLocaleString()} lending wording on a loan document); ${nonDeposit.brokerageDocument.toLocaleString()} deposit-category fee(s) on brokerage documents (own sub-switch${nonDeposit.live && nonDeposit.brokerageLive ? "" : ", off: they stay"}); ${nonDeposit.openingDocument.toLocaleString()} fee(s) on documents that open as a loan disclosure or a youth account's (own sub-switch${nonDeposit.live && nonDeposit.openingLive ? "" : ", off: they stay"}); ${(nonDeposit.keptDepositCategory + nonDeposit.keptGenericOnRatePage).toLocaleString()} fee(s) there stay live. Takedowns: ${nonDeposit.live && !nonDeposit.dryRun ? `${nonDeposit.flagged.toLocaleString()} flagged, ${nonDeposit.takenDown.length.toLocaleString()} archived` : "switch off, none made, nothing written"}.`
        : "";
      const nonDepositFullNote = nonDepositFull
        ? ` Whole live table: ${nonDepositFull.matched.toLocaleString()} live fees would come down from non-deposit documents (${nonDepositFull.byRule.lending_category.toLocaleString()} lending category, ${nonDepositFull.byRule.lending_wording_on_loan_document.toLocaleString()} lending wording on a loan document; ${nonDepositFull.byKind.brokerage.toLocaleString()} brokerage or wealth, ${nonDepositFull.byKind.loan.toLocaleString()} loan, card or rate) on ${nonDepositFull.documents.toLocaleString()} document(s); ${nonDepositFull.brokerageDocument.toLocaleString()} deposit-category fees on brokerage documents need their own sub-switch; ${nonDepositFull.openingDocument.toLocaleString()} fees on ${nonDepositFull.openingDocuments.toLocaleString()} document(s) that open as a loan disclosure or a youth account's need theirs; ${(nonDepositFull.keptDepositCategory + nonDepositFull.keptGenericOnRatePage).toLocaleString()} fees there stay.`
        : "";
      // #1455: whose schedule each shared or vendor-served document is, by its own text.
      const documentOwner = verification.documentOwner;
      const documentOwnerNote = documentOwner && documentOwner.pairs > 0
        ? ` Document owner: ${documentOwner.pairs.toLocaleString()} shared document pair(s) read, ${documentOwner.wouldTakeDown.length.toLocaleString()} live fee(s) on another bank's schedule (${documentOwner.live ? `${documentOwner.takenDown.length.toLocaleString()} archived` : "switch off: would take down, nothing written"}).`
        : "";
      const liveFragmentFullNote = liveFragmentsFull
        ? ` Whole live table: ${liveFragmentsFull.matched.toLocaleString()} of ${liveFragmentsFull.checked.toLocaleString()} live fees have a fragment name (${liveFragmentsFull.wouldTakeDown.toLocaleString()} takedown, ${liveFragmentsFull.wouldRename.toLocaleString()} rename, ${liveFragmentsFull.wouldReread.toLocaleString()} kept for re-read, ${liveFragmentsFull.exempt.toLocaleString()} exempt).`
        : "";
      return {
        status: "completed",
        summary: `Darwin verified ${verification.verifiedFees.toLocaleString()} raw fee observations from ${verification.processedRawFees.toLocaleString()} selected rows (${verification.skippedFees.toLocaleString()} skipped).${verification.deferredRawFees ? ` ${verification.deferredRawFees.toLocaleString()} row(s) deferred without a verification decision because current source/raw admission remains unresolved.` : ""}${recheckReceiptNote(recheck)}${release.deferred ? ` ${release.deferred.toLocaleString()} held fee(s) deferred without a release decision.` : ""}${holdRereadNote}${conditionalZero.selected > 0 ? ` Settled ${(conditionalZero.selected - (conditionalZero.deferred ?? 0)).toLocaleString()} conditional-$0 hold(s) (${conditionalZero.verified.toLocaleString()} verified free on the bank's schedule).${conditionalZero.deferred ? ` ${conditionalZero.deferred.toLocaleString()} conditional-$0 hold(s) deferred without a decision.` : ""}` : ""}${verification.categoryChange && verification.categoryChange.candidates > 0 ? ` ${verification.categoryChange.candidates.toLocaleString()} row(s) Knox re-filed since Darwin's decision ${verification.categoryChange.live ? `(${verification.categoryChange.selected.toLocaleString()} judged again under today's category)` : "(switch off: counted, not judged again)"}.` : ""}${verification.categoryChange && verification.categoryChange.takeoverProof.rows > 0 ? ` ${verification.categoryChange.takeoverProof.rows.toLocaleString()} row(s) a re-read took over under a new category ${verification.categoryChange.takeoverProof.live ? "(judged again)" : "(take-over proof switch off: counted, not judged again)"}.` : ""}${liveFragmentNote}${liveFragmentFullNote}${hourlyNote}${hourlyFullNote}${ownUnitNote}${ownUnitFullNote}${maintenanceFrequencyNote}${accountOwnerNote(accountOwner)}${accountOwnerFull ? ` Whole live table: ${(accountOwnerFull.outcomes.refile ?? 0).toLocaleString()} live monthly or minimum balance fees would take a nearer numbered account.` : ""}${nonDepositNote}${nonDepositFullNote}${translatedCopyNote}${productPageRepeatNote}${rereadCategoryNote}${liveNameRefreshNote}${sameLineReplacementNote}${sameLineReadNote}${productSplitNote}${rereadCategoryMoveNote}${editionNote}${canadianDocumentNote}${oldLabelledDocumentNote}${lateChargeBoundNote}${rateFloorNote}${noFeeSentenceNote}${loanPaymentExampleNote}${workedExampleNote}${odTransferNote}${protectionItemNote}${loanPaymentNsfNote}${internationalDirectionNote}${bandedZeroNote}${tierCompletenessNote}${accountBenefitZeroNote}${zeroWaiverRowNote}${freeListItemNote}${notAccountFeeLineNote}${sectionMisreadNote}${creditCardSectionNote}${serviceMaintenanceNote}${cardProgramSectionNote}${loanSectionNote}${lineConflictNote}${staleCopyNote}${releaseRepairNote}${releaseRepairFullNote}${documentOwnerNote}${verifyMissNote(verifyMisses)}`,
        detail: {
          selected_raw_fees: verification.selectedRawFees,
          processed_raw_fees: verification.processedRawFees,
          deferred_raw_fees: verification.deferredRawFees ?? 0,
          verification_deferrals: admissionDeferralSamples(verification.deferrals),
          verified_fee_observations: verification.verifiedFees,
          skipped_raw_fees: verification.skippedFees,
          verified_free_fees: verification.zeroFeesVerified,
          category_model_disputes: verification.categoryModelDisputes,
          peer_fallback_checks: verification.peerFallbackChecks,
          peer_fallback_outliers: verification.peerFallbackOutliers,
          learned_envelope_holds: verification.learnedEnvelopeHolds,
          // #1295: rows Knox re-filed since Darwin's decision; a count and sample while the switch is off.
          category_change_rejudge: verification.categoryChange,
          recheck,
          // Plan step 6: live fees traced to their schedule line this step (darwin/line-trace.ts).
          line_trace: verification.lineTrace ?? null,
          document_owner: documentOwnerDetail(documentOwner),
          held_release: {
            selected: release.selected,
            deferred: release.deferred ?? 0,
            deferrals: admissionDeferralSamples(release.deferrals),
            acted: release.acted,
            verdicts: release.verdicts,
            released: release.released,
            feedback_written: release.feedbackWritten,
          },
          recorded_pass_release: recordedRelease,
          live_fragment_check: liveFragmentDetail(liveFragments),
          ...(liveFragmentsFull ? { live_fragment_full_count: liveFragmentFindingsDetail(liveFragmentsFull) } : {}),
          hourly_frequency_check: hourlyDetail(hourly),
          ...(hourlyFull ? { hourly_frequency_full_count: hourlyFindingsDetail(hourlyFull) } : {}),
          own_unit_check: ownUnitDetail(ownUnit),
          maintenance_frequency_check: maintenanceFrequencyDetail(maintenanceFrequency),
          account_owner_check: accountOwnerDetail(accountOwner),
          ...(accountOwnerFull ? { account_owner_full_count: accountOwnerFindingsDetail(accountOwnerFull) } : {}),
          ...(ownUnitFull ? { own_unit_full_count: ownUnitFindingsDetail(ownUnitFull) } : {}),
          non_deposit_document_check: nonDepositDetail(nonDeposit),
          translated_copy_check: translatedCopyDetail(translatedCopy),
          product_page_repeat_check: productPageRepeatDetail(productPageRepeat),
          reread_category_check: rereadCategoryDetail(rereadCategory),
          hold_source_reread: holdRereadDetail(holdReread),
          live_name_refresh: liveNameRefreshDetail(liveNameRefresh),
          same_line_replacement_check: sameLineReplacementDetail(sameLineReplacement),
          same_line_read_check: sameLineReadDetail(sameLineRead),
          product_split_check: productSplitDetail(productSplit),
          reread_category_move_check: rereadCategoryMoveDetail(rereadCategoryMove),
          edition_effective_check: editionCheckDetail(editions),
          canadian_document_check: canadianDocumentDetail(canadianDocument),
          old_labelled_document_check: oldLabelledDocumentDetail(oldLabelledDocument),
          late_charge_bound_check: lateChargeBoundDetail(lateChargeBound),
          rate_floor_check: rateFloorDetail(rateFloor),
          no_fee_sentence_check: noFeeSentenceDetail(noFeeSentence),
          loan_payment_example_check: loanPaymentExampleDetail(loanPaymentExample),
          worked_example_check: workedExampleDetail(workedExample),
          od_transfer_refile_check: odTransferDetail(odTransfer),
          protection_item_refile_check: protectionItemDetail(protectionItem),
          loan_payment_nsf_refile_check: loanPaymentNsfDetail(loanPaymentNsf),
          international_direction_check: internationalDirectionDetail(internationalDirection),
          banded_zero_check: bandedZeroDetail(bandedZero),
          tier_completeness_check: tierCompletenessDetail(tierCompleteness),
          account_benefit_zero_check: accountBenefitZeroDetail(accountBenefitZero),
          zero_waiver_row_check: zeroWaiverRowDetail(zeroWaiverRow),
          free_list_item_check: freeListItemDetail(freeListItem),
          not_account_fee_line_check: notAccountFeeLineDetail(notAccountFeeLine),
          section_misread_check: sectionMisreadDetail(sectionMisread),
          credit_card_section_check: creditCardSectionDetail(creditCardSection),
          service_maintenance_check: serviceMaintenanceDetail(serviceMaintenance),
          card_program_section_check: cardProgramSectionDetail(cardProgramSection),
          loan_section_check: loanSectionDetail(loanSection),
          line_conflict_check: lineConflictDetail(lineConflict),
          stale_copy_check: staleCopyDetail(staleCopy),
          verify_misses: verifyMissDetail(verifyMisses),
          ...(nonDepositFull ? { non_deposit_document_full_count: nonDepositFindingsDetail(nonDepositFull) } : {}),
          release_repair: releaseRepair ? releaseRepairDetail(releaseRepair) : { error: releaseRepairError },
          ...(releaseRepairFull ? { release_repair_full_count: releaseRepairFindingsDetail(releaseRepairFull) } : {}),
          schedule_refile: { selected: scheduleRefile.selected, refiled: scheduleRefile.refiled },
          conditional_zero: { selected: conditionalZero.selected, settled: conditionalZero.selected - (conditionalZero.deferred ?? 0), deferred: conditionalZero.deferred ?? 0, deferrals: admissionDeferralSamples(conditionalZero.deferrals), verdicts: conditionalZero.verdicts, verified: conditionalZero.verified },
          feedback_written: verification.feedbackWritten,
          reason_counts: verification.reasonCounts,
          outcomes: verification.outcomes,
          learning_log: verification.learning,
          verify_limit: verification.limit,
          dry_run: verification.dryRun,
          institution_results: institutionResults(
            "classify",
            verification.results.map((result) => ({ institution_id: result.institutionId, status: result.status, reason: result.reason })),
          ),
          sample_results: verification.results.slice(0, 10).map((result) => ({
            fee_raw_id: result.feeRawId,
            institution_id: result.institutionId,
            fee_name: result.feeName,
            amount: result.amount,
            canonical_fee_key: result.canonicalFeeKey,
            status: result.status,
            decision: result.decision,
            reason_code: result.reasonCode,
            reason: result.reason,
            fee_verified_id: result.feeVerifiedId,
          })),
        },
      };
    }
    case "review": {
      const decisions = await getKnoxDecisionQueueSnapshot(tx);
      return {
        status: "completed",
        // The decisions queue was retired (James, Oct 9): its verdicts are on record, not reviewed.
        summary: `Knox decision queue is retired: ${decisions.pending.toLocaleString()} verdicts were never confirmed and stay on record; ${decisions.confirmed.toLocaleString()} confirmed and ${decisions.overridden.toLocaleString()} overridden.`,
        detail: {
          pending_knox_decisions: decisions.pending,
          confirmed_knox_decisions: decisions.confirmed,
          overridden_knox_decisions: decisions.overridden,
          total_knox_decisions: decisions.total,
          queue_retired: true,
          dry_run: run.runKind === "dry_run",
        },
      };
    }
    case "guide-draft": {
      const category = stringRunParam(params, [
        "fee_category",
        "primary_category",
        "category",
      ]);
      if (!category) {
        return {
          status: "skipped",
          summary: "Guide draft skipped: no fee category supplied.",
          detail: { reason: "missing_fee_category" },
        };
      }
      const drafted = await runGuideDraft({
        runId: run.id,
        primaryCategory: category,
        slug: stringRunParam(params, ["guide_slug", "slug"]) ?? undefined,
        dryRun: run.runKind === "dry_run",
        db: tx,
      });
      const detail = {
        guide_slug: drafted.slug,
        primary_category: drafted.primaryCategory,
        draft_status: drafted.status,
        word_count: drafted.wordCount,
        issue_count: drafted.issues.length,
        issues: drafted.issues.slice(0, 10),
        published_guide_preserved: drafted.publishedGuidePreserved,
        dry_run: drafted.dryRun,
      };
      if (drafted.status === "drafted") {
        return {
          status: "completed",
          summary: `Guide draft for ${drafted.primaryCategory} saved for human review (${drafted.wordCount.toLocaleString()} words). Publishing requires a recorded approval.`,
          detail,
        };
      }
      return {
        status: "skipped",
        summary:
          drafted.status === "skipped"
            ? `Guide draft skipped: ${drafted.primaryCategory} has no published benchmark to write about.`
            : `Guide draft rejected on ${drafted.issues.length.toLocaleString()} validation issue(s); the published guide was left untouched.`,
        detail,
      };
    }
    case PUBLISH_SWEEPS_STEP_KEY: {
      // The 40 sweeps a lane publish no longer runs once PUBLISH_SWEEPS_SPLIT_LIVE is on, over
      // every state's live fees (hamilton/publish-sweeps.ts). Live, it holds the publish lock as
      // a publish step does; off, it is a rolled-back dry run and takes no lock.
      const live = PUBLISH_SWEEPS_SPLIT_LIVE && run.runKind !== "dry_run";
      if (live) await tx`SELECT pg_advisory_xact_lock(hashtext('agents.hamilton.publish'))`;
      return runPublishSweepsStep(tx, {
        runId: run.id,
        stepId: step.id,
        live,
        categoryGuardLimit: CATEGORY_GUARD_STEP_LIMIT,
      });
    }
    case "publish":
    // No code creates these two keys since #1074; they run the same step so one already queued
    // under them still publishes.
    case "publish-index":
    case "publish-context": {
      // Lanes run side by side, and the outlier and duplicate sweeps below touch every
      // state's live rows. One publish step at a time keeps two sweeps from locking the
      // same rows in opposite orders; the lock ends with this step's transaction.
      await tx`SELECT pg_advisory_xact_lock(hashtext('agents.hamilton.publish'))`;
      // Phase times go on the step's detail (`phase_ms`), so a slow publish names its slow part.
      const publishStartedAt = Date.now();
      // Each sweep's milliseconds, keyed by the result it returns (`sweep_ms` on the step detail):
      // measurement only, to show which sweeps hold the step (2026-10-17 finding).
      const sweepMs: Record<string, number> = {};
      const institutionId = numericRunParam(params, ["institution_id"]);
      // Moved sweeps (hamilton/publish-sweeps.ts), in today's order: restores, the fold, rollbacks,
      // the hand lists, the page sweeps and the category guard. A state lane skips them once
      // PUBLISH_SWEEPS_SPLIT_LIVE is on (the `publish-sweeps` step runs them); off, every step runs them.
      const sweepMode = publishSweepMode({ stepKey: step.stepKey, stateCode, institutionId });
      const sweepCtx: MovedSweepContext = {
        db: tx,
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId,
        researchSplitFullCount: params.research_split_full_count === true || params.research_split_full_count === "true",
        categoryGuardLimit: CATEGORY_GUARD_STEP_LIMIT,
        sweepMs,
        mode: sweepMode,
      };
      const {
        outlierRestores, offTaxonomyRestores, taxonomyFold, outlierRollbacks, offTaxonomyRollbacks, limitRollbacks,
        businessSchedule, sameLineDuplicates, otherBank, evalVerdicts, handAmounts, cutNameDuplicates, accountTypeHold,
        handTakedowns, handAudience, closedInstitution, articlePage, productPage, productPageConflict, crossPage, categoryGuard,
      } = await sweepsBeforeGuardRequeue(sweepCtx);
      const categoryGuardRollbacks = categoryGuard.dryRun
        ? Math.min(categoryGuard.failingFees, categoryGuard.limit)
        : categoryGuard.rolledBackFees;
      // A verified row the guard rejected at publish and never published is re-read once per
      // guard version under publish's own name; one today's guard passes goes back in the queue.
      const guardRequeue = await timedSweep(sweepMs, "guardRequeue", () => requeueGuardRejectedFees(tx, {
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        institutionId,
      }));
      // Fees read from companion pages Magellan has since retired (a HELOC PDF, a
      // derivatives notice) come down before anything new publishes.
      const companionRetire = await timedSweep(sweepMs, "companionRetire", () => rollBackRetiredCompanionFees(tx, {
        runId: run.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
      }));
      const companionRollbacks = companionRetire.rollbacks;
      const { earlyDuplicateCollapses, nearNameCollapse, pageCopyRestore, pageCopyCollapse, frequencyFill } =
        await sweepsBeforeNewerCopy(sweepCtx);
      // A fee line the bank removed from a newer copy of its page comes down (shadow
      // mode until NEWER_COPY_RETIRE_LIVE is turned on: it reports and changes nothing).
      const newerCopy = await timedSweep(sweepMs, "newerCopy", () => retireFeesDroppedFromNewerCopy(tx, {
        runId: run.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
      }));
      const newerCopyRetired = newerCopy.live ? newerCopy.retired.length : 0;
      const newerCopyRestored = newerCopy.live ? (run.runKind === "dry_run" ? newerCopy.proposedRestores : newerCopy.restored) : 0;
      const { identicalCopy } = await sweepsBeforeRefreshCopy(sweepCtx);
      // A live fee the current copy of its page still states at the same amount moves to
      // that copy, so it no longer points at a superseded copy and its date is current.
      const refreshCopy = await timedSweep(sweepMs, "refreshCopy", () => refreshFeesFromCurrentCopy(tx, {
        runId: run.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
      }));
      // A live fee the current copy does not restate at its price is read against the
      // current copy's text; one it no longer states comes down only on a second look.
      const currentCopy = await timedSweep(sweepMs, "currentCopy", () => secondLookFeesNotOnCurrentCopy(tx, {
        runId: run.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
      }));
      // State lanes re-check their live Knox fees against today's rules, a batch of
      // documents per step, once per Knox version.
      const rulesRecheck = stateCode || institutionId
        ? await timedSweep(sweepMs, "rulesRecheck", () => rollBackUnreproducedFees(tx, {
            runId: run.id,
            batchId: `agentic-run-${run.id}`,
            dryRun: run.runKind === "dry_run",
            institutionId,
            stateCode,
          }))
        : null;
      // Moved sweeps (hamilton/publish-sweeps.ts): name and lineup tidies, restore second looks,
      // change pairing and the cross-page restore, before the rows publish.
      const { nameRetidy, extractionNotes, accountNames, lineupCorrect, restoreRecheck, lostRestore, changePairing, crossPageRestore } =
        await sweepsBeforeRows(sweepCtx);
      const recheckRollbacks = rulesRecheck?.rollbacks.length ?? 0;
      // #1342: imported fees with no traceable document take a stored document of their own
      // institution that prints them (shared source check); those the source-link repair took
      // down for want of one come back. Off with SOURCE_LINK_RESOURCE_ON.
      const sourceLinkResource = await timedSweep(sweepMs, "sourceLinkResource", () => resourceSourceLinks(tx, {
        runId: run.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
      }));
      const recheckRestores = rulesRecheck?.restores.length ?? 0;
      const publishRowsStartedAt = Date.now();
      const published = await timedSweep(sweepMs, "published", () => runHamiltonPublish({
        runId: run.id,
        stepId: step.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["publish_limit", "limit", "size"]),
        institutionId,
        stateCode,
        minConfidence: numericRunParam(params, [
          "publish_min_confidence",
          "min_confidence",
          "confidence_threshold",
        ]),
        minInstitutionFees: numericRunParam(params, ["publish_min_institution_fees"]),
        // The row loop stops here (after PUBLISH_MIN_ROWS_PER_STEP rows) so the whole step ends
        // inside the tick; the rows it leaves publish on the next step (2026-10-17 finding).
        deadlineAt: publishStartedAt + PUBLISH_ROW_DEADLINE_MS,
        topUpDeadlineAt: publishStartedAt + PUBLISH_TOP_UP_DEADLINE_MS,
        db: tx,
      }));
      const publishRowsEndedAt = Date.now();
      // #1200: a live fee on a superseded copy that publish skipped the current copy's row as
      // identical to (this step's rows or earlier ones) moves onto that row in place. Shadow run
      // (counts and an event, no change) while PUBLISH_REPOINT_CURRENT_COPY_LIVE is off.
      const currentCopyRepoint = await timedSweep(sweepMs, "currentCopyRepoint", () => repointLiveFeesToCurrentCopy(tx, {
        runId: run.id,
        stepId: step.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
        // Its text checks stop here; the pairs left are checked on a later step, never moved unchecked.
        deadlineAt: publishStartedAt + PUBLISH_REPOINT_DEADLINE_MS,
      }));
      // #1069: a fee this step just published that repeats a live row (a new read that only
      // fills its frequency or names its audience) is collapsed now, not on the state's next
      // step: until then the catalog listed the fee twice (88 a day, about 40 hours, Oct 13).
      const lateDuplicateCollapses = published.dryRun || published.publishedFees === 0
        ? []
        : await timedSweep(sweepMs, "lateDuplicateCollapses", () => collapsePublishedDuplicates(tx, {
            runId: run.id,
            batchId: `agentic-run-${run.id}`,
            dryRun: false,
            institutionId,
          }));
      const duplicateCollapses = [
        ...earlyDuplicateCollapses,
        ...(nearNameCollapse.live ? nearNameCollapse.collapses : []),
        ...(pageCopyCollapse.live ? pageCopyCollapse.collapses : []),
        ...lateDuplicateCollapses,
      ];
      // Every live fee must be stated in the bank's own stored schedule: every publish
      // step source-checks a batch of institutions (its state's or institution's when it
      // has one, any state's otherwise) after publishing, so fees published in this step
      // are checked too.
      const sourceCheck = await timedSweep(sweepMs, "sourceCheck", () => takeDownUntraceableFees(tx, {
        runId: run.id,
        stepId: step.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId,
        stateCode,
      }));
      const sourceTakedowns = sourceCheck?.takedowns.length ?? 0;
      // The six moved sweeps after the rows (hamilton/publish-sweeps.ts): links, learning feedback and stale second-look flags.
      const { importedTwins, sourceLinkFill, linkDrift, feedbackSync, holdFeedback, pendingFlags } = await sweepsAfterRows(sweepCtx);
      const indexRefresh = published.dryRun
        ? null
        : await timedSweep(sweepMs, "indexRefresh", () => refreshFeeIndexCache(tx, {
            runId: run.id,
            force:
              published.publishedFees > 0 ||
              outlierRollbacks.length > 0 ||
              offTaxonomyRollbacks.length > 0 ||
              taxonomyFold.movedLive > 0 ||
              taxonomyFold.handRefiled > 0 ||
              taxonomyFold.handFlagsCleared > 0 ||
              taxonomyFold.noHomeRolledBack > 0 ||
              outlierRestores.length > 0 ||
              offTaxonomyRestores.length > 0 ||
              limitRollbacks.length > 0 ||
              businessSchedule.rolledBack.length > 0 ||
              businessSchedule.restored > 0 ||
              sameLineDuplicates.rolledBack.length > 0 ||
              sameLineDuplicates.restored > 0 ||
              otherBank.rolledBack.length > 0 ||
              crossPageRestore.restored.length > 0 ||
              pageCopyRestore.restored.length > 0 ||
              sourceLinkResource.restored > 0 ||
              (!linkDrift.dryRun && linkDrift.archived.length > 0) ||
              articlePage.rolledBack.length > 0 ||
              closedInstitution.rolledBack.length > 0 ||
              productPage.rolledBack.length > 0 ||
              productPageConflict.rolledBack.length > 0 ||
              crossPage.rolledBack.length > 0 ||
              categoryGuardRollbacks > 0 ||
              categoryGuard.liveRefiledFees > 0 ||
              companionRollbacks.length > 0 ||
              duplicateCollapses.length > 0 ||
              frequencyFill.filled.length > 0 ||
              frequencyFill.held.length > 0 ||
              newerCopyRetired > 0 ||
              newerCopyRestored > 0 ||
              currentCopy.takenDown.length > 0 ||
              recheckRollbacks > 0 ||
              recheckRestores > 0 ||
              restoreRecheck.rolledBack.length > 0 ||
              lostRestore.restored > 0 ||
              sourceTakedowns > 0 ||
              (sourceCheck?.restored ?? 0) > 0,
          }));
      const outlierNote =
        outlierRollbacks.length > 0
          ? ` ${published.dryRun ? "Would roll back" : "Rolled back"} ${outlierRollbacks.length.toLocaleString()} live fee(s) outside their category range.`
          : "";
      const foldNote =
        taxonomyFold.moved + taxonomyFold.noHomeRolledBack + taxonomyFold.noHomeHeld > 0
          ? ` ${published.dryRun ? "Would fold" : "Folded"} ${taxonomyFold.moved.toLocaleString()} fee(s) from retired categories into the top 50${taxonomyFold.noHomeRolledBack > 0 ? `; ${published.dryRun ? "would take" : "took"} down ${taxonomyFold.noHomeRolledBack.toLocaleString()} with no home there after a second look` : ""}${taxonomyFold.noHomeHeld > 0 ? `; kept ${taxonomyFold.noHomeHeld.toLocaleString()} with no home live until James decides` : ""}.`
          : "";
      const handRefileNote =
        (taxonomyFold.handRefiled > 0
          ? ` ${published.dryRun ? "Would re-file" : "Re-filed"} ${taxonomyFold.handRefiled.toLocaleString()} misread fee(s) under the page's own name.`
          : "") +
        (taxonomyFold.handFlagsCleared > 0
          ? ` ${published.dryRun ? "Would clear" : "Cleared"} the pending takedown on ${taxonomyFold.handFlagsCleared.toLocaleString()} hand-fixed fee(s) that now trace.`
          : "") +
        (taxonomyFold.pendingResearchSplit && taxonomyFold.pendingResearchSplit.wouldMove > 0
          ? ` Research split (off, nothing moved): it would move ${taxonomyFold.pendingResearchSplit.wouldMoveLive.toLocaleString()} live and ${(taxonomyFold.pendingResearchSplit.wouldMove - taxonomyFold.pendingResearchSplit.wouldMoveLive).toLocaleString()} verified fee(s) out of account research (${Object.entries(taxonomyFold.pendingResearchSplit.byRoute).map(([route, count]) => `${route} ${count.toLocaleString()}`).join(", ")})${taxonomyFold.pendingResearchSplit.capped ? `, in the first ${taxonomyFold.pendingResearchSplit.scanned.toLocaleString()} rows read (run with research_split_full_count for every row)` : ""}.`
          : "");
      const offTaxonomyNote =
        (offTaxonomyRollbacks.length > 0
          ? ` ${published.dryRun ? "Would roll back" : "Rolled back"} ${offTaxonomyRollbacks.length.toLocaleString()} live fee(s) whose category is not in the fee taxonomy.`
          : "") +
        (outlierRestores.length + offTaxonomyRestores.length > 0
          ? ` ${published.dryRun ? "Would restore" : "Restored"} ${(outlierRestores.length + offTaxonomyRestores.length).toLocaleString()} earlier range or taxonomy takedown(s) that pass today.`
          : "");
      const limitNote =
        limitRollbacks.length > 0
          ? ` ${published.dryRun ? "Would roll back" : "Rolled back"} ${limitRollbacks.length.toLocaleString()} live fee(s) whose figure is a transaction limit, not a price.`
          : "";
      const businessNote =
        businessSchedule.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${businessSchedule.rolledBack.length.toLocaleString()} business-schedule fee(s) beside the bank's consumer fee.`
          : "";
      const sameLineNote =
        sameLineDuplicates.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${sameLineDuplicates.rolledBack.length.toLocaleString()} duplicate same-line fee(s).`
          : "";
      const otherBankNote =
        otherBank.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${otherBank.rolledBack.length.toLocaleString()} fee(s) read from another institution's website or a host that does not name the bank.`
          : "";
      const evalVerdictNote =
        evalVerdicts.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${evalVerdicts.rolledBack.length.toLocaleString()} fee(s) the complete-record eval or a name rule found wrong.`
          : "";
      const lostRestoreNote =
        lostRestore.candidates > 0
          ? ` Judged ${lostRestore.candidates.toLocaleString()} lost re-check take-down(s) of Oct 5-11: ${lostRestore.passed.length.toLocaleString()} passed the restore bar (${published.dryRun ? "would restore" : `${lostRestore.restored.toLocaleString()} restored`}), ${lostRestore.failed.length.toLocaleString()} failed, ${lostRestore.skipped.length.toLocaleString()} skipped.`
          : "";
      const pageCopyRestoreNote =
        pageCopyRestore.restored.length > 0
          ? ` ${published.dryRun ? "Would restore" : "Restored"} ${pageCopyRestore.restored.length.toLocaleString()} page cop(ies) whose kept copy came down.`
          : "";
      const crossPageNote =
        crossPageRestore.restored.length > 0
          ? ` ${published.dryRun ? "Would restore" : "Restored"} ${crossPageRestore.restored.length.toLocaleString()} live fee(s) another page's price had superseded.`
          : "";
      const resourceCount = published.dryRun
        ? { linked: sourceLinkResource.resources.filter((fee) => !fee.restore).length, restored: sourceLinkResource.resources.filter((fee) => fee.restore).length }
        : { linked: sourceLinkResource.linked, restored: sourceLinkResource.restored };
      const linkDriftNote =
        linkDrift.repoints.length + linkDrift.archived.length + linkDrift.flagged > 0
          ? ` ${linkDrift.dryRun ? "Would re-point" : "Re-pointed"} ${linkDrift.repoints.length.toLocaleString()} live fee link(s) that opened another page to their own document; ${linkDrift.flagged.toLocaleString()} that do not trace there flagged for a second look, ${linkDrift.archived.length.toLocaleString()} ${linkDrift.dryRun ? "would be archived" : "archived"}.`
          : "";
      const sourceLinkFillNote =
        sourceLinkFill.fills.length > 0
          ? ` ${published.dryRun ? "Would link" : "Linked"} ${sourceLinkFill.fills.length.toLocaleString()} live fee(s) with no link to their own document.`
          : "";
      const resourceNote =
        resourceCount.linked + resourceCount.restored > 0
          ? ` ${published.dryRun ? "Would re-source" : "Re-sourced"} ${(resourceCount.linked + resourceCount.restored).toLocaleString()} fee(s) with no traceable document from a stored document of their own institution (${resourceCount.restored.toLocaleString()} ${published.dryRun ? "would be restored" : "restored"}).`
          : "";
      const restoreRecheckNote =
        restoreRecheck.failing.length > 0 || restoreRecheck.passing > 0
          ? ` Second look on ${restoreRecheck.unchecked.toLocaleString()} unchecked restore(s): ${restoreRecheck.passing.toLocaleString()} clear the restore bar, ${restoreRecheck.failing.length.toLocaleString()} fail it, ${restoreRecheck.rolledBack.length.toLocaleString()} ${published.dryRun ? "would be archived" : "archived"}.`
          : "";
      const closedNote =
        closedInstitution.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${closedInstitution.rolledBack.length.toLocaleString()} live fee(s) of ${closedInstitution.institutions.toLocaleString()} institution(s) that no longer operate.`
          : "";
      const articleNote =
        articlePage.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${articlePage.rolledBack.length.toLocaleString()} fee(s) read from an article page, not a fee schedule.`
          : "";
      const productNote =
        productPage.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${productPage.rolledBack.length.toLocaleString()} $0 fee(s) read from a product page's benefits, not a fee schedule.`
          : "";
      const productConflictNote =
        productPageConflict.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${productPageConflict.rolledBack.length.toLocaleString()} product-page fee(s) the bank's own schedule prices differently.`
          : productPageConflict.conflicts > 0 && !productPageConflict.live
            ? ` Flagged ${productPageConflict.conflicts.toLocaleString()} product-page fee(s) the bank's own schedule prices differently (logged; the takedown is off until a hand check).`
            : "";
      const crossPageConflictNote =
        crossPage.rolledBack.length > 0
          ? ` ${published.dryRun ? "Would archive" : "Archived"} ${crossPage.rolledBack.length.toLocaleString()} older price(s) for a product another current page prices differently.`
          : "";
      const categoryGuardNote =
        categoryGuardRollbacks > 0
          ? ` ${published.dryRun ? "Would roll back" : "Rolled back"} ${categoryGuardRollbacks.toLocaleString()} live fee(s) whose name contradicts their category.`
          : "";
      const guardRefileNote =
        categoryGuard.liveRefiledFees > 0
          ? ` ${published.dryRun ? "Would re-file" : "Re-filed"} ${categoryGuard.liveRefiledFees.toLocaleString()} live fee(s) under the type their name names.`
          : "";
      const guardRequeueNote =
        guardRequeue.requeued.length > 0
          ? ` ${published.dryRun ? "Would re-queue" : "Re-queued"} ${guardRequeue.requeued.length.toLocaleString()} guard-rejected row(s) today's guard passes.`
          : "";
      const companionNote =
        companionRollbacks.length > 0
          ? ` ${published.dryRun ? "Would roll back" : "Rolled back"} ${companionRollbacks.length.toLocaleString()} live fee(s) read from pages that are not consumer fee pages (loan or HELOC documents).`
          : "";
      const recheckNote =
        (recheckRollbacks > 0
          ? ` ${published.dryRun ? "Would roll back" : "Rolled back"} ${recheckRollbacks.toLocaleString()} live fee(s) today's Knox rules no longer read from their document, after a 12-hour second look.`
          : "") +
        ((rulesRecheck?.flagged ?? 0) > 0
          ? ` ${published.dryRun ? "Would flag" : "Flagged"} ${(rulesRecheck?.flagged ?? 0).toLocaleString()} live fee(s) today's Knox rules no longer read for a 12-hour second look (still live).`
          : "") +
        (recheckRestores > 0
          ? ` ${published.dryRun ? "Would restore" : "Restored"} ${recheckRestores.toLocaleString()} earlier re-check takedown(s) today's Knox rules read again.`
          : "");
      const sourceNote = sourceCheckReceiptNote(sourceCheck, published.dryRun);
      const newerCopyNote = newerCopyReceiptNote(newerCopy, published.dryRun);
      const refreshNote =
        refreshCopy.refreshed > 0
          ? ` ${published.dryRun ? "Would move" : "Moved"} ${refreshCopy.refreshed.toLocaleString()} live fee(s) to the current copy of their page (same name and amount).`
          : "";
      const repointNote =
        currentCopyRepoint.eligible > 0
          ? currentCopyRepoint.live && !published.dryRun
            ? ` Re-pointed ${currentCopyRepoint.repointed.toLocaleString()} live fee(s) to the current copy of their page (publish had skipped that copy's row as identical).`
            : ` Would re-point ${currentCopyRepoint.eligible.toLocaleString()} live fee(s) to the current copy of their page (publish skipped that copy's row as identical; ${currentCopyRepoint.live ? "dry run" : "PUBLISH_REPOINT_CURRENT_COPY_LIVE off"}).`
          : "";
      const currentCopyNote =
        currentCopy.failing > 0 || currentCopy.takenDown.length > 0
          ? ` Current-copy check: ${currentCopy.failing.toLocaleString()} live fee(s) not restated at their price on the current copy of their page (${currentCopy.flagged.toLocaleString()} newly flagged for a second look), ${currentCopy.takenDown.length.toLocaleString()} archived.`
          : "";
      const duplicateNote =
        duplicateCollapses.length > 0
          ? ` ${published.dryRun ? "Would close" : "Closed"} ${duplicateCollapses.length.toLocaleString()} duplicate live fee(s).`
          : "";
      const frequencyNote =
        (frequencyFill.filled.length > 0
          ? ` ${published.dryRun ? "Would set" : "Set"} the frequency of ${frequencyFill.filled.length.toLocaleString()} live fee(s) from their own schedule row (${frequencyFill.filled.filter((row) => row.from == null).length.toLocaleString()} blank).`
          : "") +
        (frequencyFill.held.length > 0
          ? ` ${published.dryRun ? "Would hold" : "Held"} ${frequencyFill.held.length.toLocaleString()} live NSF or overdraft fee(s) whose own line prices them by the period.`
          : "") +
        (frequencyFill.planWouldHold.length > 0
          ? ` Overdraft plan hold (switch off): ${frequencyFill.planWouldHold.length.toLocaleString()} live optional overdraft plan fee(s) priced by the period beside the bank's per-item fee would be held.`
          : "");
      return {
        status: "completed",
        summary: `Hamilton published ${published.publishedFees.toLocaleString()} verified fee observations from ${published.processedVerifiedFees.toLocaleString()} selected rows (${published.skippedFees.toLocaleString()} skipped).${(published.identityDeferredFees ?? 0) > 0 ? ` ${published.identityDeferredFees!.toLocaleString()} deferred because selected verification or identity changed; left pending for a stable read.` : ""}${(published.evidenceDeferredFees ?? 0) > 0 ? ` ${published.evidenceDeferredFees!.toLocaleString()} left pending because required publication evidence was unavailable.` : ""}${published.evidenceCheck?.readState === "unavailable" ? " Publication evidence reads were incomplete; known independent decisions remain recorded separately." : ""}${(published.internationalDeferredFees ?? 0) > 0 ? ` ${published.internationalDeferredFees!.toLocaleString()} international wire rows left pending because their source direction or live comparison is unresolved.` : ""}${published.heldInstitutions.length > 0 ? ` Held ${published.heldFees.toLocaleString()} rows from ${published.heldInstitutions.length.toLocaleString()} institutions with fewer than ${published.minInstitutionFees} fees.` : ""}${outlierNote}${foldNote}${handRefileNote}${offTaxonomyNote}${limitNote}${businessNote}${sameLineNote}${otherBankNote}${evalVerdictNote}${closedNote}${articleNote}${productNote}${productConflictNote}${crossPageConflictNote}${categoryGuardNote}${guardRefileNote}${guardRequeueNote}${companionNote}${newerCopyNote}${refreshNote}${repointNote}${currentCopyNote}${nameRetidy.renames.length > 0 ? ` ${published.dryRun ? "Would tidy" : "Tidied"} ${nameRetidy.renames.length.toLocaleString()} run-on live fee name(s).` : ""}${accountNames.renames.length > 0 ? ` ${published.dryRun ? "Would name" : "Named"} ${accountNames.renames.length.toLocaleString()} generic live monthly fee(s) by their account.` : ""}${recheckNote}${restoreRecheckNote}${lostRestoreNote}${crossPageNote}${pageCopyRestoreNote}${resourceNote}${sourceLinkFillNote}${linkDriftNote}${sourceNote}${duplicateNote}${frequencyNote}${indexRefresh?.refreshed ? ` Index refreshed: ${indexRefresh.categories} categories.` : ""}`,
        detail: {
          selected_verified_fees: published.selectedVerifiedFees,
          processed_verified_fees: published.processedVerifiedFees,
          published_fees: published.publishedFees,
          skipped_verified_fees: published.skippedFees,
          identity_deferred_verified_fees: published.identityDeferredFees ?? 0,
          evidence_deferred_verified_fees: published.evidenceDeferredFees ?? 0,
          publication_evidence_check: published.evidenceCheck ?? null,
          international_scope_deferred_verified_fees: published.internationalDeferredFees ?? 0,
          publication_international_scope_check: published.internationalCheck ?? null,
          superseded_fees: published.supersededFees,
          outlier_rollbacks: outlierRollbacks.length,
          outlier_restores: outlierRestores.length,
          off_taxonomy_restores: offTaxonomyRestores.length,
          outlier_rollback_samples: outlierRollbacks.slice(0, 10).map((rollback) => ({
            fee_published_id: rollback.feePublishedId,
            institution_id: rollback.institutionId,
            canonical_fee_key: rollback.canonicalFeeKey,
            fee_name: rollback.feeName,
            amount: rollback.amount,
            reason: rollback.reason,
          })),
          taxonomy_fold: taxonomyFold,
          off_taxonomy_rollbacks: offTaxonomyRollbacks.length,
          off_taxonomy_rollback_samples: offTaxonomyRollbacks.slice(0, 10).map((rollback) => ({
            fee_published_id: rollback.feePublishedId,
            institution_id: rollback.institutionId,
            canonical_fee_key: rollback.canonicalFeeKey,
            fee_name: rollback.feeName,
            amount: rollback.amount,
          })),
          business_schedule: {
            business_fees: businessSchedule.businessFees,
            with_consumer_fee: businessSchedule.withConsumerFee,
            flagged: businessSchedule.flagged,
            waiting: businessSchedule.waiting,
            rolled_back: businessSchedule.rolledBack.length,
            restored: businessSchedule.restored,
          },
          same_line_duplicates: {
            candidates: sameLineDuplicates.candidates,
            duplicates: sameLineDuplicates.duplicates,
            flagged: sameLineDuplicates.flagged,
            waiting: sameLineDuplicates.waiting,
            rolled_back: sameLineDuplicates.rolledBack.length,
            restored: sameLineDuplicates.restored,
          },
          other_bank_document: {
            other_bank_fees: otherBank.otherBankFees,
            names_own_bank: otherBank.namesOwnBank,
            flagged: otherBank.flagged,
            waiting: otherBank.waiting,
            unconfirmed_host_fees: otherBank.unconfirmedHostFees,
            unconfirmed_host_flagged: otherBank.unconfirmedHostFlagged,
            unconfirmed_host_waiting: otherBank.unconfirmedHostWaiting,
            rolled_back: otherBank.rolledBack.length,
            links_cleared: otherBank.linksCleared,
          },
          hand_amount_correction: {
            corrected: handAmounts.corrected.map((fix) => ({ fee_published_id: fix.feePublishedId, from: fix.from, to: fix.to })),
            rejected_twins: handAmounts.rejectedTwins,
            skipped: handAmounts.skipped.length,
          },
          account_type_hold: {
            held_live: accountTypeHold.heldLive.length,
            held_waiting: accountTypeHold.heldWaiting.length,
            restored_held: accountTypeHold.restoredHeld.length,
            typed_rejected: accountTypeHold.typedRejected.length,
            checked_untyped: accountTypeHold.checkedUntyped,
            recheck_no_product: accountTypeHold.recheckNoProduct,
            // #1672: with ACCOUNT_TYPE_COLUMN_READ_LIVE off, a dry run's column-read holds (fee ids).
            column_shadow: accountTypeHold.columnShadow.map((hold) => ({ fee_published_id: hold.feePublishedId, fee_verified_id: hold.feeVerifiedId, account_type: hold.accountType, product_name: hold.productName })),
            error: accountTypeHold.error,
          },
          cut_name_duplicate: {
            taken_down: cutNameDuplicates.takenDown.map((item) => ({ fee_published_id: item.feePublishedId, kept_fee_published_id: item.keepFeePublishedId })),
            skipped: cutNameDuplicates.skipped.length,
            error: cutNameDuplicates.error,
          },
          hand_takedown: {
            taken_down: handTakedowns.takenDown.map((item) => ({ fee_published_id: item.feePublishedId, reason: item.reason })),
            skipped: handTakedowns.skipped.length,
            waiting_rejected: handTakedowns.waitingRejected.length,
            returns_live: handTakedowns.returnsLive,
            returns: handTakedowns.returns.map((item) => ({ fee_published_id: item.feePublishedId, reason: item.reason })),
            error: handTakedowns.error,
          },
          hand_audience_fix: {
            fixed: handAudience.fixed.map((item) => ({ fee_published_id: item.feePublishedId, from: item.from, to: item.to })),
            skipped: handAudience.skipped.length,
            error: handAudience.error,
          },
          eval_verdict: {
            eval_matched: evalVerdicts.evalMatched,
            eval_changed: evalVerdicts.evalChanged,
            rule_failing: evalVerdicts.ruleFailing,
            deferred: evalVerdicts.deferred,
            deferred_ids: evalVerdicts.deferredIds,
            flagged: evalVerdicts.flagged,
            waiting: evalVerdicts.waiting,
            rolled_back: evalVerdicts.rolledBack.length,
            flags: evalVerdicts.flags,
            flag_samples: evalVerdicts.flagSamples.slice(0, 10).map((fee) => ({
              fee_published_id: fee.feePublishedId,
              flag: fee.flag,
              canonical_fee_key: fee.canonicalFeeKey,
              fee_name: fee.feeName,
              amount: fee.amount,
            })),
            samples: evalVerdicts.rolledBack.slice(0, 11).map((fee) => ({
              fee_published_id: fee.feePublishedId,
              fee_name: fee.feeName,
              reason: fee.reason,
            })),
          },
          cross_page_restore: {
            superseded: crossPageRestore.superseded,
            cross_page: crossPageRestore.crossPage,
            restored: crossPageRestore.restored.length,
            failing: crossPageRestore.failing.length,
            business_left_down: crossPageRestore.businessLeftDown,
          },
          source_link_resource: {
            on: sourceLinkResource.on,
            candidates: sourceLinkResource.candidates,
            linked: resourceCount.linked,
            restored: resourceCount.restored,
            misses: sourceLinkResource.misses.map((fee) => ({ fee_published_id: fee.feePublishedId, taken_down: fee.takenDown, why: fee.why })),
            error: sourceLinkResource.error,
            changes: sourceLinkResource.resources.map((fee) => ({
              fee_published_id: fee.feePublishedId,
              action: fee.restore ? "restored" : "resourced",
              source_document_id: fee.sourceDocumentId,
              url: fee.url,
            })),
          },
          change_pairing: {
            unpaired: changePairing.unpaired,
            like_for_like: changePairing.likeForLike,
            cross_page: changePairing.crossPage,
            lists_both: changePairing.listsBoth,
            no_pair: changePairing.noPair,
            written: changePairing.written,
          },
          lost_recheck_restore: {
            candidates: lostRestore.candidates,
            passed: lostRestore.passed.length,
            restored: lostRestore.restored,
            failed: lostRestore.failed.length,
            skipped: lostRestore.skipped.length,
          },
          restore_recheck: {
            unchecked: restoreRecheck.unchecked,
            without_text: restoreRecheck.withoutText,
            passing: restoreRecheck.passing,
            failing: restoreRecheck.failing.length,
            flagged: restoreRecheck.flagged,
            waiting: restoreRecheck.waiting,
            rolled_back: restoreRecheck.rolledBack.length,
          },
          closed_institution: {
            live_fees: closedInstitution.liveFees,
            institutions: closedInstitution.institutions,
            rolled_back: closedInstitution.rolledBack.length,
          },
          article_page: {
            article_fees: articlePage.articleFees,
            flagged: articlePage.flagged,
            waiting: articlePage.waiting,
            rolled_back: articlePage.rolledBack.length,
          },
          cross_page_conflict: {
            fees_checked: crossPage.pairsChecked,
            conflicts: crossPage.conflicts,
            flagged: crossPage.flagged,
            waiting: crossPage.waiting,
            rolled_back: crossPage.rolledBack.length,
          },
          product_page_conflict: {
            live: productPageConflict.live,
            conflicts: productPageConflict.conflicts,
            flagged: productPageConflict.flagged,
            waiting: productPageConflict.waiting,
            rolled_back: productPageConflict.rolledBack.length,
          },
          product_page: {
            enabled: productPage.enabled,
            product_fees: productPage.productFees,
            flagged: productPage.flagged,
            waiting: productPage.waiting,
            rolled_back: productPage.rolledBack.length,
          },
          limit_rollbacks: limitRollbacks.length,
          limit_rollback_samples: limitRollbacks.slice(0, 10).map((rollback) => ({
            fee_published_id: rollback.feePublishedId,
            institution_id: rollback.institutionId,
            canonical_fee_key: rollback.canonicalFeeKey,
            fee_name: rollback.feeName,
            amount: rollback.amount,
            reason: rollback.reason,
          })),
          guard_requeue: {
            scanned: guardRequeue.scanned,
            requeued: guardRequeue.requeued.length,
            still_failing: guardRequeue.stillFailing,
            guard_version: guardRequeue.guardVersion,
            samples: guardRequeue.requeued.slice(0, 10).map((fee) => ({
              fee_verified_id: fee.feeVerifiedId,
              institution_id: fee.institutionId,
              canonical_fee_key: fee.canonicalFeeKey,
              fee_name: fee.feeName,
              publish_name: fee.publishName,
            })),
          },
          category_guard_rollbacks: categoryGuardRollbacks,
          category_guard_failing: categoryGuard.failingFees,
          category_guard_live_refiled: categoryGuard.liveRefiledFees,
          category_guard_version: categoryGuard.guardVersion,
          category_guard_heading_read_failed: categoryGuard.headingReadFailed,
          category_guard_box_section_read_failed: categoryGuard.boxSectionReadFailed,
          category_guard_collection_section_read_failed: categoryGuard.collectionSectionReadFailed,
          // v70: live card-product misfiles held live while CARD_PRODUCT_TAKEDOWN_LIVE is off (0 while on).
          category_guard_card_product_pending: categoryGuard.cardProductPending,
          category_guard_card_product_samples: categoryGuard.cardProductPendingSamples.slice(0, 10),
          category_guard_samples: categoryGuard.failures.slice(0, 10).map((failure) => ({
            fee_published_id: failure.feePublishedId,
            institution_id: failure.institutionId,
            canonical_fee_key: failure.canonicalFeeKey,
            fee_name: failure.feeName,
            amount: failure.amount,
            code: failure.code,
          })),
          companion_retire_rollbacks: companionRollbacks.length,
          companion_retire_rejected_verified: companionRetire.rejectedVerified,
          companion_retire_samples: companionRollbacks.slice(0, 10).map((rollback) => ({
            fee_published_id: rollback.feePublishedId,
            institution_id: rollback.institutionId,
            canonical_fee_key: rollback.canonicalFeeKey,
            fee_name: rollback.feeName,
            amount: rollback.amount,
            companion_source_id: rollback.companionSourceId,
          })),
          imported_twin_checked: importedTwins.checked,
          imported_twin_linked: importedTwins.linked,
          source_link_fill: {
            on: sourceLinkFill.on,
            scanned: sourceLinkFill.scanned,
            filled: sourceLinkFill.fills.length,
            untraceable_left_live: sourceLinkFill.untraceable,
            error: sourceLinkFill.error,
            fills: sourceLinkFill.fills.map((fee) => ({ fee_published_id: fee.feePublishedId, source_document_id: fee.sourceDocumentId, url: fee.url })),
          },
          source_link_drift: {
            live: linkDrift.live,
            dry_run: linkDrift.dryRun,
            scanned: linkDrift.scanned,
            repointed: linkDrift.repoints.length,
            flagged_for_second_look: linkDrift.flagged,
            awaiting_second_look: linkDrift.waiting,
            archived: linkDrift.archived.length,
            skipped: linkDrift.skipped,
            error: linkDrift.error,
            repoints: linkDrift.repoints.slice(0, 50).map((fee) => ({ fee_published_id: fee.feePublishedId, from: fee.from, to: fee.to })),
            failing: linkDrift.failing.slice(0, 50).map((fee) => ({ fee_published_id: fee.feePublishedId, link: fee.link, reason: fee.reason })),
          },
          identical_copy_documents: identicalCopy.documents,
          identical_copy_rows_moved: identicalCopy.rowsMoved,
          extraction_note_move: { moved: extractionNotes.moved, remaining: extractionNotes.remaining },
          name_retidy: {
            institutions_checked: nameRetidy.institutionsChecked,
            messy_names: nameRetidy.messyFees,
            renamed: nameRetidy.renames.length,
            skipped: nameRetidy.skipped,
          },
          account_names: {
            institutions_checked: accountNames.institutionsChecked,
            generic_names: accountNames.genericFees,
            renamed: accountNames.renames.length,
            skipped: accountNames.skipped,
          },
          lineup_correct: {
            documents_checked: lineupCorrect.documentsChecked,
            rows_checked: lineupCorrect.rowsChecked,
            rows_corrected: lineupCorrect.corrected.length,
          },
          refresh_copy_checked: refreshCopy.checked,
          refresh_copy_refreshed: refreshCopy.refreshed,
          refresh_copy_moved_page: refreshCopy.movedPage ?? 0,
          refresh_copy_skipped: refreshCopy.skipped,
          refresh_copy_samples: refreshCopy.samples.slice(0, 10),
          current_copy_repoint: {
            live: currentCopyRepoint.live,
            checked: currentCopyRepoint.checked,
            eligible: currentCopyRepoint.eligible,
            repointed: currentCopyRepoint.repointed,
            skipped: currentCopyRepoint.skipped,
            samples: currentCopyRepoint.samples.slice(0, 10),
          },
          current_copy: {
            documents_checked: currentCopy.documentsChecked,
            unrecognized: currentCopy.unrecognized,
            not_judged: currentCopy.notJudged,
            stated: currentCopy.stated,
            failing: currentCopy.failing,
            flagged: currentCopy.flagged,
            waiting: currentCopy.waiting,
            cleared: currentCopy.cleared,
            taken_down: currentCopy.takenDown.length,
            confirm_live: currentCopy.confirmLive,
          },
          newer_copy_live: newerCopy.live,
          newer_copy_documents: newerCopy.documentsChecked,
          newer_copy_unrecognized: newerCopy.unrecognized,
          newer_copy_still_stated: newerCopy.stillStated,
          newer_copy_still_named: newerCopy.stillNamed,
          newer_copy_retired: newerCopy.retired.length,
          newer_copy_restored: newerCopy.restored,
          newer_copy_proposed_restores: newerCopy.proposedRestores,
          newer_copy_blocked_restores: newerCopy.blockedRestores,
          newer_copy_restore_block_reasons: newerCopy.restoreBlockReasons,
          newer_copy_not_updated_restores: newerCopy.notUpdatedRestores,
          newer_copy_write_failed: newerCopy.writeFailed,
          newer_copy_failed_restores: newerCopy.failedRestores,
          newer_copy_samples: newerCopy.retired.slice(0, 10).map((fee) => ({
            fee_published_id: Number(fee.fee_published_id),
            institution_id: Number(fee.institution_id),
            older_document_id: Number(fee.source_document_id),
            newer_document_id: Number(fee.newer_document_id),
            canonical_fee_key: fee.canonical_fee_key,
            fee_name: fee.fee_name,
            amount: fee.amount == null ? null : Number(fee.amount),
          })),
          rules_recheck_documents: rulesRecheck?.documentsChecked ?? 0,
          rules_recheck_fees: rulesRecheck?.liveFeesChecked ?? 0,
          rules_recheck_rollbacks: recheckRollbacks,
          rules_recheck_flagged: rulesRecheck?.flagged ?? 0,
          rules_recheck_waiting: rulesRecheck?.waitingSecondLook ?? 0,
          rules_recheck_restores: recheckRestores,
          rules_recheck_samples: (rulesRecheck?.rollbacks ?? []).slice(0, 10).map((rollback) => ({
            fee_published_id: rollback.feePublishedId,
            institution_id: rollback.institutionId,
            source_document_id: rollback.sourceDocumentId,
            canonical_fee_key: rollback.canonicalFeeKey,
            fee_name: rollback.feeName,
            amount: rollback.amount,
          })),
          account_type_hold_feedback: {
            on: holdFeedback.on,
            due: holdFeedback.due,
            zeroed: holdFeedback.zeroed,
            // #1680: the hold's old release rows still labelled wrong / wrong_category.
            release_relabel: {
              on: holdFeedback.release.on,
              due: holdFeedback.release.due,
              relabeled: holdFeedback.release.relabeled,
            },
            error: holdFeedback.error,
          },
          learning_feedback: feedbackSync.ready
            ? {
                takedowns: feedbackSync.takedowns,
                restores: feedbackSync.restores,
                category_rejects: feedbackSync.categoryRejects,
                answer_key_fees: feedbackSync.answerKeyFees,
                written: feedbackSync.written,
                relabeled: feedbackSync.relabeled,
              }
            : false,
          source_check_status: sourceCheck?.status ?? null,
          source_check_failed_phase: sourceCheck?.failedPhase ?? null,
          source_check_error: sourceCheck?.error ?? null,
          source_check_institutions: sourceCheck?.institutionsChecked ?? 0,
          source_check_fees: sourceCheck?.liveFeesChecked ?? 0,
          source_check_traced: sourceCheck?.traced ?? 0,
          source_check_relinked: sourceCheck?.relinked ?? 0,
          source_check_takedowns: sourceTakedowns,
          source_check_restored: sourceCheck?.restored ?? 0,
          source_check_samples: (sourceCheck?.takedowns ?? []).slice(0, 10).map((row) => ({
            fee_published_id: row.feePublishedId,
            institution_id: row.institutionId,
            canonical_fee_key: row.canonicalFeeKey,
            fee_name: row.feeName,
            amount: row.amount,
            reason: row.reason,
          })),
          frequency_fills: frequencyFill.filled.length,
          frequency_holds: frequencyFill.held.length,
          // #1360: the overdraft plan hold's dry run while OVERDRAFT_PLAN_HOLD_LIVE is off.
          frequency_plan_would_hold: frequencyFill.planWouldHold.map((row) => ({
            fee_published_id: row.feePublishedId,
            institution_id: row.institutionId,
            amount: row.amount,
            frequency: row.frequency,
            source_line: row.sourceLine,
          })),
          frequency_fill_scanned: frequencyFill.scanned,
          frequency_fill_error: frequencyFill.writeError,
          frequency_fill_samples: frequencyFill.filled.slice(0, 10).map((row) => ({
            fee_published_id: row.feePublishedId,
            from: row.from,
            frequency: row.frequency,
            source_line: row.sourceLine.slice(0, 120),
          })),
          duplicate_collapses: duplicateCollapses.length,
          // #1069 step 1 (shadow while `live` is false): rows this step published that the exact
          // duplicate collapse would close, and how many the step's own late collapse did close.
          publish_duplicate_check: {
            live: published.duplicateCheck.live,
            with_live_copy: published.duplicateCheck.withLiveCopy,
            would_refuse: published.duplicateCheck.wouldRefuse,
            refused: published.duplicateCheck.refused,
            would_replace: published.duplicateCheck.wouldReplace,
            closed_by_late_collapse: published.results.filter(
              (result) =>
                result.exactDuplicate?.kind === "refuse" &&
                result.feePublishedId != null &&
                lateDuplicateCollapses.some((row) => row.feePublishedId === result.feePublishedId),
            ).length,
            samples: published.duplicateCheck.samples,
          },
          // #1069 step 2 (shadow while `live` is false): rows this step was about to publish that
          // the other-bank, unconfirmed-host or business-schedule sweep would take down.
          publish_sweep_check: {
            live: published.sweepCheck.live,
            would_refuse: published.sweepCheck.wouldRefuse,
            refused: published.sweepCheck.refused,
            by_rule: published.sweepCheck.byRule,
            error: published.sweepCheck.error,
            samples: published.sweepCheck.samples,
          },
          // Rows this step was about to publish that the page-copy collapse would close (page-copy-refuse.ts).
          page_copy_check: {
            live: published.pageCopyCheck.live,
            would_refuse: published.pageCopyCheck.wouldRefuse,
            refused: published.pageCopyCheck.refused,
            samples: published.pageCopyCheck.samples,
          },
          // #1876: rows this step was about to publish that are a second read of a live fee's printed line (same-line-read.ts).
          same_line_read_check: {
            live: published.sameLineReadCheck.live,
            would_refuse: published.sameLineReadCheck.wouldRefuse,
            refused: published.sameLineReadCheck.refused,
            samples: published.sameLineReadCheck.samples,
          },
          // A re-read of a live fee's line under another product (product-split.ts): merged when its switch is on.
          product_split_check: {
            live: published.productSplitCheck.live,
            matched: published.productSplitCheck.matched,
            read_wins: published.productSplitCheck.readWins,
            live_wins: published.productSplitCheck.liveWins,
            samples: published.productSplitCheck.samples,
          },
          // A re-read of a live fee's line under another category (reread-category-move.ts): supersedes it when its switch is on.
          reread_category_move_check: {
            live: published.rereadCategoryMoveCheck.live,
            matched: published.rereadCategoryMoveCheck.matched,
            superseded: published.rereadCategoryMoveCheck.superseded,
            samples: published.rereadCategoryMoveCheck.samples,
          },
          near_name_collapse: {
            live: nearNameCollapse.live,
            documents: nearNameCollapse.documents,
            pairs: nearNameCollapse.pairs,
            apart_on_page: nearNameCollapse.apartOnPage,
            not_printed: nearNameCollapse.notPrinted,
            no_text: nearNameCollapse.noText,
            [nearNameCollapse.live && run.runKind !== "dry_run" ? "closed" : "would_close"]: nearNameCollapse.collapses.length,
            samples: nearNameCollapse.collapses.slice(0, 10).map((row) => ({
              fee_published_id: row.feePublishedId,
              fee_name: row.feeName,
              kept_fee_published_id: row.keptFeePublishedId,
              kept_fee_name: row.keptFeeName,
              source_document_id: row.sourceDocumentId,
              amount: row.amount,
            })),
          },
          page_copy_restore: {
            ...(pageCopyRestore.error ? { error: pageCopyRestore.error } : {}),
            kept_down: pageCopyRestore.keptDown,
            carried_on: pageCopyRestore.carriedOn,
            kept_judged: pageCopyRestore.keptJudged,
            failing: pageCopyRestore.failing.length,
            [run.runKind === "dry_run" ? "would_restore" : "restored"]: pageCopyRestore.restored.length,
            samples: pageCopyRestore.restored.slice(0, 10).map((fee) => ({
              fee_published_id: fee.feePublishedId,
              kept_fee_published_id: fee.keptFeePublishedId,
              fee_name: fee.feeName,
              amount: fee.amount,
            })),
          },
          page_copy_collapse: {
            live: pageCopyCollapse.live,
            ...(pageCopyCollapse.error ? { error: pageCopyCollapse.error } : {}),
            institutions: pageCopyCollapse.institutions,
            pairs: pageCopyCollapse.pairs,
            apart_on_page: pageCopyCollapse.apartOnPage,
            unproven: pageCopyCollapse.unproven,
            other_document: pageCopyCollapse.otherDocument,
            renamed: pageCopyCollapse.renamed,
            [pageCopyCollapse.live && run.runKind !== "dry_run" ? "closed" : "would_close"]: pageCopyCollapse.collapses.length,
            samples: pageCopyCollapse.collapses.slice(0, 10).map((row) => ({
              fee_published_id: row.feePublishedId,
              fee_name: row.feeName,
              source_document_id: row.sourceDocumentId,
              kept_fee_published_id: row.keptFeePublishedId,
              kept_fee_name: row.keptFeeName,
              kept_source_document_id: row.keptSourceDocumentId,
              amount: row.amount,
              ...(row.renamed ? { renamed: true } : {}),
            })),
            renamed_samples: pageCopyCollapse.collapses.filter((row) => row.renamed).slice(0, 10).map((row) => ({
              fee_published_id: row.feePublishedId,
              fee_name: row.feeName,
              kept_fee_published_id: row.keptFeePublishedId,
              kept_fee_name: row.keptFeeName,
              amount: row.amount,
            })),
            [pageCopyCollapse.live && run.runKind !== "dry_run" ? "kept_names_carried" : "would_carry_kept_name"]: pageCopyCollapse.collapses.filter((row) => row.keptNewName).length,
            carried_name_samples: pageCopyCollapse.collapses.filter((row) => row.keptNewName).slice(0, 10).map((row) => ({
              kept_fee_published_id: row.keptFeePublishedId,
              kept_fee_name: row.keptFeeName,
              kept_new_name: row.keptNewName,
              amount: row.amount,
            })),
          },
          duplicate_collapse_samples: duplicateCollapses.slice(0, 10).map((row) => ({
            fee_published_id: row.feePublishedId,
            kept_fee_published_id: row.keptFeePublishedId,
            institution_id: row.institutionId,
            canonical_fee_key: row.canonicalFeeKey,
            fee_name: row.feeName,
            amount: row.amount,
          })),
          published_free_fees: published.zeroFeesPublished,
          outcomes: published.outcomes,
          learning_log: published.learning,
          publish_limit: published.limit,
          publish_time_box: {
            deadline_ms: PUBLISH_ROW_DEADLINE_MS,
            top_up_deadline_ms: PUBLISH_TOP_UP_DEADLINE_MS,
            stopped: published.timeBox.stopped,
            rows_left: published.timeBox.rowsLeft,
            top_up_skipped: published.timeBox.topUpSkipped,
          },
          sweep_ms: sweepMs,
          // Which moved sweeps this step ran (hamilton/publish-sweeps.ts) and what each changed, or
          // in a dry run would change: set beside the `publish-sweeps` dry run's own `sweep_counts`.
          sweep_mode: sweepMode,
          sweep_counts: movedSweepCounts(
            {
              outlierRestores, offTaxonomyRestores, taxonomyFold, outlierRollbacks, offTaxonomyRollbacks, limitRollbacks,
              businessSchedule, sameLineDuplicates, otherBank, evalVerdicts, handAmounts, cutNameDuplicates, accountTypeHold,
              handTakedowns, handAudience, closedInstitution, articlePage, productPage, productPageConflict, crossPage, categoryGuard,
              earlyDuplicateCollapses, nearNameCollapse, pageCopyRestore, pageCopyCollapse, frequencyFill, identicalCopy,
              nameRetidy, extractionNotes, accountNames, lineupCorrect, restoreRecheck, lostRestore, changePairing, crossPageRestore,
              importedTwins, sourceLinkFill, linkDrift, feedbackSync, holdFeedback, pendingFlags,
            },
            (key) => runsMovedSweep(sweepMode, key),
          ),
          phase_ms: {
            sweeps_before: publishRowsStartedAt - publishStartedAt,
            publish_rows: publishRowsEndedAt - publishRowsStartedAt,
            sweeps_after: Date.now() - publishRowsEndedAt,
          },
          publish_min_confidence: published.minConfidence,
          publish_min_institution_fees: published.minInstitutionFees,
          held_thin_fees: published.heldFees,
          held_not_yet_effective_fees: published.editionHeldFees ?? 0,
          held_thin_institutions: published.heldInstitutions.slice(0, 25).map((entry) => ({
            institution_id: entry.institutionId,
            institution_name: entry.institutionName,
            fee_count: entry.feeCount,
            held_rows: entry.heldRows,
          })),
          publish_batch_id: published.batchId,
          dry_run: published.dryRun,
          index_refreshed: indexRefresh?.refreshed ?? false,
          index_categories: indexRefresh?.categories ?? 0,
          institution_results: institutionResults(
            "publish",
            published.results.map((result) => ({ institution_id: result.institutionId, status: result.status, reason: result.reason })),
          ),
          sample_results: published.results.slice(0, 10).map((result) => ({
            fee_verified_id: result.feeVerifiedId,
            identity_deferred: result.identityDeferred ?? false,
            evidence_deferred: result.evidenceDeferred ?? false,
            unavailable_evidence: result.unavailableEvidence ?? [],
            institution_id: result.institutionId,
            fee_name: result.feeName,
            amount: result.amount,
            canonical_fee_key: result.canonicalFeeKey,
            status: result.status,
            reason: result.reason,
            fee_published_id: result.feePublishedId,
            superseded_fee_published_id: result.supersededFeePublishedId,
          })),
        },
      };
    }
    case "category-guard": {
      const guard = await runHamiltonCategoryGuard({
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["category_guard_limit", "limit"]),
        institutionId: numericRunParam(params, ["institution_id"]),
        db: tx,
      });
      const indexRefresh = guard.rolledBackFees > 0 || guard.liveRefiledFees > 0
        ? await refreshFeeIndexCache(tx, { runId: run.id, force: true })
        : null;
      return {
        status: "completed",
        summary: guard.dryRun
          ? `Hamilton category guard (dry run): ${guard.failingFees.toLocaleString()} of ${guard.scannedFees.toLocaleString()} live guarded fees would be rolled back.`
          : `Hamilton category guard rolled back ${guard.rolledBackFees.toLocaleString()} of ${guard.failingFees.toLocaleString()} failing live fees (${guard.scannedFees.toLocaleString()} scanned).${indexRefresh?.refreshed ? ` Index refreshed: ${indexRefresh.categories} categories.` : ""}`,
        detail: {
          scanned_fees: guard.scannedFees,
          failing_fees: guard.failingFees,
          rolled_back_fees: guard.rolledBackFees,
          rejected_verified_fees: guard.rejectedVerifiedFees,
          flagged_fees: guard.flaggedFees,
          awaiting_second_look: guard.awaitingSecondLook,
          restored_fees: guard.restoredFees,
          refiled_fees: guard.refiledFees,
          live_refiled_fees: guard.liveRefiledFees,
          card_product_pending: guard.cardProductPending,
          card_product_pending_samples: guard.cardProductPendingSamples,
          // v84: the heading read failed, so generic monthly charges were judged by name and line only.
          heading_read_failed: guard.headingReadFailed,
          // v87: the box section read failed, so late payments were judged by name and line only.
          box_section_read_failed: guard.boxSectionReadFailed,
          collection_section_read_failed: guard.collectionSectionReadFailed,
          category_guard_limit: guard.limit,
          rollback_batch_id: guard.rollbackBatchId,
          guard_version: guard.guardVersion,
          by_code: guard.byCode,
          by_category: guard.byCategory,
          dry_run: guard.dryRun,
          index_refreshed: indexRefresh?.refreshed ?? false,
          sample_failures: guard.failures.slice(0, 50).map((failure) => ({
            fee_published_id: failure.feePublishedId,
            institution_id: failure.institutionId,
            canonical_fee_key: failure.canonicalFeeKey,
            fee_name: failure.feeName,
            amount: failure.amount,
            code: failure.code,
          })),
        },
      };
    }
    case "audience-relabel": {
      // Darwin's audience decision for live fees verified before migration 47 (#1059).
      const relabel = await runAudienceRelabel(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        // One bounded batch per step; the tick queues the next from `next_after_id` (audience-relabel-schedule.ts).
        afterId: numericRunParam(params, ["after_id"]) ?? 0,
        sampleKey: typeof params.day === "string" ? params.day : null,
        // A run does what it was queued for: a full dry run queued before a deploy never writes.
        // A live batch (hand-queued, or a v4 leftover) only writes while AUDIENCE_V5_LIVE is on;
        // with the switch off it runs as a full dry run and writes nothing.
        mode: (["off", "dry_run_full", "live", "rollback"] as const).includes(params.mode as AudienceRelabelMode)
          ? (params.mode === "live" && !AUDIENCE_RELABEL_V5_LIVE ? "dry_run_full" : (params.mode as AudienceRelabelMode))
          : undefined,
      });
      const changed = relabel.relabeled + relabel.restored;
      // The full dry run's last batch adds the chain's totals, the numbers the live switch waits on.
      const totals = relabel.mode === "dry_run_full" && relabel.done
        ? await dryRunFullTotals(tx, relabel, numericRunParam(params, ["after_id"]) ?? 0)
        : null;
      if (totals) {
        await tx`
          INSERT INTO agent_run_events (agent_run_id, step_id, event_type, status, message, detail)
          VALUES (${run.id}, ${step.id}, 'audience_relabel.dry_run_totals', 'completed',
                  ${totalsMessage(totals)},
                  ${JSON.stringify(totals)}::jsonb)
        `;
      }
      const indexRefresh = changed > 0 ? await refreshFeeIndexCache(tx, { runId: run.id, force: true }) : null;
      const counts = Object.entries(relabel.byAudience).map(([audience, n]) => `${n.toLocaleString()} ${audience}`).join(", ");
      const changeCount = (changes: Record<string, number>) => Object.values(changes).reduce((sum, n) => sum + n, 0);
      return {
        status: "completed",
        summary: relabel.mode === "rollback"
          ? `Darwin audience relabel rolled back: ${relabel.restored.toLocaleString()} fees back to their old audience${relabel.dryRun ? " (dry run, nothing written)" : ""}; ${relabel.remaining.toLocaleString()} recorded fees left.`
          : `Darwin audience relabel${relabel.dryRun ? " (dry run, nothing written)" : ""}: ${relabel.fees.toLocaleString()} fees verified as unknown or mixed-schedule both on ${relabel.documents.toLocaleString()} documents (${relabel.feesLive.toLocaleString()} live, ${relabel.feesWaiting.toLocaleString()} waiting to publish); decisions ${counts || "none"}; ${relabel.dryRun ? "would change" : "changes"} ${changeCount(relabel.byChangeLive).toLocaleString()} live fees and ${changeCount(relabel.byChangeWaiting).toLocaleString()} waiting rows. ${relabel.dryRun ? "" : `${relabel.relabeled.toLocaleString()} written, ${relabel.publishedTouched.toLocaleString()} live rows updated.`} ${relabel.remaining.toLocaleString()} documents left${relabel.mode === "off" ? " outside this sample" : ""}.${totals ? ` ${totalsMessage(totals)}` : ""}`.replace(/\s+/g, " ").trim(),
        detail: {
          audience_relabel_version: AUDIENCE_RELABEL_VERSION,
          mode: relabel.mode,
          dry_run: relabel.dryRun,
          documents: relabel.documents,
          fees: relabel.fees,
          by_audience: relabel.byAudience,
          by_source: relabel.bySource,
          by_change: relabel.byChange,
          fees_live: relabel.feesLive,
          fees_waiting: relabel.feesWaiting,
          by_change_live: relabel.byChangeLive,
          by_change_waiting: relabel.byChangeWaiting,
          box_row_changes_live: relabel.boxRowChangesLive,
          box_row_changes_waiting: relabel.boxRowChangesWaiting,
          relabeled: relabel.relabeled,
          published_touched: relabel.publishedTouched,
          restored: relabel.restored,
          dry_run_totals: totals,
          after_id: numericRunParam(params, ["after_id"]) ?? 0,
          next_after_id: relabel.nextAfterId,
          remaining: relabel.remaining,
          done: relabel.done,
          index_refreshed: indexRefresh?.refreshed ?? false,
          samples: relabel.samples,
        },
      };
    }
    case "frequency-fill": {
      // The frequency half of a guard catch-up run (hamilton/guard-catch-up.ts): every live fee,
      // not one lane's, so a frequency fix reaches live rows on the tick after its deploy.
      const fill = await fillBlankFrequencies(tx, {
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
      });
      const blanks = fill.filled.filter((row) => row.from == null).length;
      const cleared = fill.filled.filter((row) => row.frequency == null).length;
      return {
        status: "completed",
        summary: `${fill.dryRun ? "Would set" : "Set"} the frequency of ${fill.filled.length.toLocaleString()} of ${fill.scanned.toLocaleString()} candidate live fees from their own schedule row (${blanks.toLocaleString()} blank, ${cleared.toLocaleString()} cleared)${fill.held.length > 0 ? `, and ${fill.dryRun ? "would hold" : "held"} ${fill.held.length.toLocaleString()} whose own line prices them by the period` : ""}.`,
        detail: {
          frequency_fill_version: FREQUENCY_FILL_VERSION,
          frequency_fill_scanned: fill.scanned,
          frequency_fills: fill.filled.length,
          frequency_holds: fill.held.length,
          frequency_filled_blank: blanks,
          frequency_cleared: cleared,
          dry_run: fill.dryRun,
          frequency_fill_samples: fill.filled.slice(0, 25).map((row) => ({
            fee_published_id: row.feePublishedId,
            institution_id: row.institutionId,
            canonical_fee_key: row.canonicalFeeKey,
            amount: row.amount,
            from: row.from,
            to: row.frequency,
          })),
        },
      };
    }
    case "source-link-repair": {
      // Started by hand (admin, dry run first): live fees with no source link take their own
      // document's URL or come down (hamilton/source-link.ts).
      const repair = await repairSourceLinks(tx, {
        runId: run.id,
        batchId: `agentic-run-${run.id}`,
        dryRun: run.runKind === "dry_run",
        institutionId: numericRunParam(params, ["institution_id"]),
        limit: numericRunParam(params, ["source_link_limit", "limit"]),
      });
      return {
        status: "completed",
        summary: `${repair.resourced.length > 0 ? `${repair.dryRun ? "Would re-source" : "Re-sourced"} ${repair.resourced.length.toLocaleString()} fee(s) from a stored document of their own institution that prints them (${repair.resourced.filter((fee) => fee.restore).length.toLocaleString()} ${repair.dryRun ? "would be restored" : "restored"}). ` : ""}${repair.dryRun ? "Would link" : "Linked"} ${repair.fills.length.toLocaleString()} of ${repair.scanned.toLocaleString()} live fees with no source link to their own document, and ${repair.dryRun ? "would take down" : "took down"} ${repair.takedowns.length.toLocaleString()} with no traceable document.`,
        detail: {
          source_link_version: SOURCE_LINK_VERSION,
          dry_run: repair.dryRun,
          resourced: repair.resourced.map((fee) => ({
            fee_published_id: fee.feePublishedId,
            action: fee.restore ? "restored" : "resourced",
            institution_id: fee.institutionId,
            source_document_id: fee.sourceDocumentId,
            url: fee.url,
            source_line: fee.sourceLine,
          })),
          scanned: repair.scanned,
          filled: repair.fills.length,
          taken_down: repair.takedowns.length,
          takedown_reasons: repair.takedowns.reduce<Record<string, number>>((counts, fee) => {
            counts[fee.reason] = (counts[fee.reason] ?? 0) + 1;
            return counts;
          }, {}),
          takedowns: repair.takedowns.map((fee) => ({
            fee_published_id: fee.feePublishedId,
            institution_id: fee.institutionId,
            canonical_fee_key: fee.canonicalFeeKey,
            amount: fee.amount,
            reason: fee.reason,
          })),
          fill_samples: repair.fills.slice(0, 25).map((fee) => ({
            fee_published_id: fee.feePublishedId,
            institution_id: fee.institutionId,
            source_document_id: fee.sourceDocumentId,
            url: fee.url,
          })),
        },
      };
    }
    case "public-discovery":
    case "public-audit": {
      const audit = await runPublicDiscoveryAudit({
        runId: run.id,
        dryRun: run.runKind === "dry_run",
        limit: numericRunParam(params, ["public_discovery_limit", "route_limit", "limit", "size"]),
        stateCode,
        db: tx,
      });
      return {
        status: "completed",
        summary: `Atlas public discovery checked ${audit.processed.toLocaleString()} of ${audit.selected.toLocaleString()} selected routes (${audit.findings.toLocaleString()} findings, ${audit.criticalFindings.toLocaleString()} critical).`,
        detail: {
          selected_routes: audit.selected,
          processed_routes: audit.processed,
          observed_routes: audit.observed,
          failed_routes: audit.failed,
          public_findings: audit.findings,
          critical_public_findings: audit.criticalFindings,
          warning_public_findings: audit.warningFindings,
          route_templates: audit.routeTemplates,
          public_discovery_limit: audit.limit,
          state_code: stateCode ?? null,
          dry_run: audit.dryRun,
          sample_results: audit.routes.slice(0, 10),
        },
      };
    }
    case "public-cluster": {
      const clusters = await clusterPublicDiscoveryFindings({
        runId: run.id,
        stateCode,
        db: tx,
      });
      return {
        status: "completed",
        summary: `Darwin grouped public discovery into ${clusters.clusters.toLocaleString()} route-template cluster${clusters.clusters === 1 ? "" : "s"} (${clusters.systemicCandidates.toLocaleString()} systemic candidates).`,
        detail: {
          public_discovery_clusters: clusters.clusters,
          systemic_candidates: clusters.systemicCandidates,
          findings_tagged: clusters.findingsTagged,
          critical_public_findings: clusters.criticalFindings,
          state_code: stateCode ?? null,
          sample_clusters: clusters.summaryRows,
        },
      };
    }
    case "public-diagnose": {
      const diagnosis = await summarizePublicDiscoveryDiagnosis({
        runId: run.id,
        stateCode,
        db: tx,
      });
      return {
        status: "completed",
        summary: diagnosis.summary,
        detail: {
          public_findings: diagnosis.findings,
          critical_public_findings: diagnosis.criticalFindings,
          systemic_candidates: diagnosis.systemicCandidates,
          top_issue: diagnosis.topIssue,
          state_code: stateCode ?? null,
        },
      };
    }
    case "daily-brief": {
      const result = await runDailyBrief({ dryRun: run.runKind === "dry_run" });
      return {
        status: "completed",
        summary: result.deliveryStatus === "sent"
          ? `Atlas emailed the morning brief to ${[result.recipient, ...result.cc].join(", ")}.`
          : `Atlas wrote the daily brief but did not email it: ${result.deliveryReason ?? result.deliveryStatus}.`,
        detail: {
          delivery_status: result.deliveryStatus,
          delivery_reason: result.deliveryReason,
          subject: result.brief.subject,
          lines: result.brief.lines,
          needs_you: result.brief.needsYou?.map((item) => ({ id: item.id, severity: item.severity, title: item.title })) ?? null,
          // What the next brief compares against to mark new items, and what the pause held on purpose.
          needs_you_keys: result.brief.needsYouKeys ?? null,
          paused_by_design: result.brief.pausedByDesign ?? [],
          funnel: result.funnel,
          // Hamilton's health check (#1921): each probe's verdict, so a failure is on the run too.
          hamilton_health: result.hamilton ? hamiltonHealthDetail(result.hamilton) : { error: result.hamiltonError },
        },
      };
    }
    case "fee-alert-dispatch": {
      const result = await runFeeAlertDispatch({ dryRun: run.runKind === "dry_run" });
      return {
        status: "completed",
        summary: summarizeFeeAlertDispatch(result),
        detail: { ...result },
      };
    }
    case "briefing-refresh": {
      const institutionId = Number(params.institution_id);
      const result = await runBriefingRefresh({
        dryRun: run.runKind === "dry_run",
        institutionId: Number.isInteger(institutionId) && institutionId > 0 ? institutionId : null,
        runId: run.id,
      });
      const preview =
        result.workspaces === 0 && !result.dryRun
          ? await runBriefingRefresh({ dryRun: true, institutionId: PREVIEW_INSTITUTION_ID })
          : null;
      return {
        status: "completed",
        summary: [summarizeBriefingRefresh(result), preview && `Preview for institution ${PREVIEW_INSTITUTION_ID}: ${summarizeBriefingRefresh(preview)}`]
          .filter(Boolean)
          .join(" "),
        detail: { ...result, preview },
      };
    }
    case "competitor-alerts": {
      const institutionId = Number(params.institution_id);
      const result = await runCompetitorAlerts({
        dryRun: run.runKind === "dry_run",
        institutionId: Number.isInteger(institutionId) && institutionId > 0 ? institutionId : null,
      });
      const preview =
        result.banks === 0 && !result.dryRun
          ? await runCompetitorAlerts({ dryRun: true, institutionId: PREVIEW_INSTITUTION_ID })
          : null;
      return {
        status: "completed",
        summary: [summarizeCompetitorAlerts(result), preview && `Preview for institution ${PREVIEW_INSTITUTION_ID}: ${summarizeCompetitorAlerts(preview)}`]
          .filter(Boolean)
          .join(" "),
        detail: { ...result, preview },
      };
    }
    case "pro-digest": {
      const result = await runProDigest({ dryRun: run.runKind === "dry_run" });
      return {
        status: "completed",
        summary: summarizeProDigest(result),
        detail: { ...result },
      };
    }
    case "pro-seat-check": {
      const result = await runProSeatCheck({ dryRun: run.runKind === "dry_run" });
      // A failed check fails the step, so it shows red on the run ledger.
      if (!result.passed && !result.dryRun) throw new Error(summarizeProSeatCheck(result));
      return {
        status: "completed",
        summary: summarizeProSeatCheck(result),
        detail: { ...result },
      };
    }
    case "lead-watch": {
      const result = await runLeadWatch({ dryRun: run.runKind === "dry_run" });
      return {
        status: "completed",
        summary: summarizeLeadWatch(result),
        detail: {
          overdue: result.overdue.length,
          email_failed: result.emailFailed.length,
          alert: result.alert,
          alert_reason: result.alertReason,
          dry_run: result.dryRun,
          lead_ids: [...result.overdue, ...result.emailFailed].map((lead) => lead.id),
        },
      };
    }
    case "indexnow-ping": {
      const result = await runIndexNowPing({ dryRun: run.runKind === "dry_run" });
      // A rejected ping fails the step (and is retried) so it shows on the run ledger.
      if (result.error) throw new Error(summarizeIndexNow(result));
      return {
        status: "completed",
        summary: summarizeIndexNow(result),
        detail: {
          submitted: result.submitted,
          changed_institutions: result.changedInstitutions,
          url_count: result.urls.length,
          http_status: result.httpStatus,
          skipped: result.skipped,
          dry_run: result.dryRun,
          sample_urls: result.urls.slice(0, 10),
        },
      };
    }
    case "score-answer-key": {
      // First James's answer-key decisions (atlas/answer-key-relabels.ts, #1099), so today's score
      // reads the corrected key. It writes only answer_key_fees.canonical_key/conditions on the
      // listed lines, in its own savepoint: a failed relabel is reported and never stops the score.
      const relabel = await inSavepoint(tx, (scope) => runAnswerKeyRelabels({ db: scope, dryRun: run.runKind === "dry_run" }))
        .then((value) => ({ value, error: null as string | null }))
        .catch((error: unknown) => ({ value: null, error: error instanceof Error ? error.message : String(error) }));
      const result = await runAnswerKeyScore({ runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run", db: tx });
      const score = result.score;
      // Deming's fixed cohort (2026-11-02): the 62 keys frozen on Nov 2, scored every day the same
      // way, so a day-over-day move is the pipeline's, not the eligibility check's.
      const fixed = await runFixedCohortScore({ db: tx, keys: result.referenceKeys ?? null, runId: run.id, stepId: step.id, dryRun: run.runKind === "dry_run" });
      const relabelLine = relabel.value ? summarizeAnswerKeyRelabels(relabel.value) : `Atlas's answer-key relabel failed: ${relabel.error}.`;
      return {
        status: "completed",
        summary: `${relabelLine} ${summarizeAnswerKeyScore(result)} ${summarizeFixedCohort(fixed.score)}`,
        detail: {
          fixed_cohort: { ...fixed.score, event_id: fixed.eventId, record_error: fixed.recordError },
          answer_key_relabel: relabel.value ? answerKeyRelabelDetail(relabel.value) : { error: relabel.error },
          schema_ready: result.schemaReady,
          reference_eligibility: result.reference ?? null,
          reference_checks: result.referenceChecks ?? null,
          score_run_id: result.scoreRunId,
          scorer_version: score?.scorerVersion ?? null,
          series: (result.series ?? []).map((entry) => ({
            scorer_version: entry.scorerVersion,
            score_run_id: entry.scoreRunId,
            precision: entry.score.overall.precision,
            recall: entry.score.overall.recall,
          })),
          banks_scored: score?.banksScored ?? 0,
          fees_expected: score?.feesExpected ?? 0,
          precision: score?.overall.precision ?? null,
          recall: score?.overall.recall ?? null,
          by_stage: score?.byStage ?? {},
          by_document_type: score?.byDocumentType ?? {},
          by_category: score?.byCategory ?? {},
          // #1099: Knox's misses on documents Rosetta read right, by category and document type.
          knox_misses: score?.knoxMisses ?? null,
          // #1098: each Knox specialist's found/right on those documents.
          knox_specialists: score?.knoxSpecialists ?? null,
          dry_run: result.dryRun,
        },
      };
    }
    case "deming-regression": {
      const result = await runDemingRegression({ runId: run.id, dryRun: run.runKind === "dry_run", db: tx });
      const fixture = result.corrective && run.runKind !== "dry_run"
        ? await persistCorrectiveArtifact(tx, run.id, step.id, result.corrective.artifact)
        : { state: "not_stored", ciImport: "not_implemented" };
      if (result.corrective?.warnings.length) await recordCorrectiveWarnings(tx, run.id, step.id, result.corrective.warnings);
      await recordRegressionNotes(tx, run.id, step.id, result);
      return {
        status: "completed",
        summary: summarizeDemingRegression(result),
        detail: {
          version: DEMING_REGRESSION_VERSION,
          schema_ready: result.schemaReady,
          dry_run: result.dryRun,
          promoted: result.promoted,
          promoted_active: result.promotedActive,
          promoted_by_severity: result.promotedBySeverity,
          replayed: result.replayed,
          caught: result.caught,
          regressions: result.regressions.length,
          regression_cases: result.regressions.slice(0, 50),
          activated: result.activated,
          retired: result.retired,
          active_total: result.activeTotal,
          candidate_total: result.candidateTotal,
          not_judged: result.notJudged,
          // #2064: cases retired by a reviewed acceptance, and the committed CI fixture's drift.
          accepted: result.accepted ?? 0,
          ci_fixture: result.fixture ?? null,
          field_eligible: result.fieldEligible ?? null,
          field_limit: result.fieldLimit ?? null,
          field_read_error: result.fieldReadError ?? null,
          totals_scope: "historical_all_datasets",
          corrective_source: result.corrective ? { protocol: 2, promoted: result.corrective.promoted, evaluated: result.corrective.evaluated,
            caught: result.corrective.caught, activated: result.corrective.activated, regressions: result.corrective.regressions,
            unavailable: result.corrective.unavailable, admission_limit_reached: result.corrective.admissionLimitReached,
            replay_limit_reached: result.corrective.replayLimitReached, deferred: result.corrective.deferred, fixture,
            warnings: result.corrective.warnings } : null,
        },
      };
    }
    case "deming-fresh-audit": {
      const result = await runFreshAudit({ db: tx });
      // New misses become candidate test cases and go to their owners (#1119).
      const writes = await recordAuditMisses(tx, result, { runId: run.id, dryRun: run.runKind === "dry_run" });
      const routed = writes.cases + writes.feedback > 0
        ? ` Saved ${writes.cases.toLocaleString()} new miss${writes.cases === 1 ? "" : "es"} as test cases and sent ${writes.feedback.toLocaleString()} to their owners.`
        : "";
      return {
        status: "completed",
        summary: `${summarizeFreshAudit(result)}${routed}`,
        detail: { ...freshAuditDetail(result), audit_misses: writes },
      };
    }
    case "deming-change-outcomes": {
      const result = await runChangeOutcomes({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return {
        status: "completed",
        summary: summarizeChangeOutcomes(result),
        detail: { ready: result.ready, entries: result.entries, started: result.started, pending: result.pending, judged: result.judged, hit_rate: result.hitRate },
      };
    }
    case "deming-error-fix-recheck": {
      // #2058: the errors each process fix named, re-checked once their bank was re-run.
      const result = await runErrorFixRecheck({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeErrorFixRecheck(result), detail: errorFixDetail(result) };
    }
    case "deming-error-classes": {
      // #2063: the week's confirmed errors grouped by step and pattern, one ledger row per class.
      const result = await runErrorClasses({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeErrorClasses(result), detail: errorClassesDetail(result) };
    }
    case "deming-monthly-review": {
      // #1107: on the 1st of the month (UTC) only. Read-only: each measure is one SELECT in its own
      // savepoint; a failed read is stored as unknown. The ledger row is its only write.
      const result = await runMonthlyReview({ db: tx });
      return {
        status: "completed",
        summary: summarizeMonthlyReview(result),
        detail: { version: MONTHLY_REVIEW_VERSION, ran: result.ran, reason: result.reason, review: result.review, alarms: result.review?.alarms ?? [] },
      };
    }
    case "deming-sunday-maintenance": {
      // Its own savepoint, and a failure is this step's receipt, not the run's: on Nov 1 it failed on
      // an aborted transaction and cancelled the live-source draw and the three Atlas steps after it.
      // Each failure (the whole step, a read, the send) still shows as one: a `step.warning` event
      // and a summary that starts FAILED, so it is never only a server log line.
      const warn = (what: string, error: unknown) => recordStepWarning(tx, { runId: run.id, stepId: step.id, check: "sunday-maintenance", what: `Sunday maintenance ${what}`, outcome: "failed", error });
      let result: Awaited<ReturnType<typeof runSundayMaintenance>>;
      try {
        result = await inSavepoint(tx, (scope) => runSundayMaintenance({ db: scope, dryRun: run.runKind === "dry_run" }));
      } catch (error) {
        const message = (await warn("email", error)).slice(0, 300);
        return { status: "completed", summary: `FAILED: Sunday maintenance email not written: ${message}`.slice(0, 300), detail: { ran: false, failed: true, reason: message, delivery_status: "failed" } };
      }
      const failures = sundayMaintenanceFailures(result);
      for (const failure of failures) await warn(failure.what, failure.error);
      return {
        status: "completed",
        summary: summarizeSundayMaintenance(result),
        detail: {
          failed: failures.length > 0,
          failures,
          ran: result.ran,
          reason: result.reason,
          delivery_status: result.deliveryStatus,
          delivery_reason: result.deliveryReason,
          subject: result.email?.subject ?? null,
          minutes: result.email?.minutes ?? null,
          rolled_over: result.email?.rolledOver ?? null,
          lines: result.email?.lines ?? null,
        },
      };
    }
    case "deming-benchmark-health": {
      const result = await runBenchmarkHealth({ db: tx });
      return { status: "completed", summary: summarizeBenchmarkHealth(result), detail: benchmarkHealthDetail(result) };
    }
    case "deming-data-quality": {
      // Read-only (#1065): two SELECTs over the live catalogs and one over the step's own history.
      const result = await runDataQuality({ db: tx });
      return { status: "completed", summary: summarizeDataQuality(result), detail: dataQualityDetail(result) };
    }
    case "deming-source-health": {
      // Read-only (#1866): two SELECTs over registry_ingest_partitions (fetch health; period
      // completeness, #2228) and one over Atlas's newest table sizes.
      const report = await readSourceHealth({ db: tx });
      return { status: "completed", summary: summarizeSourceHealth(report), detail: sourceHealthDetail(report) };
    }
    case "deming-filings-reconcile": {
      // Read-only (#1925, T3): shown bank and credit-union figures against the stored filing lines,
      // for a daily draw of institutions over the newest 12 quarters, under a 20 s statement timeout.
      const report = await runFilingsReconcile({ db: tx, now: new Date() });
      return { status: "completed", summary: summarizeFilingsReconcile(report), detail: filingsReconcileDetail(report) };
    }
    case "deming-knox-misses": {
      // #1099: writes only eval_cases (new missed-fee cases and each case's replay); never a fee row.
      const result = await runKnoxMisses({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeKnoxMisses(result), detail: knoxMissesDetail(result) };
    }
    case "deming-playbook-check": {
      // Read-only (#1105): one SELECT over the playbooks; the step's ledger row is its only write.
      const result = await runPlaybookContradictions({ db: tx });
      return { status: "completed", summary: summarizePlaybookContradictions(result), detail: playbookContradictionsDetail(result) };
    }
    case "atlas-city-repair": {
      const result = await runCityRepair({ db: tx, dryRun: run.runKind === "dry_run" });
      // #2022: registry links checked by hand (Natbank's own U.S. pages), the same guarded kind of repair.
      // Its own savepoint: a failure leaves the city repairs written and is reported in the detail.
      let links: Awaited<ReturnType<typeof runHandLinkRepair>> | null = null;
      let linksError: string | null = null;
      try {
        links = await inSavepoint(tx, (scope) => runHandLinkRepair({ db: scope, dryRun: run.runKind === "dry_run" }));
      } catch (error) {
        linksError = error instanceof Error ? error.message : String(error);
      }
      return {
        status: "completed",
        summary: links && links.candidates.length > 0 ? `${summarizeCityRepair(result)} ${summarizeHandLinkRepair(links)}` : summarizeCityRepair(result),
        detail: { ...cityRepairDetail(result), hand_links: links ? handLinkRepairDetail(links) : { error: linksError } },
      };
    }
    case "atlas-lesson-sync": {
      // Copies the repo's role lessons into agent_lessons; writes only that table, never a fee row.
      const result = await syncAgentLessons({ db: tx, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeLessonSync(result), detail: lessonSyncDetail(result) };
    }
    case "atlas-storage-retention": {
      const rolloutAction = storageRolloutAction(run,step.input);
      const rolloutTarget = storageRolloutTarget(run.params);
      // commitDb: each expired legacy event-log partition is dropped in its own committed transaction.
      const result = await runStorageRetention({ db: tx, commitDb: sql, dryRun: run.runKind === "dry_run", context: { runId: run.id, stepId: step.id, stepKey: step.stepKey } });
      // Twelve quarters hot. Daily conversion is bounded; archive writes require the approved workflow.
      const cold = await runColdTier({ db: tx, dryRun: run.runKind === "dry_run", runId: run.id,
        ...(rolloutAction ? { exportLive: rolloutAction === "export", pruneLive: rolloutAction === "prune",
          rehearseLive: rolloutAction === "rehearse", approvedExportsOnly: true, requireRehearsal: true, requireConsumerAcceptance: true, target: rolloutTarget } : {}),
      });
      const compaction = await runStorageCompaction(tx, { dryRun: run.runKind === "dry_run",
        // The admin "compact" canary also obeys the switch: compaction is off until a rebuild replaces it.
        ...(rolloutAction ? { live: rolloutAction === "compact" && STORAGE_COMPACTION_LIVE } : {}),
      });
      const readAcceptance=rolloutAction==="verify"?await verifyNextArchivedCallRead(tx, rolloutTarget):null;
      const prePruneAcceptance=rolloutAction==="rehearse"&&!cold.error?await verifyNextArchivedCallRead(tx,rolloutTarget,true):null;
      const compactionAlerts = [
        ...(cold.error ? [`Public-data archive held: ${cold.error}`] : []),
        ...(compaction.error ? [`Public-data compaction held: ${compaction.error}`] : []),
        ...(compaction.hmda.invalid > 0 ? [`HMDA compaction kept ${compaction.hmda.invalid} malformed detail rows unchanged; review their source.`] : []),
      ];
      // #1041: the document vault's size and growth, and the rejected-document retention count (deletion off).
      const vault = await runVaultRetention({ db: tx, dryRun: run.runKind === "dry_run", client: r2Client(), commitDb: sql });
      const conversionSummary = compaction.live ? compaction.error
        ? ` Public-data conversion held: ${compaction.error}.`
        : ` Public-data conversion committed: ${compaction.callItems.changed} call-report rows; ${compaction.hmda.changed} HMDA rows; ${compaction.hmda.invalid} malformed HMDA rows retained.` : "";
      const acceptanceSummary = readAcceptance?.status === "verified" ? ` Historical consumers verified: ${readAcceptance.source} ${readAcceptance.period}.` : "";
      return {
        status: "completed",
        summary: `${conversionSummary}${acceptanceSummary} ${summarizeStorageRetention(result)} ${summarizeColdTier(cold)} ${summarizeVaultRetention(vault)}`.trim(),
        // The vault's warnings join `alerts`, which the morning brief emails.
        detail: { ...storageRetentionDetail(result), alerts: [...result.alerts, ...vault.alerts, ...compactionAlerts], cold_tier: coldTierDetail(cold), storage_compaction: compaction, ...(readAcceptance?{storage_read_acceptance:readAcceptance}:{}), ...(prePruneAcceptance?{storage_preprune_acceptance:prePruneAcceptance}:{}), vault: vaultRetentionDetail(vault) },
      };
    }
    case "schedule-check": {
      const result = await runScheduleCheck({ db: tx });
      return {
        status: "completed",
        summary: summarizeScheduleCheck(result),
        detail: {
          version: SCHEDULE_CHECK_VERSION,
          checked_at: result.checkedAt,
          ...result.counts,
          schedules: result.rows,
        },
      };
    }
    case "bayes-replay-ledger": {
      const result = await runBayesLedger({ runId: run.id, dryRun: run.runKind === "dry_run", db: tx });
      return {
        status: "completed",
        summary: summarizeBayesLedger(result),
        detail: {
          version: BAYES_LEDGER_VERSION,
          schema_ready: result.schemaReady,
          dry_run: result.dryRun,
          closed: result.closed,
          open: result.open,
          stuck: result.stuck,
          not_counted: result.notCounted,
          failed: result.failed,
          queued_records: result.queuedRecords,
          jobs: result.jobs,
          superseded: result.superseded,
          ...(result.supersededError ? { superseded_error: result.supersededError } : {}),
        },
      };
    }
    case "scoreboard-snapshot": {
      const result = await runScoreboardSnapshot({ runId: run.id, dryRun: run.runKind === "dry_run", db: tx });
      return {
        status: "completed",
        summary: summarizeScoreboard(result),
        detail: {
          schema_ready: result.schemaReady,
          stored: result.stored,
          snapshot_date: result.snapshotDate,
          ...result.numbers,
          agent_health: result.agentHealth ?? null,
          queues: result.queues ?? null,
        },
      };
    }
    case "deming-live-source-draw": {
      if(run.runKind!=="workflow")return {status:"completed",summary:"Live-source draw skipped outside a real workflow.",detail:{skipped:true}};
      // A draw that runs out of its SQL budget leaves no draw (or, after an uncertain COMMIT, one the
      // next admission finds); it never fails the scoreboard's later steps. Live-source admission
      // retries a missing draw on the next tick (#2061: Oct 25 and Oct 28 failed the whole run).
      let receipt:Awaited<ReturnType<typeof createLiveAuditDraw>>;
      try{receipt=await createLiveAuditDraw({db:tx,context:{runId:run.id,stepId:step.id,stepKey:step.stepKey}});}
      catch(error){
        if(!(error instanceof LiveAuditSqlBudgetError))throw error;
        return {status:"completed",summary:`Live-source diagnostic draw not taken (${error.message}); the live-source admission retries it on a later tick.`,detail:{drawId:null,state:"not_taken",reason:error.message}};
      }
      return {status:"completed",summary:`Live-source diagnostic draw ${receipt.id}: ${receipt.detail?.state??"unavailable"}; ${receipt.detail?.rows.length??0} frozen fees. Separate from the weekly live 50-institution launch review.`,detail:{drawId:receipt.id,state:receipt.detail?.state??"unavailable",reason:receipt.reason??receipt.detail?.reason??null}};
    }
    case "deming-live-source-audit": {
      if(run.runKind!=="workflow"||!positiveId(run.params.drawId))throw new Error("Invalid live-source diagnostic draw");
      const context={runId:run.id,stepId:step.id,stepKey:step.stepKey};
      // A save that runs out of its SQL budget records nothing and moves no cursor, so the next chunk
      // reads the same institutions again; it no longer fails the run and cancels its archive step
      // (9 of 20 chunk steps on Nov 1-2). A COMMIT whose outcome is unknown may have saved the chunk,
      // so it is never reported as "not saved": it fails the step with commit_outcome_unknown.
      let result:Awaited<ReturnType<typeof runLiveAuditChunk>>;
      try{result=await runLiveAuditChunk({db:tx,context,drawId:run.params.drawId});}
      catch(error){
        if(!(error instanceof LiveAuditSqlBudgetError)||error.commitOutcome==="unknown")throw error;
        return {status:"completed",summary:`Live-source diagnostic chunk not saved (${error.message}); the next chunk reads the same institutions again.`,detail:{claimed:true,persisted:false,groups:0,reason:error.message}};
      }
      const captures=result.captureRequestIds??[];
      return {status:"completed",summary:liveAuditChunkSummary(result),detail:{...result,captureRequestIds:captures}};
    }
    case "magellan-live-audit-capture": {
      if(run.runKind!=="workflow"||!positiveId(run.params.requestId))throw new Error("Invalid live-source capture request");
      const result=await runLiveSourceCapture({db:tx,context:{runId:run.id,stepId:step.id,stepKey:step.stepKey},requestId:run.params.requestId});
      return {status:"completed",summary:`Magellan diagnostic side-copy: ${result.reason}; ${result.persisted?"disposition persisted":"no new disposition"}.`,detail:result};
    }
    case "deming-live-source-archive": {
      if(run.runKind!=="workflow"||run.params.source!==LIVE_AUDIT_SOURCE)throw new Error("Invalid live-source archival workflow");
      const context={runId:run.id,stepId:step.id,stepKey:step.stepKey};
      // Reading a 4 MiB draw plus up to eight finalizations ran out of 10 s (run 14646, Oct 31).
      const {expiredCaptures,archived,finalized}=await withLiveAuditReceiptPhase(tx,Date.now()+LIVE_AUDIT_DRAW_DEADLINE_MS,async scope=>({
        expiredCaptures:await expireLiveCaptureEpisodes(scope,context),
        archived:positiveId(run.params.drawId)?await archiveLiveSourceAudit(scope,context,run.params.drawId):false,
        finalized:await finalizeDueLiveAudits(scope,context),
      }));
      return {status:"completed",summary:`Live-source diagnostic history: ${archived?"current draw archived":"current draw still partial or unarchived"}; ${finalized} older finalizations, ${expiredCaptures} capture expirations.`,detail:{archived,finalized,expiredCaptures}};
    }
    case "content-market-spread": {
      // The brief: the drafting agent's lessons from skipped drafts, read before it drafts; a
      // subject James skipped stays out of the next drafts.
      const lessons = await recentLessons(tx, DEFAULT_DRAFT_AGENT);
      const result = await runMarketSpread({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run", avoidSubjects: skippedSubjects(lessons, MARKET_SPREAD_WORKFLOW) });
      return { status: "completed", summary: [summarizeMarketSpread(result), lessonsLine(lessons)].filter(Boolean).join(" "), detail: { ...result, lessons } };
    }
    case "content-fee-depth": {
      const lessons = await recentLessons(tx, DEFAULT_DRAFT_AGENT);
      const result = await runFeeDepth({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run", avoidSubjects: skippedSubjects(lessons, FEE_DEPTH_WORKFLOW) });
      return { status: "completed", summary: [summarizeFeeDepth(result), lessonsLine(lessons)].filter(Boolean).join(" "), detail: { ...result, lessons } };
    }
    case "content-od-by-state": {
      const lessons = await recentLessons(tx, "ernest");
      const result = await runOdByState({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: [summarizeOdByStateResult(result), lessonsLine(lessons)].filter(Boolean).join(" "), detail: { ...result, lessons } };
    }
    case "growth-contacts": {
      const result = await runContactFinder({
        db: tx,
        runId: run.id,
        limit: numericRunParam(params, ["limit"]),
        dryRun: run.runKind === "dry_run",
      });
      return { status: "completed", summary: summarizeContactFinder(result), detail: { ...result } };
    }
    case "growth-contact-picks": {
      // Ranks every saved contact with today's rules and stores its role, confidence and
      // primary/backup pick; on its first run this is the backfill for rows saved before the columns.
      const result = await refreshContactPicks({ db: tx, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeContactPicks(result), detail: { ...result } };
    }
    case "growth-outreach": {
      const followUps = await runOutreachFollowUps({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      const result = await runOutreachDrafts({
        db: tx,
        runId: run.id,
        limit: numericRunParam(params, ["limit"]),
        dryRun: run.runKind === "dry_run",
        campaigns: outreachCampaignsFromEnv(process.env.OUTREACH_CAMPAIGNS),
      });
      // Always say how many follow-ups were due, so a run with none shows the check happened.
      const followUpLine = run.runKind === "dry_run"
        ? ` Follow-ups (day 6 and final day 13): ${followUps.due} due, would draft ${followUps.due}.`
        : ` Follow-ups (day 6 and final day 13): ${followUps.due} due, ${followUps.drafted} drafted.`;
      return { status: "completed", summary: summarizeOutreach(result) + followUpLine, detail: { ...result, followUps } };
    }
    case "growth-withdraw": {
      // Started by the agent tick (growth/withdraw.ts) when unreviewed first emails no longer
      // qualify; the same withdrawal a real outreach run makes first. Free, no model calls.
      const dryRun = run.runKind === "dry_run";
      const withdrawn = await withdrawNonBuyerDrafts(tx, dryRun);
      const summary = dryRun
        ? `Would withdraw ${withdrawn} unreviewed first email${withdrawn === 1 ? "" : "s"} that no longer qualif${withdrawn === 1 ? "ies" : "y"}.`
        : `Withdrew ${withdrawn} unreviewed first email${withdrawn === 1 ? "" : "s"} that no longer qualif${withdrawn === 1 ? "ies" : "y"} (older format or wording, not a decision-maker, or a quoted fee no longer live).`;
      return { status: "completed", summary, detail: { dryRun, withdrawn } };
    }
    case "growth-quote": {
      // Free: a quote email per qualified lead, drafted into the queue; nothing sends.
      const result = await runQuoteDrafts({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeQuoteDrafts(result), detail: { ...result } };
    }
    case "growth-learning": {
      const result = await runLearningReport({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeLearning(result), detail: { ...result } };
    }
    case "growth-proposals": {
      const result = await runProposals({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeProposals(result), detail: { ...result } };
    }
    case "growth-plan": {
      const result = await runMondayPlan({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeMondayPlan(result), detail: { ...result } };
    }
    case "growth-intel": {
      const result = await runMarketIntel({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeMarketIntel(result), detail: { ...result } };
    }
    case "growth-email-tests": {
      const result = await runEmailTests({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeEmailTests(result), detail: { ...result } };
    }
    case "growth-conversion": {
      const result = await runConversionCheck({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeConversionCheck(result), detail: { ...result } };
    }
    case "growth-press": {
      // BERNAYS's brief: an outlet or finding James skipped with a reason stays out while the lesson stands.
      const lessons = await recentLessons(tx, "bernays");
      const result = await runPressPitches({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run", avoidSubjects: skippedSubjects(lessons, PRESS_WORKFLOW) });
      return { status: "completed", summary: [summarizePressPitches(result), lessonsLine(lessons)].filter(Boolean).join(" "), detail: { ...result, lessons } };
    }
    case "growth-tools": {
      const result = await runToolCheck({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run", state: stringRunParam(params, ["state"]) });
      return { status: "completed", summary: summarizeToolCheck(result), detail: { ...result } };
    }
    case "growth-intake": {
      const result = await runGrowthIntake({ db: tx, runId: run.id, item: params.item, dryRun: run.runKind === "dry_run" });
      // A refused filing fails the step, so it shows red in the run ledger.
      if (result.errors.length) throw new Error(summarizeGrowthIntake(result));
      return { status: "completed", summary: summarizeGrowthIntake(result), detail: { ...result } };
    }
    case "growth-score": {
      const result = await runGrowthScore({ db: tx, runId: run.id, dryRun: run.runKind === "dry_run" });
      return { status: "completed", summary: summarizeGrowthScore(result), detail: { ...result } };
    }
    case "marketing-score": {
      const result = await runMarketingScore({
        db: tx,
        runId: run.id,
        month: stringRunParam(params, ["month"]) ?? currentMonth(),
        dryRun: run.runKind === "dry_run",
      });
      return { status: "completed", summary: summarizeScore(result), detail: { ...result } };
    }
    case "marketing-write": {
      const result = await runMarketingWrite({
        db: tx,
        runId: run.id,
        month: stringRunParam(params, ["month"]) ?? currentMonth(),
        dryRun: run.runKind === "dry_run",
      });
      return { status: "completed", summary: summarizeWrite(result), detail: { ...result } };
    }
    case "marketing-states": {
      const result = await runStateEditions({
        db: tx,
        month: stringRunParam(params, ["month"]) ?? currentMonth(),
        mailingAddress: mailingAddress(),
        dryRun: run.runKind === "dry_run",
      });
      return { status: "completed", summary: summarizeStateEditions(result), detail: { ...result } };
    }
    case "marketing-send": {
      const month = stringRunParam(params, ["month"]);
      if (!month) throw new Error("marketing-send needs a month (YYYY-MM).");
      const result = await runMarketingSend({ month });
      // A refused or partly failed send fails the step, so it shows red in the run ledger.
      if (result.refused || result.failures.length) throw new Error(summarizeSend(result));
      return { status: "completed", summary: summarizeSend(result), detail: { ...result } };
    }
    case "report-render":
      return runReportRenderStep(tx, stringRunParam(params, ["report_job_id"]));
    case "report-reconcile":
      return runReportReconcileStep(tx, stringRunParam(params, ["report_job_id"]));
    case "report-close":
      return runReportCloseStep(tx, stringRunParam(params, ["report_job_id"]));
    default:
      return {
        status: "skipped",
        summary: `${step.title} has no TypeScript worker implementation yet.`,
        detail: { missing_worker: step.stepKey },
      };
  }
}

async function blockRunForBackend(runId: number): Promise<AgentRunExecutionResult> {
  return blockAgentRun(runId, {
    message: "Worker execution is waiting for EXECUTION_BACKEND=agentic_v1.",
    stepError: "Waiting for EXECUTION_BACKEND=agentic_v1",
    runError: "agentic execution backend is disabled",
    summary: "Run record created; execution is blocked until EXECUTION_BACKEND=agentic_v1.",
    detail: {
      reason: "agentic execution backend is disabled",
      retired_external_worker_blocked: true,
    },
  });
}

async function blockRunForAutomationStop(
  runId: number,
  reason: string,
): Promise<AgentRunExecutionResult> {
  return blockAgentRun(runId, {
    message: reason,
    stepError: reason,
    runError: reason,
    summary: "Run record created; execution is blocked by the automation safety stop.",
    detail: {
      reason,
      automation_stop_active: true,
    },
  });
}

async function blockAgentRun(
  runId: number,
  input: {
    message: string;
    stepError: string;
    runError: string;
    summary: string;
    detail: Record<string, unknown>;
  },
): Promise<AgentRunExecutionResult> {
  await withTransaction(async (tx) => {
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, event_type, status, message, detail)
      VALUES
        (${runId}, 'run.blocked', 'blocked',
         ${input.message},
         ${JSON.stringify(input.detail)}::jsonb)
    `;
    await tx`
      UPDATE agent_run_steps
         SET status = 'blocked',
             error_summary = ${input.stepError},
             updated_at = NOW()
       WHERE agent_run_id = ${runId}
         AND sequence = (
           SELECT MIN(sequence)
             FROM agent_run_steps
            WHERE agent_run_id = ${runId}
              AND status IN ('queued', 'running')
         )
    `;
    await tx`
      UPDATE agent_runs
         SET status = 'blocked',
             error_summary = ${input.runError},
             summary = COALESCE(summary, ${input.summary}),
             updated_at = NOW()
       WHERE id = ${runId}
         AND status IN ('queued', 'running')
    `;
  });
  return {
    runId,
    status: "blocked",
    terminal: true,
    executedSteps: 0,
    message: input.message,
  };
}

interface PreparedAgenticStep {
  run: AgentRunSnapshot;
  step: AgentRunStepSnapshot;
}

async function prepareNextAgenticStep(runId: number, { pauseExemptOnly = false, expectedStepKey }: {
  pauseExemptOnly?: boolean;
  expectedStepKey?: string;
} = {}): Promise<
  | { kind: "ready"; prepared: PreparedAgenticStep }
  | { kind: "missing" }
  | { kind: "terminal"; status: AgentRunStatus; message: string }
  | { kind: "busy"; status: AgentRunStatus; message: string }
  | { kind: "held"; status: AgentRunStatus; message: string }
> {
  return withTransaction(async (tx) => {
    const [runRow] = await tx`
      SELECT id, agent_name, run_kind, title, status, started_at, completed_at,
             updated_at, trigger_source, triggered_by, correlation_id, backend,
             progress_current, progress_total, current_stage, error_summary,
             summary, params_json
        FROM agent_runs
       WHERE id = ${runId}
       FOR UPDATE
    `;
    if (!runRow) return { kind: "missing" };
    if (isTerminalRunStatus(String(runRow.status))) {
      return {
        kind: "terminal",
        status: String(runRow.status) as AgentRunStatus,
        message: `Run is already ${String(runRow.status)}.`,
      };
    }
    if (String(runRow.status) !== "queued") {
      return {
        kind: "busy",
        status: String(runRow.status) as AgentRunStatus,
        message: `Run is already ${String(runRow.status)}.`,
      };
    }

    const run = mapRun(runRow);

    const stepRows = await tx`
      SELECT id, agent_run_id, step_key, agent_name, title, input_payload, status, sequence,
             summary, error_summary, queued_at, started_at, completed_at, updated_at
        FROM agent_run_steps
       WHERE agent_run_id = ${runId}
       ORDER BY sequence ASC, id ASC
    `;
    const steps = stepRows.map(mapStep);
    const step = steps.find((candidate) => candidate.status === "queued");
    if (!step) {
      const failed = steps.find((candidate) => candidate.status === "failed");
      if (failed) {
        await tx`
          UPDATE agent_runs
             SET status = 'failed',
                 current_stage = ${failed.stepKey},
                 error_summary = ${failed.error ?? "Agent run has a failed step."},
                 completed_at = COALESCE(completed_at, NOW()),
                 updated_at = NOW()
           WHERE id = ${runId}
        `;
        return {
          kind: "terminal",
          status: "failed",
          message: failed.error ?? "Agent run has a failed step.",
        };
      }
      const finishedSteps = steps.filter((candidate) => candidate.status === "completed" || candidate.status === "skipped").length;
      const summary = await completedRunSummary(tx, runId, finishedSteps, steps.length);
      await tx`
        UPDATE agent_runs
           SET status = 'completed',
               progress_current = ${finishedSteps},
               progress_total = ${steps.length},
               current_stage = NULL,
               summary = COALESCE(summary, ${summary}),
               completed_at = COALESCE(completed_at, NOW()),
               updated_at = NOW()
         WHERE id = ${runId}
      `;
      return {
        kind: "terminal",
        status: "completed",
        message: "Run had no queued steps and is now completed.",
      };
    }

    // Recheck the actual earliest step while holding the run's claim lock: another
    // tick may have completed the peeked measurement and exposed the paused tail.
    if (pauseExemptOnly && !PAUSE_EXEMPT_STEP_KEYS.includes(step.stepKey)) {
      return { kind: "held", status: run.status, message: "Next step is outside the pause-exempt continuation; run left queued." };
    }
    // A concurrent executor may have advanced past the paid step we intended to skip.
    // Never mark its newly exposed free work (or another provider job) as skipped.
    if (expectedStepKey != null && step.stepKey !== expectedStepKey) {
      return { kind: "held", status: run.status, message: "Next step changed before the paid skip; run left queued." };
    }
    const alreadyStarted = steps.some((candidate) => candidate.startedAt !== null);

    await tx`
      UPDATE agent_runs
         SET status = 'running',
             current_stage = ${step.stepKey},
             updated_at = NOW()
       WHERE id = ${runId}
    `;
    if (!alreadyStarted) {
      await tx`
        INSERT INTO agent_run_events
          (agent_run_id, event_type, status, message, detail)
        VALUES
          (${runId}, 'run.started', 'running',
           'Agentic TypeScript runner started.',
           ${JSON.stringify({ backend: run.backend, step_count: steps.length })}::jsonb)
      `;
    }
    await tx`
      UPDATE agent_run_steps
         SET status = 'running',
             started_at = COALESCE(started_at, NOW()),
             updated_at = NOW()
       WHERE id = ${step.id}
    `;
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, step_id, event_type, status, message, detail)
      VALUES
        (${runId}, ${step.id}, 'step.started', 'running',
         ${`${step.agent} started ${step.title}.`},
         ${JSON.stringify({ step_key: step.stepKey, agent: step.agent })}::jsonb)
    `;

    // Captured by the executor from its own deployment, never from caller-controlled run params.
    // The same transaction claims the step, so a receipt failure cannot leave unrecorded work running.
    const deploymentSha = process.env.VERCEL_GIT_COMMIT_SHA;
    const deploymentEnvironment = process.env.VERCEL_ENV;
    if (/^[a-f0-9]{40}$/i.test(deploymentSha ?? "") && ["production", "preview", "development"].includes(deploymentEnvironment ?? "")) {
      await tx`
        INSERT INTO agent_run_events
          (agent_run_id, step_id, event_type, status, message, detail)
        VALUES
          (${runId}, ${step.id}, 'step.execution', 'running',
           'Executor deployment identity captured before execution.',
           ${JSON.stringify({ protocol: 1, deployment_sha: deploymentSha, environment: deploymentEnvironment })}::jsonb)
      `;
    }

    return { kind: "ready", prepared: { run, step } };
  });
}

/**
 * Records which role lessons shaped a step, so the run log shows them. A provider step sent them in its
 * model request (`lessons_applied`); a free step records only what a lesson's machine part did to its
 * reads, and lists the rest as prose only (Gap 11, `lessonsAppliedDetail`). A step whose agent has none
 * is unchanged.
 */
export function withLessonsApplied(
  step: Pick<AgentRunStepSnapshot, "agent" | "stepKey">,
  outcome: AgenticStepExecution,
): AgenticStepExecution {
  const lessons = lessonsForStep(step.agent, step.stepKey);
  if (lessons.length === 0) return outcome;
  return {
    ...outcome,
    detail: { ...(outcome.detail ?? {}), ...lessonsAppliedDetail(step.stepKey, lessons, outcome.detail, isProviderStep(step.stepKey)) },
  };
}

async function finishAgenticStep(
  runId: number,
  step: AgentRunStepSnapshot,
  outcome: AgenticStepExecution,
): Promise<AgentRunExecutionResult> {
  return withTransaction(async (tx) => {
    const [current] = await tx`
      SELECT ar.status AS run_status, ars.status AS step_status
        FROM agent_runs ar
        JOIN agent_run_steps ars ON ars.agent_run_id = ar.id
       WHERE ar.id = ${runId}
         AND ars.id = ${step.id}
       FOR UPDATE OF ar, ars
    `;
    const runStatus = String(current?.run_status ?? "missing");
    const stepStatus = String(current?.step_status ?? "missing");
    if (runStatus === "cancelled" || runStatus === "cancel_requested" || stepStatus === "cancelled") {
      await tx`
        UPDATE agent_run_steps
           SET status = 'cancelled',
               error_summary = COALESCE(error_summary, 'Cancelled before this step result was committed.'),
               completed_at = COALESCE(completed_at, NOW()),
               updated_at = NOW()
         WHERE id = ${step.id}
      `;
      await tx`
        INSERT INTO agent_run_events
          (agent_run_id, step_id, event_type, status, message, detail)
        VALUES
          (${runId}, ${step.id}, 'step.cancelled', 'cancelled',
           'Step result was discarded because the run was cancelled.',
           ${JSON.stringify({ step_key: step.stepKey, agent: step.agent })}::jsonb)
      `;
      return {
        runId,
        status: "cancelled",
        terminal: true,
        executedSteps: 0,
        message: "Run was cancelled before the step result was committed.",
      };
    }

    await tx`
      UPDATE agent_run_steps
         SET status = ${outcome.status},
             summary = ${outcome.summary},
             error_summary = NULL,
             completed_at = NOW(),
             updated_at = NOW()
       WHERE id = ${step.id}
    `;
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, step_id, event_type, status, message, detail)
      VALUES
        (${runId}, ${step.id}, 'step.finished', ${outcome.status},
         ${outcome.summary},
         ${JSON.stringify(outcome.detail ?? {})}::jsonb)
    `;

    const [progress] = await tx`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('completed', 'skipped'))::int AS completed_steps,
        COUNT(*)::int AS total_steps
        FROM agent_run_steps
       WHERE agent_run_id = ${runId}
    `;
    const [nextStep] = await tx`
      SELECT step_key
        FROM agent_run_steps
       WHERE agent_run_id = ${runId}
         AND status = 'queued'
       ORDER BY sequence ASC, id ASC
       LIMIT 1
    `;
    const completed = Number(progress?.completed_steps ?? 0);
    const total = Number(progress?.total_steps ?? 0);

    if (nextStep) {
      await tx`
        UPDATE agent_runs
           SET status = 'queued',
               progress_current = ${completed},
               progress_total = ${total},
               current_stage = ${String(nextStep.step_key)},
               updated_at = NOW()
         WHERE id = ${runId}
      `;
      await tx`
        INSERT INTO agent_run_events
          (agent_run_id, event_type, status, message, detail)
        VALUES
          (${runId}, 'run.queued', 'queued',
           ${`Next agent step queued: ${String(nextStep.step_key)}.`},
           ${JSON.stringify({
             next_step: String(nextStep.step_key),
             completed_steps: completed,
             total_steps: total,
           })}::jsonb)
      `;
      return {
        runId,
        status: "queued",
        terminal: false,
        executedSteps: 1,
        message: `Completed ${step.stepKey}; next step queued.`,
      };
    }

    const summary = await completedRunSummary(tx, runId, completed, total);
    await tx`
      UPDATE agent_runs
         SET status = 'completed',
             progress_current = ${completed},
             progress_total = ${total},
             current_stage = NULL,
             summary = ${summary},
             error_summary = NULL,
             completed_at = NOW(),
             updated_at = NOW()
       WHERE id = ${runId}
    `;
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, event_type, status, message, detail)
      VALUES
        (${runId}, 'run.completed', 'completed',
         ${summary},
         ${JSON.stringify({ completed_steps: completed, total_steps: total })}::jsonb)
    `;
    await updateStateLaneTerminalStatus(tx, runId, "completed");
    return {
      runId,
      status: "completed",
      terminal: true,
      executedSteps: 1,
      message: "Agentic run completed.",
    };
  });
}

async function updateStateLaneTerminalStatus(
  tx: SqlTag,
  runId: number,
  status: "completed" | "failed",
): Promise<void> {
  try {
    await tx`
      WITH run_scope AS (
        SELECT COALESCE(
                 NULLIF(upper(btrim(state_code)), ''),
                 NULLIF(upper(btrim(params_json->>'state_code')), '')
               ) AS state_code
          FROM agent_runs
         WHERE id = ${runId}
           AND run_kind IN ('workflow_lane', 'state_agent')
      )
      UPDATE public.agent_state_lanes lane
         SET last_success_at = CASE
               WHEN ${status} = 'completed' THEN NOW()
               ELSE lane.last_success_at
             END,
             failure_count = CASE
               WHEN ${status} = 'failed' THEN lane.failure_count + 1
               ELSE lane.failure_count
             END,
             -- Check back within the hour either way: the scheduler then decides whether
             -- the state is due a monthly full pass, has a backlog to catch up on, or is
             -- idle until next month (state-lane-scheduler.ts).
             next_run_after = NOW() + INTERVAL '1 hour',
             lease_token = NULL,
             lease_expires_at = NULL,
             updated_at = NOW()
        FROM run_scope
       WHERE lane.state_code = run_scope.state_code
    `;
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).toLowerCase();
    if (!message.includes("agent_state_lanes") && !message.includes("does not exist")) {
      throw error;
    }
  }
}

/**
 * A failed run never reaches its later steps. Close them as cancelled so they
 * stop reading as queued work in the ledger and admin views.
 */
async function cancelStepsAfterRunFailure(
  tx: SqlTag,
  runId: number,
  failedStepKey: string,
): Promise<void> {
  const cancelled = await tx`
    UPDATE agent_run_steps
       SET status = 'cancelled',
           error_summary = COALESCE(error_summary, ${`Not run: step ${failedStepKey} failed earlier in this run.`}),
           completed_at = COALESCE(completed_at, NOW()),
           updated_at = NOW()
     WHERE agent_run_id = ${runId}
       AND status = 'queued'
     RETURNING id
  `;
  if (cancelled.length > 0) {
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, event_type, status, message, detail)
      VALUES
        (${runId}, 'run.steps_cancelled', 'cancelled',
         ${`Cancelled ${cancelled.length} queued steps after ${failedStepKey} failed.`},
         ${JSON.stringify({ failed_step: failedStepKey, cancelled_steps: cancelled.length })}::jsonb)
    `;
  }
}

async function failAgenticStep(
  runId: number,
  step: AgentRunStepSnapshot,
  error: unknown,
): Promise<AgentRunExecutionResult> {
  const message = error instanceof Error ? error.message : String(error);
  await withTransaction(async (tx) => {
    const [progress] = await tx`
      SELECT COUNT(*) FILTER (WHERE status IN ('completed', 'skipped'))::int AS completed_steps
        FROM agent_run_steps
       WHERE agent_run_id = ${runId}
    `;
    const completed = Number(progress?.completed_steps ?? 0);
    await tx`
      UPDATE agent_run_steps
         SET status = 'failed',
             error_summary = ${message},
             completed_at = NOW(),
             updated_at = NOW()
       WHERE id = ${step.id}
    `;
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, step_id, event_type, status, message, detail)
      VALUES
        (${runId}, ${step.id}, 'step.failed', 'failed',
         ${message},
         ${JSON.stringify({ step_key: step.stepKey, agent: step.agent, deploy: currentDeploy() })}::jsonb)
    `;
    await tx`
      UPDATE agent_runs
         SET status = 'failed',
             progress_current = ${completed},
             current_stage = ${step.stepKey},
             error_summary = ${message},
             completed_at = NOW(),
             updated_at = NOW()
       WHERE id = ${runId}
    `;
    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, event_type, status, message, detail)
      VALUES
        (${runId}, 'run.failed', 'failed',
         ${message},
         ${JSON.stringify({ failed_step: step.stepKey, completed_steps: completed })}::jsonb)
    `;
    await cancelStepsAfterRunFailure(tx, runId, step.stepKey);
    await updateStateLaneTerminalStatus(tx, runId, "failed");
  });
  return {
    runId,
    status: "failed",
    terminal: true,
    executedSteps: 0,
    message,
  };
}

export interface ReapStaleAgentStepsResult {
  requeued: Array<{ runId: number; stepId: number; stepKey: string; attempt: number }>;
  dead: Array<{ runId: number; stepId: number; stepKey: string; attempts: number }>;
  orphanRunsRequeued: number[];
  /** Pro report runs a killed request left running, closed once their lease lapsed (#1921). */
  reportRunsClosed?: number[];
}

export { MAX_STEP_ATTEMPTS, STALE_RUNNING_STEP_MINUTES };

/**
 * Recover work that a killed invocation left `running`. Runs first in every tick.
 * Each stale step goes back to `queued` (attempt + 1); after MAX_STEP_ATTEMPTS it is
 * marked failed and its run fails, so a poison step can never wedge a lane forever.
 * Every transition writes an agent_run_events row.
 */
export async function reapStaleAgentSteps({
  staleAfterMinutes = STALE_RUNNING_STEP_MINUTES,
  maxAttempts = MAX_STEP_ATTEMPTS,
  scope = null,
}: { staleAfterMinutes?: number; maxAttempts?: number; scope?: AgentRunSelectionScope | null } = {}): Promise<ReapStaleAgentStepsResult> {
  const result: ReapStaleAgentStepsResult = { requeued: [], dead: [], orphanRunsRequeued: [] };
  const staleSteps = await sql`
    SELECT s.id, s.agent_run_id, s.step_key,
           (SELECT COUNT(*)::int
              FROM agent_run_events e
             WHERE e.step_id = s.id
               AND e.event_type = 'step.reaped') AS prior_reaps
      FROM agent_run_steps s
      JOIN agent_runs r ON r.id = s.agent_run_id
     WHERE s.status = 'running'
       AND s.updated_at < NOW() - make_interval(mins => ${staleAfterMinutes})
       AND r.run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
       AND (${scope === null}::boolean OR (
         r.agent_name = ${scope?.agent ?? null} AND r.run_kind = ${scope?.kind ?? null}
         AND r.params_json->>'source' = ${scope?.source ?? null}
       ))
     ORDER BY s.updated_at ASC
     LIMIT 50
  `;

  for (const row of staleSteps) {
    const runId = Number(row.agent_run_id);
    const stepId = Number(row.id);
    const stepKey = String(row.step_key);
    const attempt = Number(row.prior_reaps ?? 0) + 1;

    if (attempt >= maxAttempts) {
      const message = `Step ${stepKey} was left running ${attempt} times (timeout or crash); marked failed after ${maxAttempts} attempts.`;
      await withTransaction(async (tx) => {
        await tx`
          UPDATE agent_run_steps
             SET status = 'failed', error_summary = ${message}, completed_at = NOW(), updated_at = NOW()
           WHERE id = ${stepId} AND status = 'running'
        `;
        await tx`
          UPDATE agent_runs
             SET status = 'failed', current_stage = ${stepKey}, error_summary = ${message},
                 completed_at = NOW(), updated_at = NOW()
           WHERE id = ${runId} AND status IN ('running', 'queued')
        `;
        await tx`
          INSERT INTO agent_run_events
            (agent_run_id, step_id, event_type, status, message, detail)
          VALUES
            (${runId}, ${stepId}, 'step.dead', 'failed', ${message},
             ${JSON.stringify({ step_key: stepKey, attempts: attempt, reaper: true, deploy: currentDeploy() })}::jsonb)
        `;
        await cancelStepsAfterRunFailure(tx, runId, stepKey);
        await updateStateLaneTerminalStatus(tx, runId, "failed");
      });
      result.dead.push({ runId, stepId, stepKey, attempts: attempt });
      continue;
    }

    const message = `Step ${stepKey} was left running past ${staleAfterMinutes} minutes; re-queued (attempt ${attempt + 1} of ${maxAttempts}).`;
    await withTransaction(async (tx) => {
      await tx`
        UPDATE agent_run_steps
           SET status = 'queued', started_at = NULL, error_summary = ${message}, updated_at = NOW()
         WHERE id = ${stepId} AND status = 'running'
      `;
      await tx`
        UPDATE agent_runs
           SET status = 'queued', updated_at = NOW()
         WHERE id = ${runId} AND status = 'running'
      `;
      await tx`
        INSERT INTO agent_run_events
          (agent_run_id, step_id, event_type, status, message, detail)
        VALUES
          (${runId}, ${stepId}, 'step.reaped', 'queued', ${message},
           ${JSON.stringify({ step_key: stepKey, attempt, reaper: true })}::jsonb)
      `;
    });
    result.requeued.push({ runId, stepId, stepKey, attempt });
  }

  // A run marked running with no running step (crash between ledger writes) is
  // returned to the queue so its next queued step can execute.
  const orphanRuns = await sql`
    UPDATE agent_runs r
       SET status = 'queued', updated_at = NOW()
     WHERE r.status = 'running'
       AND r.run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
       AND r.updated_at < NOW() - make_interval(mins => ${staleAfterMinutes})
       AND (${scope === null}::boolean OR (
         r.agent_name = ${scope?.agent ?? null} AND r.run_kind = ${scope?.kind ?? null}
         AND r.params_json->>'source' = ${scope?.source ?? null}
       ))
       AND NOT EXISTS (
         SELECT 1 FROM agent_run_steps s
          WHERE s.agent_run_id = r.id AND s.status = 'running'
       )
     RETURNING r.id
  `;
  for (const row of orphanRuns) {
    const runId = Number(row.id);
    await sql`
      INSERT INTO agent_run_events
        (agent_run_id, event_type, status, message, detail)
      VALUES
        (${runId}, 'run.reaped', 'queued',
         'Run was marked running with no running step; returned to the queue.',
         ${JSON.stringify({ reaper: true })}::jsonb)
    `;
    result.orphanRunsRequeued.push(runId);
  }

  // Pro report runs (pro_request, which the queries above never requeue) a killed request left
  // running: their open steps and the run are closed once the lease lapses, whatever the scope or
  // pause, since this is cleanup of a reader's request, not pipeline work (#1921, report-run.ts).
  try {
    result.reportRunsClosed = await sweepInterruptedReportRuns();
  } catch (error) {
    console.error("[reaper] interrupted report-run sweep failed", error instanceof Error ? error.message : String(error));
  }

  return result;
}

/**
 * Provider steps that can spend now: `verify-paid` is left out while neither Darwin pass can act
 * (#1111), so it needs no budget check, provider slot or clear provider stop.
 */
function payingProviderSteps(): readonly string[] {
  return payingProviderStepKeys(verifyPaidMayCallProvider());
}

function stepPaysProvider(stepKey: string): boolean {
  return isPayingProviderStep(stepKey, verifyPaidMayCallProvider());
}

/** True when any queued ledger run's next step is a provider (paid) step that can spend now. */
export async function hasQueuedProviderSteps(): Promise<boolean> {
  const providerSteps = payingProviderSteps();
  if (providerSteps.length === 0) return false;
  const [row] = await sql`
    SELECT 1
      FROM agent_run_steps s
      JOIN agent_runs r ON r.id = s.agent_run_id
     WHERE r.status = 'queued'
       AND r.run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
       AND s.status = 'queued'
       AND s.step_key = ANY(${[...providerSteps]}::text[])
     LIMIT 1
  `;
  return Boolean(row);
}

/** Queued step keys of a run in the order they run. */
async function peekQueuedStepKeys(runId: number, limit: number): Promise<string[]> {
  const rows = await sql`
    SELECT step_key
      FROM agent_run_steps
     WHERE agent_run_id = ${runId}
       AND status = 'queued'
     ORDER BY sequence ASC, id ASC
     LIMIT ${limit}::int
  `;
  return rows.map((row) => String(row.step_key));
}

async function peekNextQueuedStepKey(runId: number): Promise<string | null> {
  const [row] = await sql`
    SELECT step_key
      FROM agent_run_steps
     WHERE agent_run_id = ${runId}
       AND status = 'queued'
     ORDER BY sequence ASC, id ASC
     LIMIT 1
  `;
  return row ? String(row.step_key) : null;
}

async function providerStepGate(
  budgetAllowsProviderSteps: boolean,
): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  if (!budgetAllowsProviderSteps) {
    return { allowed: false, reason: "provider budget policy does not allow provider calls this tick" };
  }
  const control = await getAutomationControl();
  if (!control.enabled) {
    return {
      allowed: false,
      reason: `provider automation stop is active${control.reason ? ` (${control.reason})` : ""}`,
    };
  }
  return { allowed: true };
}

/**
 * About how long each step runs. A step starts only when it can finish by the caller's deadline,
 * so a short step can use the end of a tick that a long one could not.
 *
 * Lane steps were re-measured on 2026-10-15 from `agent_run_steps` (3 days, and state lanes over
 * the last 24 hours): about p90 with a margin, and never so far under p99 that a step started at
 * the deadline would run past the tick's 300 s limit (the deadline is 270 s). Measured seconds,
 * p90 / p99 / max: discover 106 / 111 / 117, fetch 14 / 41 / 62, read 6 / 18 / 73,
 * discover-paid 2 / 5 / 5, read-paid 60 / 127 / 153, extract 52 / 76 / 153 (23 / 62 before #1291's
 * scans), extract-paid 14 / 50 / 66, classify 15 / 28 / 46, verify-paid 0.4 / 3.5 / 13,
 * publish 78 / 131 / 164. Steps not re-measured keep their 2026-10-07 p99.
 *
 * Re-measured 2026-10-17 over 24 hours (`docs/project/findings/2026-10-17-steps-overrun-tick-budget.md`):
 * eleven steps ran past their setting at p99, and publish, extract, classify and discover-paid
 * were killed at the tick's 300 s limit (21 reaped steps started inside a tick). Each is now about
 * its p99, so a step starts only when it can finish inside the 270 s budget.
 */
const STEP_EXPECTED_MS: Record<string, number> = {
  // Reference observation stops at120s, leaving30s for scorer/ledger queries.
  "score-answer-key": 150_000,
  // #2061: priced at 150 s these never started (the tick had p50 68 s left at their turn); the
  // chunk's own budget (work + receipt phase) now fits LIVE_SOURCE_AUDIT.stepMs.
  "deming-live-source-audit":LIVE_SOURCE_AUDIT.stepMs,
  "magellan-live-audit-capture":LIVE_SOURCE_AUDIT.stepMs,
  "deming-live-source-draw":30_000,
  "deming-live-source-archive":30_000,
  // #1107, the 1st of the month only (other days it returns at once): MONTHLY_REVIEW_BUDGET_MS
  // (110 s) bounds the reads and measures, since a measure starts only while it fits at its 30 s
  // statement timeout; 10 s more for the ledger.
  "deming-monthly-review": 120_000,
  // Re-measured 2026-10-17: p50 65 s, p90 143 s, p99 160 s.
  "discover-paid": 165_000,
  "registry-cfpb": 180_000,
  // FDIC CRAPES year: 12 requests (~10 s); Federal Reserve CRAPubWeb: 64 pages (~22 s), both
  // measured from the build container 2026-11-02 (#1805). Priced with room for one slow page.
  "registry-cra": 45_000,
  // Paced to about ten Open States requests a minute; a run ends within about two minutes.
  "registry-state-bills": 120_000,
  // No new site or search starts after 90 s; one in flight can take a few 15 s fetches more.
  "registry-state-reg-news": 170_000,
  "registry-state-bill-news": 120_000,
  // No new item starts after 100 s; up to three page reads and model calls in flight.
  "registry-wire-research": 150_000,
  "read-paid": 110_000,
  read: 30_000,
  discover: 135_000,
  "report-render": 110_000,
  rescue: 110_000,
  "extract-paid": 80_000,
  "verify-paid": 10_000,
  fetch: 45_000,
  // 2026-10-17: Knox lessons' restored-fee read alone averages 53 s (pg_stat_statements).
  extract: 165_000,
  // 2026-10-17: p50 38 s, p90 133 s, p99 221 s, max 278 s (TX). The row loop now stops at
  // PUBLISH_ROW_DEADLINE_MS; re-measure from `phase_ms` before lowering this.
  publish: 225_000,
  // The 40 sweeps a lane publish hands off (hamilton/publish-sweeps.ts), unscoped: their sum per
  // lane publish step over 2026-10-17/18 was p50 about 100 s, p99 201 s. Re-measure from the
  // dry run's `step_ms` before changing it.
  "publish-sweeps": 205_000,
  classify: 160_000,
  // p50 238 s, p90 367 s, max 1,101 s: it never fits a tick, so the tick does not start it
  // (`TICK_EXCLUDED_STEP_KEYS`); its own route runs it.
  "hamilton-answer-eval": 400_000,
  // Up to five memos at once, each up to two 90 s model calls, after the free answers.
  "hamilton-paid-answer-eval": 280_000,
  // The gate replay stops starting answers at 200 s (gate-replay.ts BUDGET_MS); its slowest batch may run past it.
  "hamilton-gate-replay": 280_000,
  // The paid replay batch starts no sample after 100 s; a written answer started then stops by 180 s more.
  "hamilton-paid-gate-replay": 290_000,
  // Two banks at once, each two reads at once of up to 16,000 output tokens (deming/answer-key-rekey.ts).
  "deming-answer-key-rekey": 260_000,
  // Up to 5 blind reads one after another, none started after 120 s; one read in flight past it took
  // at most 74.5 s on the paid extract's 4,110 calls (knox/second-reader.ts), so 200 s fits the tick's 270 s.
  "knox-second-reader": 200_000,
  // Up to 12 banks, starting none after 150 s (deming/reconcile/run.ts).
  "deming-reconcile": 200_000,
  // Five release-review calls of 25 fees, one after another, then their settlement.
  "darwin-release-review-sample": 200_000,
  // The hourly nationwide lane sync (state-lane-scheduler runNationwideLaneSync), run from its own
  // route, never the tick. Measured inside the tick over the 24 hours to 23:55 UTC 2026-10-18:
  // the first tick of each hour started its first step p50 80 s, p90 171 s, max 200 s in.
  "lane-sync": 200_000,
  // A few dozen draft rows and one catalog check each (growth/withdraw.ts).
  "growth-withdraw": 30_000,
  // Darwin's audience relabel batch (300 documents): unlisted, it was priced at the 120 s default
  // and deferred 9 times in 3 hours with 35-108 s left (run 17918, Nov 1-2), though it ran in 12 s.
  // Measured 2026-11-02 over all 77 completed steps: p50 9 s, p95 18 s, max 38 s.
  "audience-relabel": 45_000,
  // Quick-prefixed steps measured over the 30 s quick default (2026-10-17 p99: 57 s, 89-110 s, 48 s).
  "public-discovery": 60_000,
  // #1820: registry steps that download big files, re-measured 2026-10-26 from completed
  // `agent_run_steps` started over the 9 days before (seconds, n / p50 / p90 / p99 / max). Each
  // is priced at about its max, above its p99, so a later partition in the registry tick starts
  // it only when it can finish inside the 270 s budget; otherwise it waits for the next tick's
  // first slot. All stay under 270 s, so each still fits a tick on its own.
  // call-report-summaries 17 / 13 / 31 / 171 / 196
  "registry-call-report-summaries": 200_000,
  // ffiec-call-detail 47 / 16 / 86 / 144 / 153
  "registry-ffiec-call-detail": 155_000,
  // ncua-extras 18 / 50 / 95 / 109 / 110 (was 110 s, the measured max; a little margin added)
  "registry-ncua-extras": 115_000,
  // branch-census-tracts 103 / 33 / 67 / 94 / 122
  "registry-branch-census-tracts": 125_000,
  // industry-events 148 / 18 / 50 / 88 / 104
  "registry-industry-events": 105_000,
  // sec-filings 72 / 23 / 48 / 63 / 78
  "registry-sec-filings": 80_000,
  // cfpb-card-agreements 80 / 1 / 41 / 71 / 71 (was 50 s, under its max)
  "registry-cfpb-card-agreements": 75_000,
  // federal-bills 9 / 6 / 48 / 60 / 61
  "registry-federal-bills": 65_000,
  // fdic-history 18 / 6 / 10 / 37 / 43
  "registry-fdic-history": 45_000,
  // bls-laus 10 / 1 / 39 / 40 / 40
  "registry-bls-laus": 45_000,
  // nic-structure: 6 runs ever, all under a second, but its download allows a 300 s fetch
  // (nic-structure.ts), longer than a later partition is left (it starts by 60 s into the tick,
  // so it has at least 210 s before TICK_DEADLINE_MS). Priced at 240 s so only a tick's first slot
  // starts it; re-measure and lower once it has run. The market-growth sources run under their own
  // keys (registry-census-lehd holds the 240 s LODES fetch: 408 runs, max 25 s, so it keeps the
  // quick default). designation-lists and economy (180 s fetches) fit a later partition as they
  // are; payment-networks completed in at most 3 s (n 73), and its one failure took 56 s.
  // bank-merger-orders (n 213, p99 12 s, one 93 s outlier) keeps the quick default; cfpb (171 s
  // max), state-bills (94 s max) and fred (41 s max) keep their own entries.
  "registry-nic-structure": 240_000,
  // Not measured yet (2026-10-18): each downloads and inflates a Board SDMX zip, H.15 about 68 MB
  // and H.8 about 75 MB, before the BLS/BEA or table reads; priced so a tick starts them early.
  "registry-fred": 150_000,
  "registry-national-series": 150_000,
};
/**
 * Steps the tick never starts, because they do not fit its 270 s budget even alone: the tick
 * always gives its first run a step, and Hamilton's answer eval (200-370 s) started that way
 * killed ticks (runs 6483 and 6552 failed after three tries, Oct 15). They run from their own
 * route (`/api/admin/crew/answer-eval`). The hourly lane sync (`lane-sync`) fits a tick but would
 * spend most of one before any lane work, as it did inside the tick until 2026-10-18; it runs
 * from `/api/admin/crew/lane-sync`. The bounded HMDA identity repair requires an explicit
 * admin advance of its reviewed configuration, so the tick never starts it either.
 */
export const TICK_EXCLUDED_STEP_KEYS = ["hamilton-answer-eval", "hamilton-paid-answer-eval", "hamilton-gate-replay", "hamilton-paid-gate-replay", "lane-sync", HMDA_IDENTITY_REPAIR_STEP_KEY] as const;
/** Steps not listed above: most run in seconds, so this keeps an unknown long one safe. */
const DEFAULT_STEP_EXPECTED_MS = 120_000;
/**
 * Expected runtimes for a direct run, where they differ from a lane's. A Read-now / hand-found run
 * (`atlas.priority_institution`) reads one institution, so its steps are far shorter than a
 * state lane's; priced at lane p99s it waited 17-20 minutes per step (runs 8086 and 8104, Oct 17).
 * Re-measured over the 24 hours to 22:20 UTC 2026-10-17 (about p99, `agent_run_steps`): publish
 * 50 s, extract 106 s, classify 58 s, fetch 15 s, read 2 s. Publish re-priced to its p99, 120 s, on
 * 2026-10-18 like every other step: over the 24 hours to 23:55 UTC Read-now publishes ran p50 28 s,
 * p90 64 s, p99 117 s, max 127 s (16 of 89 over 55 s), and the two reaped that day (IA 44517,
 * WA 44631) took 61 s and 58 s on retry. A state re-search run
 * (`atlas.priority_state_research`) ran no step in that window, so it keeps the lane's prices.
 * A step not listed here uses `STEP_EXPECTED_MS`.
 */
const RUN_SOURCE_STEP_EXPECTED_MS: Record<string, Record<string, number>> = {
  "atlas.priority_institution": { publish: 120_000, extract: 110_000, classify: 60_000, fetch: 20_000, read: 5_000 },
};
/**
 * A publish step's row loop stops this long after the step began (once it has decided
 * PUBLISH_MIN_ROWS_PER_STEP rows); the rows left publish on the next step. TX's 278 s publish
 * (run 8004, Oct 17) ran past the tick's 300 s limit when it started 163 s in.
 */
export const PUBLISH_ROW_DEADLINE_MS = 120_000;
/**
 * The cross-state top-up read is skipped only when the publish step is already this far in. On
 * Oct 17 the sweeps before the rows took 96-129 s, so tying the skip to the row deadline (120 s)
 * skipped it on NC and WI. The rows phase with a top-up took under 8 s (AK, 242 rows) and the
 * sweeps after up to 31 s, so a step that starts the top-up by 160 s ends well under publish's
 * 225 s setting.
 */
export const PUBLISH_TOP_UP_DEADLINE_MS = 160_000;
/**
 * The current-copy re-point (#1200) runs after the publish rows and stops its source checks this
 * long after the publish step began. Each pair traces the live fee and its row on the current copy's
 * text (about 20-25 ms each on a 1,500-line schedule), so a full batch of 500 pairs on long texts
 * could otherwise run past publish's 225 s setting; the sweeps after it took up to 31 s on Oct 17.
 */
export const PUBLISH_REPOINT_DEADLINE_MS = 190_000;
/** Steps measured at a few seconds at most (state-expert, enhance, public-*, registry-*). */
const QUICK_STEP_EXPECTED_MS = 30_000;
const QUICK_STEP_PREFIXES = ["registry-", "public-", "state-expert", "enhance", "lead-watch", "indexnow-ping", "category-guard"];

/**
 * State lanes a tick advances side by side (James, 17 Oct 2026). One at a time, 55 lanes at about
 * 4 minutes a pass came round every 3-4 hours. Set to 1 to go back to one at a time. The scheduler
 * keeps at most MAX_ACTIVE_STATE_LANE_RUNS lane runs queued (state-lane-scheduler.ts).
 */
export const PARALLEL_STATE_LANES = 3;
/** The most lanes a tick may run side by side: each holds a database connection (pool of 5). */
const MAX_PARALLEL_LANES = 3;
/** Steps that take the publish lock; lanes run side by side take turns at them. */
const SERIAL_STEP_KEYS = new Set(["publish", "publish-index", "publish-context"]);

export interface StepTurns {
  /** Waits for this lane's turn; call the returned function when the step is done. */
  take(): Promise<() => void>;
}

export function createStepTurns(): StepTurns {
  let tail: Promise<void> = Promise.resolve();
  return {
    async take() {
      let release!: () => void;
      const previous = tail;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      return release;
    },
  };
}

/**
 * The lanes a tick advances side by side from `index`: the next lanes in the order, with at most
 * one whose next step takes the publish lock. A second publish waits on the first's 225 s turn
 * and then no longer fits the tick, so two parked publishes in a group left the third place as
 * the only one doing work and the queue's reserved lane (#2199) behind them. A lane left out
 * keeps its place in the order and still runs if the tick has room after the group.
 */
export function sideBySideLaneGroup<T extends { run_kind?: unknown; next_step_key?: unknown }>(
  rows: readonly T[],
  index: number,
  done: ReadonlySet<number>,
  size: number,
): Array<{ candidate: T; at: number }> {
  const group: Array<{ candidate: T; at: number }> = [];
  let serial = false;
  for (let at = index; at < rows.length && group.length < size; at += 1) {
    const candidate = rows[at];
    if (candidate.run_kind !== "workflow_lane" || done.has(at)) continue;
    const takesLock = typeof candidate.next_step_key === "string" && SERIAL_STEP_KEYS.has(candidate.next_step_key);
    if (takesLock && serial) continue;
    if (takesLock) serial = true;
    group.push({ candidate, at });
  }
  return group;
}

function isQuickStep(stepKey: string): boolean {
  return !(stepKey in STEP_EXPECTED_MS) && QUICK_STEP_PREFIXES.some((prefix) => stepKey.startsWith(prefix));
}

/**
 * Expected time to reach real work: the run's leading quick steps plus the first step
 * that is not quick. A later run in a tick starts only when this fits, because a run
 * that ran its quick first steps counts as under way and goes ahead of failed-lane
 * retries in the next tick's order.
 */
export function expectedMsToFirstWork(stepKeys: string[], runSource: string | null = null): number {
  let total = 0;
  for (const key of stepKeys) {
    total += expectedStepMs(key, runSource);
    if (!isQuickStep(key)) break;
  }
  return total;
}

/** Direct runs that rank ahead of state lanes and leave the next lane room in the tick. */
export const LANE_ROOM_SOURCES = ["atlas.priority_institution", "atlas.priority_state_research"] as const;

export function isLaneRoomRun(source: string | null | undefined): boolean {
  return source != null && (LANE_ROOM_SOURCES as readonly string[]).includes(source);
}

/**
 * A direct run (`LANE_ROOM_SOURCES`: a state re-search or a Read-now / hand-found institution run)
 * idle this long, with no step finished since it was queued or since its last step, takes one step
 * without leaving lane room. A state re-search's `discover` never fit the room a fresh lane's
 * first work leaves of the 270 s tick, so while fresh lanes kept arriving behind it, it never
 * started (#1421). Since the 2026-10-17 re-measure a fresh lane's first work is ~185 s, so a
 * Read-now run's publish (225 s) or extract (165 s) no longer fits the ~85 s left either; it now
 * waits out lane room the same way.
 *
 * The bound is firm only when the re-search run is the tick's first row. Several waiting re-search
 * runs in one tick can each take a step ahead of the lane, so together they can still eat into
 * its room (#1586).
 */
export const LANE_ROOM_MAX_IDLE_MS = 15 * 60_000;

/**
 * Steps a direct run takes once it has waited out lane room. A state re-search run takes one: its
 * steps are lane-sized, and several waiting ones could eat a lane's room (#1586). A Read-now run
 * takes every step that fits the tick: its steps are seconds long, and one per wait-out left run
 * 8086 queued at publish 47+ minutes after its fetch (Oct 17).
 */
export function waitedOutMaxSteps(source: string | null | undefined, maxStepsPerRun: number): number {
  return source === "atlas.priority_institution" ? maxStepsPerRun : 1;
}

export function waitedOutLaneRoom(source: string | null | undefined, idleMs: number | null | undefined): boolean {
  return isLaneRoomRun(source) && Number(idleMs ?? 0) >= LANE_ROOM_MAX_IDLE_MS;
}

/** Expected time to a lane run's first real work, from its queued steps (`expectedMsToFirstWork`). */
async function laneFirstWorkMs(runId: number): Promise<number> {
  try {
    const steps = await sql<{ step_key: string }[]>`
      SELECT step_key FROM agent_run_steps
       WHERE agent_run_id = ${runId} AND status = 'queued'
       ORDER BY sequence ASC, id ASC
    `;
    return expectedMsToFirstWork(steps.map((step) => String(step.step_key)));
  } catch (error) {
    console.error("laneFirstWorkMs failed:", error);
    return 0;
  }
}

/** Publish sweep timing lives with the sweeps (hamilton/publish-sweeps.ts); re-exported for callers here. */
export { timedSweep };

/**
 * A step left queued because it could not finish by the tick's deadline: one `step.deferred`
 * event on the run ledger, naming the step, its expected time and the time the tick had left.
 * The step runs in a later tick. A failed write never stops the tick.
 */
export async function recordStepDeferral(runId: number, stepKey: string | null, expectedMs: number, msLeft: number): Promise<void> {
  try {
    await sql`
      INSERT INTO agent_run_events (agent_run_id, event_type, status, message, detail)
      VALUES (
        ${runId}, 'step.deferred', 'queued',
        ${`${stepKey ?? "Next step"} left queued: it needs about ${Math.round(expectedMs / 1000)} s and the tick has ${Math.max(0, Math.round(msLeft / 1000))} s left.`},
        ${JSON.stringify({ step_key: stepKey, expected_ms: expectedMs, ms_left: Math.max(0, Math.round(msLeft)) })}::jsonb
      )
    `;
  } catch (error) {
    console.error("recordStepDeferral failed:", error);
  }
}

export function expectedStepMs(stepKey: string | null, runSource: string | null = null): number {
  if (!stepKey) return DEFAULT_STEP_EXPECTED_MS;
  const bySource = runSource ? RUN_SOURCE_STEP_EXPECTED_MS[runSource]?.[stepKey] : undefined;
  if (bySource != null) return bySource;
  if (stepKey in STEP_EXPECTED_MS) return STEP_EXPECTED_MS[stepKey];
  if (QUICK_STEP_PREFIXES.some((prefix) => stepKey.startsWith(prefix))) return QUICK_STEP_EXPECTED_MS;
  return DEFAULT_STEP_EXPECTED_MS;
}

/**
 * Why a step must wait, or null when it may run: the marketing pause holds growth's
 * marketing steps, the pipeline pause holds every other step except the reporting ones
 * (`PAUSE_EXEMPT_STEP_KEYS`).
 */
export function heldByPause(
  stepKey: string,
  pipeline: Pick<AutomationControlState, "enabled" | "reason">,
  marketing: Pick<AutomationControlState, "enabled" | "reason">,
): string | null {
  const scope = pauseScopeForStep(stepKey);
  if (scope === "marketing" && !marketing.enabled) {
    return `Marketing is paused${marketing.reason ? `: ${marketing.reason}` : ""}; run left queued.`;
  }
  if (scope === "pipeline" && !pipeline.enabled) {
    return `Pipeline is paused${pipeline.reason ? `: ${pipeline.reason}` : ""}; run left queued.`;
  }
  return null;
}

/**
 * The oldest queued run started from `source` (`params_json.source`), any hour. A run whose next
 * step the tick never starts (`TICK_EXCLUDED_STEP_KEYS`) is picked up this way by its own route,
 * so a retry the reaper re-queued is never left queued.
 */
export async function oldestQueuedRunBySource(source: string): Promise<number | null> {
  const [row] = await sql<{ id: number | string }[]>`
    SELECT id FROM agent_runs
     WHERE status = 'queued' AND params_json->>'source' = ${source}
     ORDER BY id ASC
     LIMIT 1
  `;
  return row ? Number(row.id) : null;
}

export async function executeAgentRun(
  runId: number,
  options: {
    maxSteps?: number;
    allowProviderSteps?: boolean;
    /** Epoch ms by which a started step should finish; see STEP_EXPECTED_MS. */
    deadlineAt?: number;
    /** False makes the first step wait for the deadline; daily scoreboard work always waits. */
    alwaysRunFirstStep?: boolean;
    /** Leave a paid step queued for a later tick instead of running or skipping it. */
    deferProviderSteps?: boolean;
    /** Shared by the lanes a tick runs side by side; see SERIAL_STEP_KEYS. */
    stepTurns?: StepTurns;
    /** A caller's narrower continuation ceiling, including the actual locked step claim. */
    pauseExemptOnly?: boolean;
  } = {},
): Promise<AgentRunExecutionResult> {
  if (!Number.isInteger(runId) || runId < 1) {
    return {
      runId,
      status: "missing",
      terminal: true,
      executedSteps: 0,
      message: "Invalid agent run id.",
    };
  }

  const existing = await getAgentRun(runId);
  if (!existing) {
    return {
      runId,
      status: "missing",
      terminal: true,
      executedSteps: 0,
      message: "Agent run not found.",
    };
  }
  if (isTerminalRunStatus(existing.status)) {
    return {
      runId,
      status: existing.status,
      terminal: true,
      executedSteps: 0,
      message: `Run is already ${existing.status}.`,
    };
  }

  if (getExecutionBackend() !== "agentic_v1") {
    return blockRunForBackend(runId);
  }
  // Steps are priced by the run that holds them (`RUN_SOURCE_STEP_EXPECTED_MS`).
  const runSource = typeof existing.params?.source === "string" ? existing.params.source : null;

  // Deterministic work is paused by the pipeline control, growth's marketing steps by the
  // marketing control; each leaves the other's runs going. A paused run stays queued
  // (never terminal) so it resumes on its own when its control is re-enabled.
  const [pipeline, marketing] = await Promise.all([getPipelineControl(), getMarketingControl()]);
  const firstQueuedStep = pipeline.enabled && marketing.enabled ? null : await peekNextQueuedStepKey(runId);
  const held = firstQueuedStep ? heldByPause(firstQueuedStep, pipeline, marketing) : null;
  if (held) {
    return {
      runId,
      status: existing.status,
      terminal: false,
      executedSteps: 0,
      message: held,
    };
  }

  const maxSteps = Math.min(Math.max(Math.floor(options.maxSteps ?? 1), 1), 10);
  let executedSteps = 0;
  let lastResult: AgentRunExecutionResult | null = null;

  // The daily route only queues this workflow: even a tick's first run must leave
  // its 150-second reference score queued when it cannot fit the explicit deadline.
  const scoreboardDeadline = existing.runKind === "workflow" && options.deadlineAt != null
    && ((existing.agent === "atlas" && runSource === "atlas.scoreboard")||runSource===LIVE_AUDIT_SOURCE);
  if ((options.alwaysRunFirstStep === false || scoreboardDeadline) && options.deadlineAt != null) {
    const keys = await peekQueuedStepKeys(runId, maxSteps);
    if (Date.now() + expectedMsToFirstWork(keys, runSource) > options.deadlineAt) {
      await recordStepDeferral(runId, keys[0] ?? null, expectedMsToFirstWork(keys, runSource), options.deadlineAt - Date.now());
      return {
        runId,
        status: existing.status,
        terminal: false,
        executedSteps: 0,
        message: "Next substantive step cannot finish by the tick deadline; run left queued.",
        heldForDeadline: true,
      };
    }
  }

  for (let index = 0; index < maxSteps; index += 1) {
    // A step that could not finish by the caller's deadline waits for the next tick; the
    // run stays queued. Other workflows may use the tick's first-step progress override;
    // the daily scoreboard always respects an explicit deadline.
    const nextStepKey = await peekNextQueuedStepKey(runId);
    if (options.pauseExemptOnly && nextStepKey && !PAUSE_EXEMPT_STEP_KEYS.includes(nextStepKey)) {
      return { runId, status: lastResult?.status ?? existing.status, terminal: false, executedSteps,
        message: "Next step is outside the pause-exempt continuation; run left queued." };
    }
    // A later step under a paused control waits, even when this run's first step did not.
    if (index > 0 && nextStepKey && heldByPause(nextStepKey, pipeline, marketing)) break;
    const firstOfTick = index === 0 && (options.alwaysRunFirstStep ?? true) && !scoreboardDeadline;
    if (!firstOfTick && options.deadlineAt != null
      && Date.now() + expectedStepMs(nextStepKey, runSource) > options.deadlineAt) {
      await recordStepDeferral(runId, nextStepKey, expectedStepMs(nextStepKey, runSource), options.deadlineAt - Date.now());
      break;
    }
    // Provider steps (paid model calls) additionally require the global automation
    // stop to be clear and the caller to have provider budget for this tick.
    if (nextStepKey && stepPaysProvider(nextStepKey)) {
      if (options.deferProviderSteps) {
        return {
          runId,
          status: lastResult?.status ?? existing.status,
          terminal: false,
          executedSteps,
          message: "Paid step left queued for a later tick (this tick's paid-run cap is used).",
        };
      }
      const gate = await providerStepGate(options.allowProviderSteps ?? true);
      if (!gate.allowed) {
        // A paid pass is optional: when the budget or the stop blocks it, record it as
        // skipped and let the free steps behind it run. It never stalls the run.
        const blocked = await prepareNextAgenticStep(runId, {
          pauseExemptOnly: options.pauseExemptOnly,
          expectedStepKey: nextStepKey,
        });
        if (blocked.kind !== "ready") {
          return {
            runId,
            status: blocked.kind === "missing" ? "missing" : blocked.status,
            terminal: blocked.kind === "missing" || blocked.kind === "terminal",
            executedSteps,
            message: blocked.kind === "missing" ? "Agent run not found." : blocked.message,
          };
        }
        lastResult = await finishAgenticStep(runId, blocked.prepared.step, {
          status: "skipped",
          summary: `Paid pass skipped: ${gate.reason}.`,
          detail: { budget_stopped: true, budget_reason: gate.reason, processed: 0 },
        });
        executedSteps += 1;
        if (lastResult.terminal) return { ...lastResult, executedSteps };
        continue;
      }
    }

    // Lanes run side by side take turns at a publish step: they share one database lock
    // (agents.hamilton.publish), and a step waiting on it would hold a connection and tick time.
    let releaseTurn: (() => void) | null = null;
    if (options.stepTurns && nextStepKey && SERIAL_STEP_KEYS.has(nextStepKey)) {
      releaseTurn = await options.stepTurns.take();
      // The wait used tick time: start the step only if it still fits.
      if (options.deadlineAt != null && Date.now() + expectedStepMs(nextStepKey, runSource) > options.deadlineAt) {
        releaseTurn();
        await recordStepDeferral(runId, nextStepKey, expectedStepMs(nextStepKey, runSource), options.deadlineAt - Date.now());
        break;
      }
    }
    try {
      const prepared = await prepareNextAgenticStep(runId, { pauseExemptOnly: options.pauseExemptOnly });
      if (prepared.kind === "missing") {
        return {
          runId,
          status: "missing",
          terminal: true,
          executedSteps,
          message: "Agent run not found.",
        };
      }
      if (prepared.kind === "terminal" || prepared.kind === "busy" || prepared.kind === "held") {
        return {
          runId,
          status: prepared.status,
          terminal: prepared.kind === "terminal",
          executedSteps,
          message: prepared.message,
        };
      }

      const { run, step } = prepared.prepared;
      try {
        const outcome =
          step.stepKey === "discover" ||
          step.stepKey === "rescue" ||
          step.stepKey === "fetch" ||
          step.stepKey === "read" ||
          isProviderStep(step.stepKey) ||
          step.stepKey === "public-discovery" ||
          step.stepKey === "public-audit" ||
          // A blocked report is marked failed and then the step throws; outside a
          // transaction, so the job keeps its failed status and recorded findings.
          step.stepKey === "report-reconcile" ||
          // The lane sync writes through its own statements; a step transaction would sit idle.
          step.stepKey === "lane-sync" ||
          // A person's bounded HMDA repair verifies its source before opening its own transaction.
          step.stepKey === HMDA_IDENTITY_REPAIR_STEP_KEY ||
          Object.values(LIVE_AUDIT_STEPS).includes(step.stepKey as never) ||
          isRegistryStepKey(step.stepKey)
            ? await executeAgenticStep(sql, run, step)
            : await withTransaction((tx) => executeAgenticStep(tx, run, step));
        lastResult = await finishAgenticStep(runId, step, withLessonsApplied(step, outcome));
        executedSteps += 1;
        if (lastResult.terminal) return { ...lastResult, executedSteps };
      } catch (error) {
        const failed = await failAgenticStep(runId, step, error);
        return { ...failed, executedSteps };
      }
    } finally {
      releaseTurn?.();
    }
  }

  return {
    runId,
    status: lastResult?.status ?? "queued",
    terminal: Boolean(lastResult?.terminal),
    executedSteps,
    message: lastResult?.message ?? "No queued agent step was executed.",
  };
}

/**
 * Sources of the one-off paid batches James approved, each queued one run at a time by its own
 * scheduler and capped there: the answer-key re-key (deming/answer-key-rekey-schedule.ts) and the
 * Darwin release-review sample (darwin/release-review-sample.ts), and Knox's blind second reader
 * (knox/second-reader.ts). They rank ahead of state lanes once queued 30 minutes, so an approved
 * batch actually runs (Nov 1: both sat queued for hours; Nov 8: the second reader's first run sat
 * queued behind 20 lane runs and was never reached).
 */
export const ONE_OFF_PAID_BATCH_SOURCES: readonly string[] = [
  "deming.answer_key_rekey",
  "darwin.release_review_sample",
  "knox.second_reader",
];

/**
 * A run that is not a lane, a report or a direct run (LANE_ROOM_SOURCES), has finished no step for
 * 30 minutes, and whose next step deferred this many times in the last 2 hours for lack of tick room,
 * ranks ahead of state lanes (the one general rule behind the scoreboard, live-audit and
 * one-off-batch special cases). Paying provider and marketing steps are never promoted this way.
 */
export const DEFERRAL_AGING_MIN_DEFERRALS = 3;

export async function executeQueuedAgentRuns({
  runLimit = 2,
  maxStepsPerRun = 1,
  allowProviderSteps = true,
  budgetPolicyId = null,
  maxProviderCallsPerRun = null,
  maxEstimatedCostMicrousd = null,
  providerRunLimit = null,
  deadlineAt,
  paused = { pipeline: false, marketing: false },
  parallelLanes = PARALLEL_STATE_LANES,
  scope = null,
  pauseExemptOnly = false,
}: {
  /** State lanes advanced side by side this tick; 1 runs them one after another. */
  parallelLanes?: number;
  runLimit?: number;
  maxStepsPerRun?: number;
  allowProviderSteps?: boolean;
  budgetPolicyId?: number | null;
  maxProviderCallsPerRun?: number | null;
  maxEstimatedCostMicrousd?: number | null;
  /**
   * Operator pauses in force this tick. A run whose next queued step is held by one
   * (`heldByPause`) is not selected, so held data runs cannot crowd growth's marketing
   * runs out of the run limit while the pipeline is paused, nor the reverse.
   */
  paused?: { pipeline: boolean; marketing: boolean };
  /**
   * Runs that may take paid steps this tick; later runs do only free steps and leave
   * their next paid step queued. Null means every run may.
   */
  providerRunLimit?: number | null;
  /** Step finish deadline; the first-run progress override excludes the daily scoreboard. */
  deadlineAt?: number;
  /** Restrict a continuation drain without widening another workflow's pause exemption. */
  scope?: AgentRunSelectionScope | null;
  /** Keep a narrow pause continuation inside the existing exempt step list, even after control changes. */
  pauseExemptOnly?: boolean;
} = {}): Promise<ExecuteQueuedAgentRunsResult> {
  const safeRunLimit = Math.min(Math.max(Math.floor(runLimit), 1), 10);
  // Keep mandatory paid jobs out of a capped tick's run limit. A state's optional
  // paid pass must still reach executeAgentRun's skip receipt when free work follows;
  // otherwise three lanes waiting at paid steps fill every active lane slot forever.
  // A `verify-paid` step that cannot pay (#1111) counts as free work here.
  const providerSteps = [...payingProviderSteps()];
  const rows = await sql`
    SELECT r.id, r.run_kind, r.params_json->>'source' AS source,
           -- Time since the run last did anything: its last finished step, else when it was queued.
           EXTRACT(EPOCH FROM NOW() - progress.last_work_at) * 1000 AS idle_ms,
           -- A lane's next step: lanes side by side take turns at publication (#2199).
           (SELECT next_step.step_key FROM agent_run_steps next_step
             WHERE next_step.agent_run_id = r.id AND next_step.status = 'queued'
             ORDER BY next_step.sequence ASC, next_step.id ASC LIMIT 1) AS next_step_key
      FROM agent_runs r
      LEFT JOIN agent_state_lanes lane
        ON r.run_kind = 'workflow_lane' AND lane.state_code = upper(btrim(r.state_code))
      LEFT JOIN LATERAL (
        SELECT COALESCE(MAX(done.completed_at), r.started_at) AS last_work_at
          FROM agent_run_steps done WHERE done.agent_run_id = r.id
      ) progress ON true
     WHERE r.run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
       AND r.status = 'queued'
       AND (${scope === null}::boolean OR (
         r.agent_name = ${scope?.agent ?? null}
         AND r.run_kind = ${scope?.kind ?? null}
         AND r.params_json->>'source' = ${scope?.source ?? null}
       ))
       AND (
         ${allowProviderSteps}
         OR (r.run_kind = 'workflow_lane' AND EXISTS (
           SELECT 1 FROM agent_run_steps optional
            WHERE optional.agent_run_id = r.id
              AND optional.status = 'queued'
              AND optional.step_key = ANY(${[...OPTIONAL_PAID_PASS_STEP_KEYS]}::text[])
              AND optional.sequence = (
                SELECT MIN(first_step.sequence) FROM agent_run_steps first_step
                 WHERE first_step.agent_run_id = r.id AND first_step.status = 'queued'
              )
              AND EXISTS (
                SELECT 1 FROM agent_run_steps later
                 WHERE later.agent_run_id = r.id AND later.status = 'queued'
                   AND later.sequence > optional.sequence
                   AND NOT later.step_key = ANY(${providerSteps}::text[])
              )
              AND NOT EXISTS (
                SELECT 1 FROM agent_run_steps required
                 WHERE required.agent_run_id = r.id AND required.status = 'queued'
                   AND required.step_key = ANY(${providerSteps}::text[])
                   AND NOT required.step_key = ANY(${[...OPTIONAL_PAID_PASS_STEP_KEYS]}::text[])
              )
         ))
         OR NOT EXISTS (
           SELECT 1
             FROM agent_run_steps s
            WHERE s.agent_run_id = r.id
              AND s.status = 'queued'
              AND s.step_key = ANY(${providerSteps}::text[])
              AND s.sequence = (
                SELECT MIN(s2.sequence)
                  FROM agent_run_steps s2
                 WHERE s2.agent_run_id = r.id
                   AND s2.status = 'queued'
              )
         )
       )
       AND NOT EXISTS (
         SELECT 1
           FROM agent_run_steps s
          WHERE s.agent_run_id = r.id
            AND s.status = 'queued'
            AND s.sequence = (
              SELECT MIN(s2.sequence)
                FROM agent_run_steps s2
               WHERE s2.agent_run_id = r.id
                 AND s2.status = 'queued'
            )
            AND (
              (${paused.marketing} AND s.step_key = ANY(${[...MARKETING_STEP_KEYS]}::text[]))
              OR (${paused.pipeline}
                AND NOT s.step_key = ANY(${[...MARKETING_STEP_KEYS]}::text[])
                AND NOT s.step_key = ANY(${[...PAUSE_EXEMPT_STEP_KEYS]}::text[]))
              OR (${pauseExemptOnly} AND NOT s.step_key = ANY(${[...PAUSE_EXEMPT_STEP_KEYS]}::text[]))
              -- Long or manual-only steps require their explicit execution route.
              OR s.step_key = ANY(${[...TICK_EXCLUDED_STEP_KEYS]}::text[])
            )
       )
     -- Report runs go first: someone pressed Generate and is watching the page. An idle
     -- state lane gets the next fresh tick before maintenance can consume its publication room.
     -- Then a guard
     -- catch-up run. Then a
     -- run already under way finishes before a new one starts, then a direct run for one
     -- institution (hand-found schedules go that way, not by promoting their whole state
     -- lane), then a retry of a failed state lane, then a state whose report James is
     -- waiting to review, then any run waiting over an hour,
     -- then state lanes by Atlas's priority score (open work, report requests,
     -- near-ready markets), then launch order.
     ORDER BY (r.run_kind = 'report') DESC,
              -- Explicit approved, bounded storage work must not starve behind a stuck publish.
              (r.agent_name='atlas' AND r.run_kind='workflow' AND r.trigger_source='admin'
                AND COALESCE(r.params_json->>'source'=${STORAGE_ROLLOUT_SOURCE},false)) DESC,
              -- The daily scoreboard holds its 150 s score step for a tick with that much left,
              -- and fresh lanes left at most 128 s, so run 9476 sat queued all of Oct 19 with
              -- the storage watch behind it. Once lanes have had 15 minutes it goes first.
              (COALESCE(r.params_json->>'source' = 'atlas.scoreboard', false)
                AND r.started_at < NOW() - INTERVAL '15 minutes') DESC,
              -- The live-source diagnostic (#2061) is at most one queued run, admitted by this tick, with
              -- one 90 s step. Ranked with ordinary queued work it had p50 68 s left at its turn and
              -- deferred 929 times in 12 days without one chunk. It goes before lanes, except on a
              -- tick that also holds the publish-sweeps run, which needs the tick's front for 205 s.
              (COALESCE(r.params_json->>'source' = ${LIVE_AUDIT_SOURCE}, false)
                AND NOT EXISTS (SELECT 1 FROM agent_runs sweep WHERE sweep.status = 'queued'
                  AND sweep.params_json->>'source' = 'hamilton.publish_sweeps')) DESC,
              -- A one-off paid batch James approved (ONE_OFF_PAID_BATCH_SOURCES) is one run at a time
              -- with one long step. Ranked with ordinary queued work it was reached only after lanes and
              -- runs under way had used the tick, with 35-83 s left for a 200-260 s step, so it deferred
              -- every tick (the answer-key re-key from 18:30, the release-review sample from 22:31,
              -- Nov 1). After 30 minutes queued it goes before lanes, while the tick is fresh.
              (COALESCE(r.params_json->>'source' = ANY(${[...ONE_OFF_PAID_BATCH_SOURCES]}::text[]), false)
                AND r.started_at < NOW() - INTERVAL '30 minutes') DESC,
              -- Any other run whose next step keeps deferring for lack of tick room (DEFERRAL_AGING_*):
              -- the scoreboard, the live audit and the one-off batches above each starved this way
              -- and each got its own rule. Darwin's v5 audience dry run (run 17918, one 120 s step)
              -- deferred 9 times in 3 hours on Nov 1-2 with 35-97 s left at its turn. A run that has
              -- finished no step for 30 minutes, and whose next step deferred 3 times in the last
              -- 2 hours, goes before lanes. Idle, not merely queued: a run that does steps each tick
              -- and defers only its last one is making progress and is never promoted. Lanes, report
              -- runs and direct runs (LANE_ROOM_SOURCES, with their own wait-out) keep their own
              -- rules; paying provider and marketing steps are not promoted, so paid work and
              -- outreach never jump the queue this way.
              (r.run_kind NOT IN ('workflow_lane', 'report')
                AND NOT COALESCE(r.params_json->>'source' = ANY(${[...LANE_ROOM_SOURCES]}::text[]), false)
                AND progress.last_work_at < NOW() - INTERVAL '30 minutes'
                AND EXISTS (
                  SELECT 1 FROM agent_run_steps next_step
                   WHERE next_step.agent_run_id = r.id
                     AND next_step.status = 'queued'
                     AND next_step.sequence = (SELECT MIN(s3.sequence) FROM agent_run_steps s3
                                                WHERE s3.agent_run_id = r.id AND s3.status = 'queued')
                     AND NOT next_step.step_key = ANY(${[...payingProviderSteps(), ...MARKETING_STEP_KEYS]}::text[])
                     AND (SELECT COUNT(*) FROM agent_run_events deferral
                           WHERE deferral.agent_run_id = r.id
                             AND deferral.event_type = 'step.deferred'
                             AND deferral.detail->>'step_key' = next_step.step_key
                             AND deferral.created_at > NOW() - INTERVAL '2 hours') >= ${DEFERRAL_AGING_MIN_DEFERRALS}
                )) DESC,
              (r.run_kind = 'workflow_lane'
                AND progress.last_work_at < NOW() - INTERVAL '15 minutes') DESC,
              CASE WHEN r.run_kind = 'workflow_lane'
                     AND progress.last_work_at < NOW() - INTERVAL '15 minutes'
                   THEN progress.last_work_at END ASC NULLS LAST,
              -- A deployed guard or frequency fix (hamilton/guard-catch-up.ts): two short steps,
              -- once per version. Behind runs under way it waited 10+ minutes (run 3231, Oct 9).
              -- Growth's stale-outreach withdrawal (growth/withdraw.ts) is one short step, at most
              -- once a day, and ranks with it so the tick that queues it also runs it.
              -- The publish-sweeps run (hamilton/publish-sweeps.ts) is one step at most once a tick; it ranks
              -- first so it starts while the tick still has room for its 205 s.
              COALESCE(r.params_json->>'source' IN ('hamilton.guard_catch_up', 'growth.outreach_withdraw', 'hamilton.publish_sweeps'), false) DESC,
              EXISTS (
                SELECT 1 FROM agent_run_steps done
                 WHERE done.agent_run_id = r.id AND done.status <> 'queued'
              ) DESC,
              -- Atlas's direct runs for one institution (atlas/priority-institutions.ts):
              -- a hand-found schedule or a large bank missing its overdraft fee; and its
              -- direct re-search of one state's missed banks (atlas/priority-state-research.ts).
              -- They go ahead of state lanes only while a lane has started a step in the last
              -- ten minutes: three or four direct runs fill a tick, and a lane's first step
              -- needs most of one, so ranking them first every tick starved every lane
              -- (no lane started 08:52-09:25 on 2026-10-07, Tennessee included).
              (COALESCE(r.params_json->>'source' IN ('atlas.priority_institution', 'atlas.priority_state_research'), false)
                AND EXISTS (
                  SELECT 1 FROM agent_run_steps lane_step
                    JOIN agent_runs lane_run ON lane_run.id = lane_step.agent_run_id
                   WHERE lane_run.run_kind = 'workflow_lane'
                     AND lane_step.started_at > NOW() - INTERVAL '10 minutes'
                )) DESC,
              -- A state whose last finished lane run failed retries ahead of routine passes.
              (r.run_kind = 'workflow_lane' AND (
                SELECT prior.status FROM agent_runs prior
                 WHERE prior.run_kind = 'workflow_lane'
                   AND upper(btrim(prior.state_code)) = upper(btrim(r.state_code))
                   AND prior.id < r.id
                   AND prior.status IN ('completed', 'failed')
                 ORDER BY prior.id DESC LIMIT 1
              ) = 'failed') DESC,
              -- A state whose report James is waiting to review (atlas/report-review-states.ts).
              (r.run_kind = 'workflow_lane'
                AND upper(btrim(r.state_code)) = ANY(${reportReviewStates()}::text[])) DESC,
              (r.started_at < NOW() - INTERVAL '1 hour') DESC,
              COALESCE(lane.priority_score, 0) DESC,
              r.started_at ASC, r.id ASC
     LIMIT ${safeRunLimit}
  `;
  // Other runs advance one after another; up to `parallelLanes` state lanes advance side by side.
  // Side by side first held several step transactions open at once, publish steps queued on
  // one advisory lock, and the shared database crawled (Oct 2026). Lanes now take turns at
  // publish (`createStepTurns`), and the reads that held the database are fast (#1793, #1798).
  // The tick deadline still bounds how much work one tick does.
  const results: AgentRunExecutionResult[] = [];
  let providerRuns = 0;
  // A direct run (Read now, a state's re-search) ranks ahead of state lanes, and one that ran its
  // steps until the deadline left the lane behind it no room: on Oct 15 lanes fell to 4-7 an hour
  // while Read-now runs took up to 1,770 s of tick time an hour. Each one now finishes early enough
  // to leave the next lane's first work room in the tick (`laneRoomMs`).
  const firstLaneIndex = rows.findIndex((row) => row.run_kind === "workflow_lane");
  const laneRoomMs = deadlineAt != null && firstLaneIndex >= 0 && rows.slice(0, firstLaneIndex).some((row) => isLaneRoomRun(row.source))
    ? await laneFirstWorkMs(Number(rows[firstLaneIndex].id))
    : 0;
  // The first run may take a progress step, except the daily scoreboard's strict deadline;
  // a direct run that left it to the lane passes the opportunity on.
  let firstRunPending = true;
  // Once a state lane is held because its first real step would not finish this tick,
  // no lane further down the order starts in its place: a lower lane that fits would
  // count as under way and take the next tick ahead of it (Tennessee waited behind WY
  // this way, 2026-10-07). Other runs can still use the rest of the tick.
  let laneHeld = false;
  const lanesSideBySide = Math.min(Math.max(Math.floor(parallelLanes), 1), MAX_PARALLEL_LANES);
  const stepTurns = createStepTurns();
  const done = new Set<number>();
  const runOne = async (index: number, row: (typeof rows)[number], alwaysRunFirstStep: boolean) => {
    const runId = Number(row.id);
    if (budgetPolicyId !== null || maxProviderCallsPerRun !== null || maxEstimatedCostMicrousd !== null) {
      await sql`
        UPDATE agent_runs
           SET budget_policy_id = COALESCE(${budgetPolicyId}, budget_policy_id),
               max_provider_calls = COALESCE(${maxProviderCallsPerRun}, max_provider_calls),
               max_estimated_cost_microusd = COALESCE(${maxEstimatedCostMicrousd}, max_estimated_cost_microusd),
               updated_at = NOW()
         WHERE id = ${runId}
      `;
    }
    const providerSlot = allowProviderSteps && (providerRunLimit === null || providerRuns < providerRunLimit);
    if (providerSlot) providerRuns += 1;
    const laneRoomRun = laneRoomMs > 0 && index < firstLaneIndex && isLaneRoomRun(row.source);
    // A re-search run that has waited out lane room takes one step on the full deadline, then
    // leaves lane room again (`LANE_ROOM_MAX_IDLE_MS`).
    const waitedOut = laneRoomRun && waitedOutLaneRoom(row.source, row.idle_ms);
    const leavesLaneRoom = laneRoomRun && !waitedOut;
    const result = await executeAgentRun(runId, {
      maxSteps: waitedOut ? waitedOutMaxSteps(row.source, maxStepsPerRun) : maxStepsPerRun,
      allowProviderSteps,
      deadlineAt: leavesLaneRoom && deadlineAt != null ? deadlineAt - laneRoomMs : deadlineAt,
      // Offer the first-step progress override unless it takes the lane's room.
      // executeAgentRun still enforces the daily scoreboard's explicit deadline.
      alwaysRunFirstStep: alwaysRunFirstStep && !leavesLaneRoom,
      deferProviderSteps: allowProviderSteps && !providerSlot,
      stepTurns: row.run_kind === "workflow_lane" ? stepTurns : undefined,
      ...(pauseExemptOnly ? { pauseExemptOnly: true } : {}),
    });
    return { result, passesFirstStep: leavesLaneRoom && result.executedSteps === 0 };
  };
  for (const [index, row] of rows.entries()) {
    if (done.has(index)) continue;
    if (laneHeld && row.run_kind === "workflow_lane") continue;
    // Other first runs may use the progress override; scoreboard and later work must
    // fit the deadline, so a larger run limit fills the tick without overrunning it.
    if (results.length > 0 && deadlineAt != null && Date.now() + QUICK_STEP_EXPECTED_MS > deadlineAt) break;
    if (row.run_kind !== "workflow_lane" || lanesSideBySide === 1) {
      const { result, passesFirstStep } = await runOne(index, row, firstRunPending);
      if (!passesFirstStep) firstRunPending = false;
      results.push(result);
      if (result.heldForDeadline && row.run_kind === "workflow_lane") laneHeld = true;
      continue;
    }
    // This lane and the next lanes in the order, side by side; only the first may take the
    // tick's always-run step.
    const group = sideBySideLaneGroup(rows, index, done, lanesSideBySide);
    for (const { at } of group) done.add(at);
    const outcomes = await Promise.all(
      group.map(({ candidate, at }, position) => runOne(at, candidate, firstRunPending && position === 0)),
    );
    firstRunPending = false;
    for (const { result } of outcomes) {
      results.push(result);
      if (result.heldForDeadline) laneHeld = true;
    }
  }
  return { selected: rows.length, results };
}

export async function getAgentRunSteps(runId: number): Promise<AgentRunStepSnapshot[]> {
  const rows = await sql`
    SELECT id, agent_run_id, step_key, agent_name, title, input_payload, status, sequence,
           summary, error_summary, queued_at, started_at, completed_at, updated_at
      FROM agent_run_steps
     WHERE agent_run_id = ${runId}
     ORDER BY sequence ASC, id ASC
  `;
  return rows.map(mapStep);
}

export async function getAgentRun(runId: number): Promise<AgentRunSnapshot | null> {
  const [row] = await sql`
    SELECT id, agent_name, run_kind, title, status, started_at, completed_at,
           updated_at, trigger_source, triggered_by, correlation_id, backend,
           progress_current, progress_total, current_stage, error_summary,
           summary, params_json
      FROM agent_runs
     WHERE id = ${runId}
  `;
  return row ? mapRun(row) : null;
}

export async function getAgentRunEvents(
  runId: number,
  limit = 100,
): Promise<AgentRunEventSnapshot[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 500);
  const rows = await sql`
    SELECT id, agent_run_id, step_id, event_type, status, message, detail, created_at
      FROM agent_run_events
     WHERE agent_run_id = ${runId}
     ORDER BY created_at DESC, id DESC
     LIMIT ${safeLimit}
  `;
  return rows.reverse().map(mapEvent);
}

export async function listAgentRuns(limit = 20): Promise<AgentRunSnapshot[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
  const rows = await sql`
    SELECT id, agent_name, run_kind, title, status, started_at, completed_at,
           updated_at, trigger_source, triggered_by, correlation_id, backend,
           progress_current, progress_total, current_stage, error_summary,
           summary, params_json
      FROM agent_runs
     WHERE run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
     ORDER BY started_at DESC, id DESC
     LIMIT ${safeLimit}
  `;
  return rows.map(mapRun);
}

export async function listActiveAgentRuns(): Promise<AgentRunSnapshot[]> {
  const rows = await sql`
    SELECT id, agent_name, run_kind, title, status, started_at, completed_at,
           updated_at, trigger_source, triggered_by, correlation_id, backend,
           progress_current, progress_total, current_stage, error_summary,
           summary, params_json
      FROM agent_runs
     WHERE run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
       AND status = ANY(${ACTIVE_STATUSES})
     ORDER BY started_at DESC, id DESC
     LIMIT 20
  `;
  return rows.map(mapRun);
}

export async function cancelAgentRun(
  runId: number,
  cancelledBy: string,
): Promise<{ success: boolean; error?: string }> {
  const [run] = await sql`
    SELECT id, status
      FROM agent_runs
     WHERE id = ${runId}
  `;
  if (!run) return { success: false, error: "Agent run not found" };
  if (!ACTIVE_STATUSES.includes(String(run.status))) {
    return { success: false, error: `Agent run is already ${run.status}` };
  }

  await withTransaction(async (tx) => {
    const [updated] = await tx`
      UPDATE agent_runs
         SET status = 'cancelled',
             summary = 'Cancelled before worker execution',
             cancel_requested_at = NOW(),
             completed_at = NOW(),
             updated_at = NOW()
       WHERE id = ${runId}
       RETURNING id
    `;
    await tx`
      UPDATE agent_run_steps
         SET status = 'cancelled',
             error_summary = COALESCE(error_summary, 'Cancelled before worker execution'),
             completed_at = COALESCE(completed_at, NOW()),
             updated_at = NOW()
       WHERE agent_run_id = ${runId}
         AND status IN ('queued', 'running', 'cancel_requested')
    `;
    if (updated) {
      await tx`
        INSERT INTO agent_run_events
          (agent_run_id, event_type, status, message, detail)
        VALUES
          (${runId}, 'run.cancelled', 'cancelled',
           'Run cancelled before completion.',
           ${JSON.stringify({ cancelled_by: cancelledBy })}::jsonb)
      `;
    }
  });
  return { success: true };
}

export interface CancelAllAgentRunsResult {
  requested: number;
  cancelled: number;
  failed: Array<{ runId: number; error: string }>;
}

export async function cancelAllActiveAgentRuns(
  cancelledBy: string,
): Promise<CancelAllAgentRunsResult> {
  const activeRuns = await sql`
    SELECT id
      FROM agent_runs
     WHERE run_kind = ANY(${[...RUN_KINDS_WITH_LEDGER]})
       AND status IN ('queued', 'running', 'cancel_requested')
     ORDER BY started_at ASC, id ASC
  `;
  const result: CancelAllAgentRunsResult = {
    requested: activeRuns.length,
    cancelled: 0,
    failed: [],
  };

  for (const run of activeRuns) {
    const runId = Number(run.id);
    const cancellation = await cancelAgentRun(runId, cancelledBy);
    if (cancellation.success) {
      result.cancelled += 1;
    } else {
      result.failed.push({ runId, error: cancellation.error ?? "Unknown cancellation failure" });
    }
  }

  return result;
}

/**
 * Schedulers that serialize admission+creation in one short transaction of their own (under their
 * advisory lock) pass it to `startAgentRun`, which then creates the run on that connection only, so
 * the scheduler holds one pool connection, not two. Only these sources may, with only these steps.
 * No execution/HTTP/provider work is allowed in this opt-in creation seam.
 */
const TRANSACTION_RUN_SCOPES: ReadonlyArray<{ source: string; agents: readonly string[]; steps: readonly string[] }> = [
  { source: "deming.live_source_audit", agents: ["atlas", "magellan"], steps: ["deming-live-source-draw", "deming-live-source-audit", "magellan-live-audit-capture", "deming-live-source-archive"] },
  // Knox's blind second reader (second-reader-schedule.ts): its one paid step's provider stop is read on the transaction.
  { source: "knox.second_reader", agents: ["knox"], steps: ["knox-second-reader"] },
];

function inTransactionRunScope(input: StartAgentRunInput): boolean {
  const scope = TRANSACTION_RUN_SCOPES.find((entry) => entry.source === input.params?.source);
  return Boolean(scope && input.reuseTerminal && input.kind === "workflow" && scope.agents.includes(input.agent)
    && input.steps.every((step) => scope.steps.includes(step.key)) && getExecutionBackend() === "agentic_v1");
}

export async function startAgentRun(input: StartAgentRunInput, transaction?: typeof sql): Promise<StartAgentRunResult> {
  if (transaction && !inTransactionRunScope(input)) throw new Error("Invalid transaction run scope");
  const providerOnly = input.steps.length > 0 && input.steps.every((step) => isProviderStep(step.key));
  const normalizedStateCode = normalizeStateCode(input.stateCode ?? input.params?.state_code);
  const params = normalizedStateCode
    ? { ...(input.params ?? {}), state_code: normalizedStateCode }
    : (input.params ?? {});
  const triggerSource = input.triggerSource ?? "admin";
  const progressTotal = input.steps.length;
  const firstStage = input.steps[0]?.key ?? null;

  if (input.idempotencyKey && !input.reuseTerminal) {
    const [existing] = await sql`
      SELECT id, agent_name, run_kind, title, status, started_at, completed_at,
             updated_at, trigger_source, triggered_by, correlation_id, backend,
             progress_current, progress_total, current_stage, error_summary,
             summary, params_json
        FROM agent_runs
       WHERE idempotency_key = ${input.idempotencyKey}
         AND status = ANY(${ACTIVE_STATUSES})
       ORDER BY started_at DESC
       LIMIT 1
    `;
    if (existing) {
      const run = mapRun(existing);
      return { run, steps: await getAgentRunSteps(run.id), reused: true };
    }
  }

  const create = async (tx: typeof sql) => {
    if (input.idempotencyKey && input.reuseTerminal) {
      // One short transaction, no step/HTTP work or nested connection: concurrent
      // daily requests reuse the same original run, including failed/cancelled ones.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`agent_run.once:${input.idempotencyKey}`}, 0))`;
      const [existing] = await tx`
        SELECT id, agent_name, run_kind, title, status, started_at, completed_at,
               updated_at, trigger_source, triggered_by, correlation_id, backend,
               progress_current, progress_total, current_stage, error_summary,
               summary, params_json
          FROM agent_runs
         WHERE idempotency_key = ${input.idempotencyKey}
         ORDER BY started_at ASC, id ASC
         LIMIT 1
      `;
      if (existing) {
        // Existing duplicates remain history; the earliest run is the canonical one.
        const rows = await tx`
          SELECT id, agent_run_id, step_key, agent_name, title, input_payload, status, sequence,
                 summary, error_summary, queued_at, started_at, completed_at, updated_at
            FROM agent_run_steps WHERE agent_run_id = ${Number(existing.id)}
           ORDER BY sequence ASC, id ASC
        `;
        return { run: mapRun(existing), steps: rows.map(mapStep), reused: true };
      }
    }
    // On the caller's transaction a stopped provider refuses here, before any insert, and on that
    // connection: the blocked-run path below would write on a second one.
    if (transaction && providerOnly) await assertAutomationEnabled("agent run launch", tx);
    const [runRow] = await tx`
      INSERT INTO agent_runs
        (agent_name, run_kind, state_code, title, summary, status, params_json,
         trigger_source, triggered_by, idempotency_key, backend,
         progress_current, progress_total, current_stage, started_at, updated_at)
      VALUES
        (${input.agent}, ${input.kind}, ${normalizedStateCode}, ${input.title}, ${input.summary ?? null},
         'queued', ${JSON.stringify(params)}::jsonb, ${triggerSource},
         ${input.triggeredBy}, ${input.idempotencyKey ?? null}, 'agentic_v1',
         0, ${progressTotal}, ${firstStage}, NOW(), NOW())
      RETURNING id, agent_name, run_kind, title, status, started_at, completed_at,
                updated_at, trigger_source, triggered_by, correlation_id, backend,
                progress_current, progress_total, current_stage, error_summary,
                summary, params_json
    `;
    const run = mapRun(runRow);

    for (const [index, step] of input.steps.entries()) {
      await tx`
        INSERT INTO agent_run_steps
          (agent_run_id, step_key, agent_name, title, status, sequence, input_payload)
        VALUES
          (${run.id}, ${step.key}, ${step.agent}, ${step.title},
           'queued', ${index + 1}, ${JSON.stringify(step.input ?? {})}::jsonb)
      `;
    }

    await tx`
      INSERT INTO agent_run_events
        (agent_run_id, event_type, status, message, detail)
      VALUES
        (${run.id}, 'run.created', 'queued',
         'Agentic run accepted by the TypeScript run ledger. No retired external worker process was launched.',
         ${JSON.stringify({
           agent: input.agent,
           kind: input.kind,
           title: input.title,
           steps: input.steps.map((step) => step.key),
         })}::jsonb)
    `;

    const stepRows = await tx`
      SELECT id, agent_run_id, step_key, agent_name, title, input_payload, status, sequence,
             summary, error_summary, queued_at, started_at, completed_at, updated_at
        FROM agent_run_steps
       WHERE agent_run_id = ${run.id}
       ORDER BY sequence ASC, id ASC
    `;

    return {
      run,
      steps: stepRows.map(mapStep),
      reused: false,
    };
  };
  const created = transaction ? await create(transaction) : await withTransaction(create);

  // On the caller's transaction the scope is agentic_v1 and the provider stop was read above.
  if (created.reused || transaction) return created;
  if (getExecutionBackend() !== "agentic_v1") {
    await blockRunForBackend(created.run.id);
    const [run, steps] = await Promise.all([
      getAgentRun(created.run.id),
      getAgentRunSteps(created.run.id),
    ]);
    return { run: run ?? created.run, steps, reused: false };
  }

  // Deterministic runs are always accepted (a pipeline pause leaves them queued).
  // Runs made only of provider steps are blocked at launch while the provider
  // automation stop is active. Mixed runs (a state lane with its paid last passes)
  // are accepted: their paid steps are skipped at execution, the free ones still run.
  try {
    if (providerOnly) {
      await assertAutomationEnabled("agent run launch");
    }
  } catch (error) {
    await blockRunForAutomationStop(
      created.run.id,
      error instanceof Error ? error.message : String(error),
    );
    const [run, steps] = await Promise.all([
      getAgentRun(created.run.id),
      getAgentRunSteps(created.run.id),
    ]);
    return { run: run ?? created.run, steps, reused: false };
  }

  return created;
}

/** `answer_gate_shadow`: the one output gate's shadow verdict on a written answer (#1077 step 4, output-gate-shadow-store.ts). */
export type ProRequestOperation = "report" | "thesis" | "simulate_interpretation" | "ask" | "upload" | "decision" | "ask_memo" | "answer_gate_shadow";

export interface RecordProRequestInput {
  operation: ProRequestOperation;
  title: string;
  status: "completed" | "failed";
  summary: string;
  userId: number | null;
  institutionId?: number | string | null;
  detail?: Record<string, unknown>;
}

/**
 * Records a finished Pro AI request in the run ledger (run_kind 'pro_request'): one
 * run, one step and one event, written in one transaction after the work is done, so
 * no run is ever left "running". Never throws: the ledger must not fail a paid request
 * that already succeeded. Returns the run id, or null when it could not be written
 * (for example before the pro_request migration is applied).
 */
export async function recordProRequest(input: RecordProRequestInput): Promise<number | null> {
  const detail = {
    operation: input.operation,
    user_id: input.userId,
    institution_id: input.institutionId ?? null,
    ...(input.detail ?? {}),
  };
  try {
    return await withTransaction(async (tx) => {
      const [run] = await tx`
        INSERT INTO agent_runs
          (agent_name, run_kind, title, summary, status, params_json, trigger_source,
           triggered_by, backend, progress_current, progress_total, current_stage,
           error_summary, started_at, completed_at, updated_at)
        VALUES
          ('hamilton', 'pro_request', ${input.title}, ${input.summary}, ${input.status},
           ${JSON.stringify(detail)}::jsonb, 'api', ${input.userId ? `user:${input.userId}` : "system"},
           'agentic_v1', 1, 1, ${`pro.${input.operation}`},
           ${input.status === "failed" ? input.summary : null}, NOW(), NOW(), NOW())
        RETURNING id
      `;
      const runId = Number(run.id);
      await tx`
        INSERT INTO agent_run_steps
          (agent_run_id, step_key, agent_name, title, status, sequence, input_payload,
           summary, error_summary, started_at, completed_at, updated_at)
        VALUES
          (${runId}, ${`pro.${input.operation}`}, 'hamilton', ${input.title}, ${input.status}, 1,
           ${JSON.stringify(detail)}::jsonb, ${input.summary},
           ${input.status === "failed" ? input.summary : null}, NOW(), NOW(), NOW())
      `;
      await tx`
        INSERT INTO agent_run_events (agent_run_id, event_type, status, message, detail)
        VALUES (${runId}, ${`run.${input.status}`}, ${input.status}, ${input.summary}, ${JSON.stringify(detail)}::jsonb)
      `;
      return runId;
    });
  } catch {
    return null;
  }
}


export interface InlineAgentRun {
  runId: number;
  stepId: number;
}

/**
 * Opens a run whose one step a person's request does in place (a hand-supplied document's
 * load, `magellan/hand-supplied.ts`): the run and its step start `running`, so the tick never
 * executes them, and `closeInlineAgentRun` settles both. Like `recordProRequest`, but opened
 * before the work so every row the work writes carries the run id.
 */
export async function openInlineAgentRun(input: {
  db?: SqlTag;
  agent: AdminAgent;
  title: string;
  stepKey: string;
  stepTitle: string;
  params: Record<string, unknown>;
  triggeredBy: string;
}): Promise<InlineAgentRun> {
  const db = input.db ?? sql;
  const [run] = await db`
    INSERT INTO agent_runs
      (agent_name, run_kind, title, status, params_json, trigger_source, triggered_by, backend,
       progress_current, progress_total, current_stage, started_at, updated_at)
    VALUES
      (${input.agent}, 'manual_repair', ${input.title}, 'running', ${JSON.stringify(input.params)}::jsonb, 'admin',
       ${input.triggeredBy}, 'agentic_v1', 0, 1, ${input.stepKey}, NOW(), NOW())
    RETURNING id
  `;
  const runId = Number(run.id);
  const [step] = await db`
    INSERT INTO agent_run_steps
      (agent_run_id, step_key, agent_name, title, status, sequence, input_payload, started_at, updated_at)
    VALUES
      (${runId}, ${input.stepKey}, ${input.agent}, ${input.stepTitle}, 'running', 1,
       ${JSON.stringify(input.params)}::jsonb, NOW(), NOW())
    RETURNING id
  `;
  const stepId = Number(step.id);
  await db`
    INSERT INTO agent_run_events (agent_run_id, step_id, event_type, status, message, detail)
    VALUES (${runId}, ${stepId}, 'step.started', 'running', ${input.stepTitle}, ${JSON.stringify(input.params)}::jsonb)
  `;
  return { runId, stepId };
}

/** Settles a run opened by `openInlineAgentRun`: its step, the run and one closing event. */
export async function closeInlineAgentRun(
  handle: InlineAgentRun,
  input: { db?: SqlTag; status: "completed" | "failed"; summary: string; detail?: Record<string, unknown> },
): Promise<void> {
  const db = input.db ?? sql;
  const error = input.status === "failed" ? input.summary : null;
  await db`
    UPDATE agent_run_steps
       SET status = ${input.status}, summary = ${input.summary}, error_summary = ${error},
           completed_at = NOW(), updated_at = NOW()
     WHERE id = ${handle.stepId}
  `;
  await db`
    UPDATE agent_runs
       SET status = ${input.status}, summary = ${input.summary}, error_summary = ${error},
           progress_current = 1, completed_at = NOW(), updated_at = NOW()
     WHERE id = ${handle.runId}
  `;
  await db`
    INSERT INTO agent_run_events (agent_run_id, step_id, event_type, status, message, detail)
    VALUES (${handle.runId}, ${handle.stepId}, ${`run.${input.status}`}, ${input.status}, ${input.summary},
            ${JSON.stringify(input.detail ?? {})}::jsonb)
  `;
}
