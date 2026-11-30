// Hamilton, the publisher: plain code, no model, no database, no network. One Atlas run in; one
// new, versioned publish out, in out/hamilton/<run id>/: catalog.json (dollar fees),
// rate-catalog.json (rate fees), held.json, diff.json (against the version published before) and
// summary.json, then latest.json points at it. An earlier version is never edited: a version is
// written once, whole, and a run that already has one is refused. Rules: docs/hamilton.md.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Verdict } from '../darwin/check.ts';
import { QUOTE_CHECK_VERSION } from '../fees/quote-check.ts';
import { diffCatalogs, type Diff } from './diff.ts';
import {
  FRESH_DAYS, HELD_FLAGS, runBlock, sortVerdicts, type DocumentInfo, type RunGate, type Sorted,
} from './rule.ts';
import { loadVersion, readLatest, type Latest } from './read.ts';

export const CATALOG = 'catalog.json';
export const RATE_CATALOG = 'rate-catalog.json';
export const HELD = 'held.json';
export const DIFF = 'diff.json';
export const SUMMARY = 'summary.json';
export const LATEST = 'latest.json';

export const CUTOVER_NOTE = 'The live site does not read these files. Switching the site to them '
  + '(cutover) is James\'s decision.';

export interface PublishInput {
  run: RunGate & { key?: { name: string } | null };
  verdicts: Verdict[];
  documents: Record<string, DocumentInfo>;
  outDir: string;                 // out/hamilton
  now: Date;
}

export interface Summary {
  runId: string;
  publishedAt: string;
  key: string | null;
  run: { status: string; gatesPassed: boolean; barPassed: boolean | null; startedAt: string | null };
  rules: { heldFlags: readonly string[]; freshDays: number; quoteCheck: string };
  counts: {
    verdicts: number; keptByDarwin: number; rejectedByDarwin: number; caseTextFees: number;
    published: number; publishedDollar: number; publishedRate: number; institutions: number;
    held: number;
  };
  heldByReason: Record<string, number>;
  rejectedByReason: Record<string, number>;
  diff: { previousVersion: string | null; added: number; removed: number; priceChanged: number; unchanged: number };
  note: string;
}

