// The shapes Atlas works with: one record per stage, the run record, and the typed slot for
// Magellan's fetch, which is not on main yet. Plain code, no model.

import type { ModelClient } from '../model/wrapper.ts';
import type { Format } from '../rosetta/convert.ts';
import type { BySource } from '../deming/by-source.ts';

export const STAGES = ['magellan', 'rosetta', 'knox', 'darwin', 'deming', 'audit', 'casebook', 'hamilton'] as const;
export type StageName = (typeof STAGES)[number];

/** ok: ran with no failure. failed: ran, and something in it went wrong (listed). stopped: the
 * spend cap or pause point was reached in it. skipped: not run, because the cycle had stopped or
 * a stage it needs failed, or it was not asked for (no institution list, no casebook). */
export type StageStatus = 'ok' | 'failed' | 'stopped' | 'skipped';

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
  return {
    name, status, startedAt: null, finishedAt: null,
    inputs: {}, outputs: {}, counts: {}, spendUsd: 0, failures: [], note,
  };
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
  againstUnscored?: number; // reader fees on key lines with no scorable price, left out of precision
  precisionWorstCase?: number | null; // precision with every left-out fee counted as an error
  matched: number;
  wrongPrice: number;
  extra: number;
  missed: number;
  covered: number;
  institutions: number;
  /** Measurement only, never gated: the score split by fees from the key's own document and from
   * other documents (`src/deming/by-source.ts`). Final fees only. */
  bySource?: BySource;
}

export type Metric = 'precision' | 'recall' | 'coverage';
export interface GateResult { metric: Metric; value: number | null; gate: number; pass: boolean }
export interface Drop { metric: Metric; previous: number; now: number; points: number }
/** A step's own number (Deming's step audit) that fell by more than the bar allows. */
export interface StepDrop { step: string; previous: number; now: number; points: number }

export interface Stop {
  stage: StageName;
  reason: 'cap' | 'pause' | 'provider_limit';
  message: string;
  spentUsd: number;
}

export interface RunRecord {
  runId: string;
  startedAt: string;
  finishedAt: string;
  status: 'complete' | 'failed' | 'stopped';
  stoppedAt: Stop | null;
  model: string;
  versions: Record<string, string>;
  key: {
    path: string; name: string; kind: string; institutions: number; lines: number;
    linesByFamily: Record<string, number>; // key lines per fee family, and "outside" every family
  } | null;
  budget: {
    cycleBudgetUsd: number; capUsd: number; pauseAtUsd: number;
    ledgerAtStartUsd: number; ledgerAtEndUsd: number; spentUsd: number;
  };
  stages: StageRecord[];
  /** `final` scores every fee Darwin kept from the documents each institution publishes from
   * (src/hamilton/publish-sources.ts), against the key cut to the same documents (src/deming/scope.ts);
   * Hamilton's holds (flags, OCR, freshness) are not applied to it. `knox` and `allSources` use the
   * whole key: `allSources` scores every fee Darwin kept, from every document, for comparison. */
  score: { knox: ScoreSummary | null; final: ScoreSummary | null; allSources?: ScoreSummary | null };
  /** Where each institution's fees are published from, and the fees and key lines left out. */
  publishSources?: {
    version: string; institutions: number;
    fromSchedules: number;           // institutions published from their fee schedules
    fromPages: number;               // institutions with no schedule, published from all their fee pages
    setAside: number;                // kept fees on documents that do not publish
    keyLinesLeftOut: number;         // key lines from those documents, left out of the final score
    keyRepeatsFolded?: number;       // key lines repeating a fee another publishing document prints, counted once
    keyDocumentsLeftOut: number;
    chosen: string; setAsideFile: string;
  } | null;
  gates: GateResult[];
  gatesPassed: boolean;              // precision, recall and coverage each at or above its gate
  barPassed: boolean;                // the gates, and no drop of over 1 point since the last run
  /** One number per step from Deming's step audit (`src/deming-audit`); null when it did not run. */
  steps: Record<string, number | null> | null;
  comparison: {
    previousRunId: string | null; drops: Drop[];
    stepsComparedWith: string | null; // the last complete run of the same input kind with step numbers
    stepDrops: StepDrop[];
  };
  issues: string[];                  // issue draft files written for this run
}

/** Stored files (Magellan's) have ids from here up; a stored text's id is always below. */
export const FILE_ID_BASE = 1_000_000_000_000;

/** A stored document file to convert, as Magellan hands it over. */
export interface FileDocument {
  sourceDocumentId: number;
  institutionId: number;
  filePath: string;
  format: Format;
  fetchedAt?: string | null;       // when Magellan fetched it, or when a person got it
  url?: string | null;             // the address Magellan fetched it from, or a person got it from
  origin?: 'person_supplied';      // set only for a file a person supplied (supplied.ts)
  sourceUrl?: string;              // where a person-supplied file came from (the same as url)
  role?: string | null;            // Magellan's label for it (primary, supporting, ...), when known
}

/** A text already taken from a document elsewhere (the read-only copy): the shape Knox's and
 * Darwin's CLIs read, keyed by the stored text id. */
export interface StoredText {
  institutionId: number; text: string; pageStarts: number[] | null;
  fetchedAt?: string | null;       // when the document was fetched, if the copy says
}

/** The context a model stage gets: the one capped wrapper (with Atlas's stop guard on it). */
export interface StageContext { client: ModelClient; model: string; runId: string; now: () => Date }

/** The fetch stage (Magellan, `fetch.ts`): find and fetch sources, store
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
