// Hamilton, the publisher: plain code, no model, no database, no network. One Atlas run in; one
// new, versioned publish out, in out/hamilton/<run id>/: catalog.json (dollar fees),
// rate-catalog.json (rate fees), held.json, diff.json (against the version published before) and
// summary.json, then latest.json points at it. An earlier version is never edited: a version is
// written once, whole, and a run that already has one is refused. Institutions the run did not
// cover keep their previous rows (carry.ts). Rules: docs/hamilton.md.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Verdict } from '../darwin/check.ts';
import { QUOTE_CHECK_VERSION } from '../fees/quote-check.ts';
import { diffCatalogs, type Diff } from './diff.ts';
import {
  FRESH_DAYS, HELD_FLAGS, runBlock, sortVerdicts, type DocumentInfo, type HeldFee, type RunGate, type Sorted,
} from './rule.ts';
import { freshAt, loadVersion, readLatest, type Latest } from './read.ts';
import { approvalOf, approvalsFor, ocrConfirmationsFor, removalsHash } from './approvals.ts';
import { takeLock } from './lock.ts';
import {
  carryForward, coveredInstitutions, massRemovals, MAX_REMOVED_SHARE, type Carried, type MassRemoval,
} from './carry.ts';

export const CATALOG = 'catalog.json';
export const RATE_CATALOG = 'rate-catalog.json';
export const HELD = 'held.json';
export const DIFF = 'diff.json';
export const SUMMARY = 'summary.json';
export const LATEST = 'latest.json';
export { LOCK } from './lock.ts';

export const CUTOVER_NOTE = 'The live site does not read these files. Switching the site to them '
  + '(cutover) is James\'s decision.';

export interface PublishInput {
  run: RunGate & { key?: { name: string } | null };
  verdicts: Verdict[];
  /** Held fees on a document that would be the main source once confirmed (main-source.ts): listed
   * in held.json so a person is asked about them, never published. */
  waiting?: HeldFee[];
  documents: Record<string, DocumentInfo>;
  outDir: string;                 // out/hamilton
  now: Date;
}

export interface Summary {
  runId: string;
  publishedAt: string;
  key: string | null;
  run: { status: string; gatesPassed: boolean; barPassed: boolean | null; startedAt: string | null };
  rules: { heldFlags: readonly string[]; freshDays: number; quoteCheck: string; maxRemovedShare: number };
  counts: {
    verdicts: number; keptByDarwin: number; rejectedByDarwin: number; caseTextFees: number;
    published: number; publishedDollar: number; publishedRate: number; held: number;
    heldOnOtherSource: number;      // of held: fees waiting on a document that would be the main source
    coveredInstitutions: number; carriedForward: number; expired: number;
    catalogRows: number; catalogInstitutions: number;
  };
  heldByReason: Record<string, number>;
  rejectedByReason: Record<string, number>;
  diff: {
    previousVersion: string | null; added: number; removed: number; priceChanged: number;
    unchanged: number; expired: number;
  };
  /** Removals over the limit that James approved in approvals.json, with who and when. */
  approvedRemovals: {
    runId: string; approvedBy: string; approvedAt: string;
    institutionId: number; removed: number; before: number; removalsHash: string;
  }[];
  /** Problems with approvals.json (a malformed entry, an approval for other removals). */
  approvalProblems: string[];
  note: string;
}