export type PublishResult =
  | { published: true; version: string; dir: string; summary: Summary; diff: Diff }
  | { published: false; why: string; sorted: Sorted | null };

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`);
}

function countBy(list: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of list) out[x] = (out[x] ?? 0) + 1;
  return out;
}

export function summarize(input: PublishInput, sorted: Sorted, diff: Diff): Summary {
  const { run } = input;
  const rejected = Object.values(sorted.rejectedByReason).reduce((s, n) => s + n, 0);
  const published = sorted.fees.length + sorted.rates.length;
  const institutions = new Set([...sorted.fees, ...sorted.rates].map((r) => r.institutionId)).size;
  return {
    runId: run.runId, publishedAt: input.now.toISOString(), key: run.key?.name ?? null,
    run: {
      status: run.status, gatesPassed: run.gatesPassed, barPassed: run.barPassed ?? null,
      startedAt: run.startedAt ?? null,
    },
    rules: { heldFlags: HELD_FLAGS, freshDays: FRESH_DAYS, quoteCheck: QUOTE_CHECK_VERSION },
    counts: {
      verdicts: input.verdicts.length, keptByDarwin: input.verdicts.length - rejected - sorted.caseTextFees,
      rejectedByDarwin: rejected, caseTextFees: sorted.caseTextFees, published,
      publishedDollar: sorted.fees.length, publishedRate: sorted.rates.length, institutions,
      held: sorted.held.length,
    },
    heldByReason: countBy(sorted.held.flatMap((h) => h.reasons)),
    rejectedByReason: sorted.rejectedByReason,
    diff: {
      previousVersion: diff.previousVersion, added: diff.added.length, removed: diff.removed.length,
      priceChanged: diff.priceChanged.length, unchanged: diff.unchanged,
    },
    note: CUTOVER_NOTE,
  };
}

/** Why this run cannot become a new version (before any fee is looked at), or null. */
function versionBlock(input: PublishInput, latest: Latest | null): string | null {
  const id = input.run.runId;
  if (!/^[A-Za-z0-9._-]+$/.test(id)) return `the run id "${id}" cannot name a folder`;
  if (existsSync(join(input.outDir, id))) {
    return `run ${id} is already published; a version is never edited`;
  }
  const started = input.run.startedAt;
  if (latest && started && latest.runStartedAt && started < latest.runStartedAt) {
    return `run ${id} started before the latest published run ${latest.version}; `
      + 'only a newer run makes a new version';
  }
  return null;
}

/** Publish one run, or say why not. Nothing is written unless a whole new version is. */
export function publishRun(input: PublishInput): PublishResult {
  const blocked = runBlock(input.run);
  if (blocked) return { published: false, why: blocked, sorted: null };
  const latest = readLatest(input.outDir);
  const versionProblem = versionBlock(input, latest);
  if (versionProblem) return { published: false, why: versionProblem, sorted: null };

  const sorted = sortVerdicts(input.verdicts, input.documents, input.now);
  if (sorted.fees.length + sorted.rates.length === 0) {
    const why = `no fee of run ${input.run.runId} may be published (${sorted.held.length} held, `
      + `${Object.values(sorted.rejectedByReason).reduce((s, n) => s + n, 0)} rejected by Darwin); `
      + 'an empty version is not written, so the latest version stays';
    return { published: false, why, sorted };
  }
  const previous = latest ? loadVersion(input.outDir, latest.version) : null;
  const diff = diffCatalogs(previous, sorted);
  const summary = summarize(input, sorted, diff);

  // Written whole into a temporary folder, then renamed: a version is there complete or not at all.
  const id = input.run.runId;
  const dir = join(input.outDir, id);
  const tmp = join(input.outDir, `.${id}.writing-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  writeJson(join(tmp, CATALOG), { version: id, publishedAt: summary.publishedAt, fees: sorted.fees });
  writeJson(join(tmp, RATE_CATALOG), { version: id, publishedAt: summary.publishedAt, rates: sorted.rates });
  writeJson(join(tmp, HELD), { version: id, heldFlags: HELD_FLAGS, held: sorted.held });
  writeJson(join(tmp, DIFF), diff);
  writeJson(join(tmp, SUMMARY), summary);
  renameSync(tmp, dir);

  const pointer: Latest = {
    version: id, path: id, publishedAt: summary.publishedAt, runStartedAt: input.run.startedAt ?? null,
  };
  const latestTmp = join(input.outDir, `.${LATEST}.writing-${process.pid}`);
  writeJson(latestTmp, pointer);
  renameSync(latestTmp, join(input.outDir, LATEST));
  return { published: true, version: id, dir, summary, diff };
}

/** Darwin's verdicts and Atlas's document list for a run, from the files the run record names. */
export function runFiles(record: {
  stages: { name: string; outputs: Record<string, string> }[];
}): { verdicts: Verdict[]; documents: Record<string, DocumentInfo>; problems: string[] } {
  const out = (stage: string, name: string) => record.stages.find((s) => s.name === stage)?.outputs[name];
  const problems: string[] = [];
  const read = <T>(path: string | undefined, what: string, empty: T): T => {
    if (!path) { problems.push(`the run record names no ${what} file`); return empty; }
    try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch (err) {
      problems.push(`the ${what} file ${path} could not be read: ${(err as Error).message}`);
      return empty;
    }
  };
  const verdicts = read<Verdict[]>(out('darwin', 'verdicts'), 'Darwin verdicts', []);
  const documents = read<Record<string, DocumentInfo>>(out('rosetta', 'documents'), 'document list', {});
  return { verdicts, documents, problems };
}
