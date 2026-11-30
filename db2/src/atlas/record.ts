// The shapes Atlas works with: one record per stage, the run record, and the two typed slots for
// stages that are not on main yet (Magellan's fetch, Deming's casebook). Plain code, no model.

import type { ModelClient } from '../model/wrapper.ts';
import type { Format } from '../rosetta/convert.ts';
import type { FeeLine } from '../deming/score.ts';

export const STAGES = ['magellan', 'rosetta', 'knox', 'darwin', 'deming', 'casebook'] as const;
export type StageName = (typeof STAGES)[number];

/** ok: ran with no failure. failed: ran, and something in it went wrong (listed). stopped: the
 * spend cap or pause point was reached in it. skipped: not run, because the cycle had stopped or
 * a stage it needs failed. not_wired: the stage is not built into Atlas yet. */
export type StageStatus = 'ok' | 'failed' | 'stopped' | 'skipped' | 'not_wired';

/** One thing that went wrong: which item, and what happened, in plain words. */
export interface Failure { item: string; detail: string }

export interface StageRecord {
  name: StageName;
  status: StageStatus;
  startedAt: string | null;
  finishedAt: string | null;
  inputs: Record<string, unknown>;
  outputs: Record<string, string>;   // what it wrote, by name, as file paths
  counts: Record<string, number>;
  spendUsd: number;                  // ledger total after the stage minus before it
  failures: Failure[];
  note: string;
}

export function newStage(name: StageName, status: StageStatus = 'skipped', note = ''): StageRecord {
  return { name, status, startedAt: null, finishedAt: null, inputs: {}, outputs: {}, counts: {}, spendUsd: 0, failures: [], note };
}

/** A score as the run record keeps it. Shares are 0 to 1. */
export interface ScoreSummary {
  precision: number | null;
  recall: number | null;
  coverage: number | null;
  precisionInterval: [number, number] | null;
  recallInterval: [number, number] | null;
  keyLines: number;
  readerFees: number;
  matched: number;
  wrongPrice: number;
  extra: number;
  missed: number;
  covered: number;
  institutions: number;
}

export type Metric = 'precision' | 'recall' | 'coverage';
export interface GateResult { metric: Metric; value: number | null; gate: number; pass: boolean }
export interface Drop { metric: Metric; previous: number; now: number; points: number }

export interface Stop { stage: StageName; reason: 'cap' | 'pause'; message: string; spentUsd: number }

export interface RunRecord {
  runId: string;
  startedAt: string;
  finishedAt: string;
  status: 'complete' | 'failed' | 'stopped';
  stoppedAt: Stop | null;
  model: string;
  versions: Record<string, string>;
  key: { path: string; name: string; kind: string; institutions: number; lines: number } | null;
  budget: { cycleBudgetUsd: number; capUsd: number; pauseAtUsd: number; ledgerAtStartUsd: number; ledgerAtEndUsd: number; spentUsd: number };
  stages: StageRecord[];
  score: { knox: ScoreSummary | null; final: ScoreSummary | null };
  gates: GateResult[];
  gatesPassed: boolean;
  comparison: { previousRunId: string | null; drops: Drop[] };
  issues: string[];                  // issue draft files written for this run
}

/** A stored document file to convert, as Magellan will hand it over. */
export interface FileDocument { sourceDocumentId: number; institutionId: number; filePath: string; format: Format }

/** A text already taken from a document elsewhere (the read-only copy): the shape Knox's and
 * Darwin's CLIs read, keyed by the stored text id. */
export interface StoredText { institutionId: number; text: string; pageStarts: number[] | null }

/** The context a model stage gets: the one capped wrapper (with Atlas's stop guard on it). */
export interface StageContext { client: ModelClient; model: string; runId: string; now: () => Date }

/** SLOT, wired in a follow-up once Magellan (PR #3046) merges: find and fetch sources, store
 * them, and hand the stored files on. Spend goes through the same client. A stage that stopped
 * at the cap or pause says so in `stoppedBy`. */
export interface FetchResult {
  files: FileDocument[];
  counts: Record<string, number>;
  failures: Failure[];
  stoppedBy: string | null;
  outputs: Record<string, string>;
}
export type FetchStage = (ctx: StageContext) => Promise<FetchResult>;

/** What the casebook checks: the cycle's kept fees with their family, every fee turned down
 * (by Knox's quote check or by Darwin) with its reasons, and the institutions read. */
export interface CasebookRun {
  kept: (FeeLine & { family?: string | null })[];
  rejected: { institutionId: number; feeName: string; quote: string; problems: string[] }[];
  read: Set<number>;
}
export interface CasebookResult { results: { id: string; pass: boolean; reasons: string[] }[]; passed: number; failed: number }
/** SLOT, wired in a follow-up once Deming's casebook (PR #3045) merges: its checkCasebook over
 * the loaded cases. Plain code, no model. */
export type CasebookStage = (run: CasebookRun) => CasebookResult;