export type PublishResult =
  | { published: true; version: string; dir: string; summary: Summary; diff: Diff }
  | { published: false; why: string; sorted: Sorted | null; refusedFile?: string };

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`);
}

function countBy(list: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of list) out[x] = (out[x] ?? 0) + 1;
  return out;
}

export function summarize(
  input: PublishInput, sorted: Sorted, next: Carried, covered: Set<number>, diff: Diff,
): Summary {
  const { run } = input;
  const rejected = Object.values(sorted.rejectedByReason).reduce((s, n) => s + n, 0);
  const rows = [...next.fees, ...next.rates];
  return {
    runId: run.runId, publishedAt: input.now.toISOString(), key: run.key?.name ?? null,
    run: {
      status: run.status, gatesPassed: run.gatesPassed, barPassed: run.barPassed ?? null,
      startedAt: run.startedAt ?? null,
    },
    rules: {
      heldFlags: HELD_FLAGS, freshDays: FRESH_DAYS, quoteCheck: QUOTE_CHECK_VERSION,
      maxRemovedShare: MAX_REMOVED_SHARE,
    },
    counts: {
      verdicts: input.verdicts.length,
      keptByDarwin: input.verdicts.length - rejected - sorted.caseTextFees,
      rejectedByDarwin: rejected, caseTextFees: sorted.caseTextFees,
      published: sorted.fees.length + sorted.rates.length,
      publishedDollar: sorted.fees.length, publishedRate: sorted.rates.length, held: sorted.held.length,
      heldOnOtherSource: input.waiting?.length ?? 0,
      coveredInstitutions: covered.size, carriedForward: next.carried, expired: diff.expired.length,
      catalogRows: rows.length, catalogInstitutions: new Set(rows.map((r) => r.institutionId)).size,
    },
    heldByReason: countBy(sorted.held.flatMap((h) => h.reasons)),
    rejectedByReason: sorted.rejectedByReason,
    diff: {
      previousVersion: diff.previousVersion, added: diff.added.length, removed: diff.removed.length,
      priceChanged: diff.priceChanged.length, unchanged: diff.unchanged, expired: diff.expired.length,
    },
    approvedRemovals: [],
    approvalProblems: [],
    note: CUTOVER_NOTE,
  };
}

const isTime = (s: string | null | undefined) => typeof s === 'string' && !Number.isNaN(Date.parse(s));

/** Why this run cannot become a new version (before any fee is looked at), or null. Versions are
 * ordered by when their run started, so the run and the latest pointer must both say when. */
function versionBlock(input: PublishInput, latest: Latest | null): string | null {
  const id = input.run.runId;
  if (!/^[A-Za-z0-9._-]+$/.test(id)) return `the run id "${id}" cannot name a folder`;
  if (existsSync(join(input.outDir, id))) return `run ${id} is already published; a version is never edited`;
  if (!isTime(input.run.startedAt)) {
    return `run ${id} does not say when it started, so it cannot be ordered against other versions`;
  }
  if (!latest) return null;
  if (!isTime(latest.runStartedAt)) {
    return `the latest version ${latest.version} does not say when its run started; a person must look`;
  }
  if (Date.parse(input.run.startedAt!) < Date.parse(latest.runStartedAt!)) {
    return `run ${id} started before the latest published run ${latest.version}; `
      + 'only a newer run makes a new version';
  }
  return null;
}

/** A refused version is not written; why, and every removal, go to refused/<run id>.json. */
function writeRefusal(input: PublishInput, why: string, body: Record<string, unknown>): string {
  const dir = join(input.outDir, 'refused');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${input.run.runId}.json`);
  writeJson(path, { runId: input.run.runId, refusedAt: input.now.toISOString(), why, ...body });
  return path;
}

/** Write the version whole (temporary folder, then rename), then move latest.json to it. If the
 * pointer cannot be written, the new folder is removed, so no version exists that latest skips. */
function writeVersion(input: PublishInput, next: Carried, sorted: Sorted, diff: Diff, summary: Summary): string {
  const id = input.run.runId;
  const dir = join(input.outDir, id);
  const tmp = join(input.outDir, `.${id}.writing-${process.pid}`);
  const at = summary.publishedAt;
  try {
    mkdirSync(tmp, { recursive: true });
    writeJson(join(tmp, CATALOG), { version: id, publishedAt: at, fees: next.fees });
    writeJson(join(tmp, RATE_CATALOG), { version: id, publishedAt: at, rates: next.rates });
    writeJson(join(tmp, HELD), { version: id, heldFlags: HELD_FLAGS, held: sorted.held });
    writeJson(join(tmp, DIFF), diff);
    writeJson(join(tmp, SUMMARY), summary);
    renameSync(tmp, dir);
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  const pointer: Latest = { version: id, path: id, publishedAt: at, runStartedAt: input.run.startedAt! };
  const latestTmp = join(input.outDir, `.${LATEST}.writing-${process.pid}`);
  try {
    writeJson(latestTmp, pointer);
    renameSync(latestTmp, join(input.outDir, LATEST));
  } catch (err) {
    rmSync(latestTmp, { force: true });
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  return dir;
}

function build(input: PublishInput, latest: Latest | null): PublishResult {
  const ocr = ocrConfirmationsFor(input.outDir);
  const sorted = sortVerdicts(input.verdicts, input.documents, input.now, ocr.confirmed);
  sorted.held.push(...(input.waiting ?? []));
  if (sorted.fees.length + sorted.rates.length === 0) {
    const rejected = Object.values(sorted.rejectedByReason).reduce((s, n) => s + n, 0);
    const why = `no fee of run ${input.run.runId} may be published (${sorted.held.length} held, `
      + `${rejected} rejected by Darwin); an empty version is not written, so the latest version stays`
      + (ocr.problems.length ? `; ${ocr.problems.join('; ')}` : '');
    return { published: false, why, sorted };
  }
  // The previous version as it may be shown now: rows over the 90 days are expired, not removed.
  const previous = latest ? freshAt(loadVersion(input.outDir, latest.path), input.now) : null;
  const covered = coveredInstitutions(input.documents);
  const next = carryForward(previous, sorted, covered);
  const diff = diffCatalogs(previous, next);
  const summary = summarize(input, sorted, next, covered, diff);

  const mass = massRemovals(previous, diff, next, covered);
  const { approved, problems } = approvalsFor(input.outDir, input.run.runId);
  summary.approvalProblems = [...problems, ...ocr.problems];
  const refused: MassRemoval[] = [];
  for (const m of mass) {
    const a = approvalOf(m, approved);
    if ('approval' in a) {
      const { institutions: _i, ...who } = a.approval;
      summary.approvedRemovals.push({
        ...who, institutionId: m.institutionId, removed: m.removed.length, before: m.before,
        removalsHash: removalsHash(m.removed),
      });
    } else {
      refused.push(m);
      if (a.problem) summary.approvalProblems.push(a.problem);
    }
  }
  if (refused.length) {
    const list = refused.map((m) => `${m.institutionId} (${m.removed.length} of ${m.before} removed, `
      + `${m.after} left)`).join(', ');
    const why = `run ${input.run.runId} would remove more than ${100 * MAX_REMOVED_SHARE}% of the fees, `
      + `or every fee, of ${refused.length} institution(s) it covered: ${list}; `
      + 'the version is not written and James decides (approvals.json)'
      + (summary.approvalProblems.length ? `; ${summary.approvalProblems.join('; ')}` : '');
    const institutions = refused.map((m) => ({ ...m, removalsHash: removalsHash(m.removed) }));
    const refusedFile = writeRefusal(input, why, { institutions, diff, summary, held: sorted.held });
    return { published: false, why, sorted, refusedFile };
  }
  const dir = writeVersion(input, next, sorted, diff, summary);
  return { published: true, version: input.run.runId, dir, summary, diff };
}

/** Publish one run, or say why not. Nothing is written unless a whole new version is (a version
 * refused for mass removal writes only its refusal file, for James). */
export function publishRun(input: PublishInput): PublishResult {
  const blocked = runBlock(input.run);
  if (blocked) return { published: false, why: blocked, sorted: null };
  const lock = takeLock(input.outDir);
  if ('heldBy' in lock) return { published: false, why: lock.heldBy, sorted: null };
  try {
    const latest = readLatest(input.outDir);
    const problem = versionBlock(input, latest);
    return problem ? { published: false, why: problem, sorted: null } : build(input, latest);
  } finally {
    lock.release();
  }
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
