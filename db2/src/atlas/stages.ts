// Atlas's stages: each calls the exported functions of the agent that owns the work. Atlas adds
// no reading, checking or scoring of its own; it only passes outputs on, counts them and keeps
// every failure. Plain code, no model.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderLimitError, SpendCapError, SpendPausedError } from '../model/wrapper.ts';
import { convertSource, type StandardSource } from '../rosetta/convert.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { institutionReconciliation, readDocument, type ReadResult } from '../knox/read.ts';
import { reconciliationReceipt } from '../knox/reprints.ts';
import {
  checkDocument, keptByDocument, markTwins, reasonCounts, unchecked, type FeeToCheck, type Verdict,
} from '../darwin/check.ts';
import { familyFeeLines } from '../fees/record.ts';
import { score, type FeeLine } from '../deming/score.ts';
import { keyFeeLines, type KeyFile } from '../deming/key-file.ts';
import { coverage } from '../deming/score-cli.ts';
import type { Case } from '../deming/casebook.ts';
import { checkCasebook, loadDarwinRun, type CaseResult } from '../deming/casebook-check.ts';
import {
  FILE_ID_BASE, type Failure, type FileDocument, type ScoreSummary, type StageContext,
  type StoredText,
} from './record.ts';

/** How many documents one stage works on at once, as in Knox's and Darwin's own CLIs. */
export const PARALLEL = 4;

/** Thrown to an agent's call once the cycle has stopped, so no stage spends after the stop. */
export class CycleStoppedError extends Error {
  constructor() {
    super('the cycle has stopped (spend cap, pause or provider usage limit); no more calls');
    this.name = 'CycleStoppedError';
  }
}

/** A refusal for money, not a fault: the cap, the pause, or the cycle already stopped. */
export const isStopError = (err: unknown) => err instanceof SpendCapError
  || err instanceof SpendPausedError || err instanceof CycleStoppedError || err instanceof ProviderLimitError;

/** A document ready to read: its standard text and whose it is. */
export interface Doc {
  textId: number; institutionId: number; source: StandardSource;
  fetchedAt: string | null;        // from the source, when it is known
  url?: string | null;             // a stored file's address, when Magellan gave one
}

const errText = (err: unknown) => `${(err as Error).name}: ${(err as Error).message}`;

async function eachParallel<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (queue.length) await work(queue.shift()!);
  }));
}

// ---- Rosetta: every stored text and every stored file into one standard text -------------------

export interface TextSet { from: string; texts: Record<string, StoredText> }
export interface RosettaOut { docs: Doc[]; counts: Record<string, number>; failures: Failure[] }

/** Every text id must be one document: an id used twice (two text sets, or a text and a file)
 * is a failure and only the first is kept, so no fee is filed under the wrong document. */
export function rosettaStage(sets: TextSet[], files: FileDocument[]): RosettaOut {
  const docs: Doc[] = [];
  const failures: Failure[] = [];
  const seen = new Map<number, string>();
  const claim = (id: number, from: string): boolean => {
    const first = seen.get(id);
    if (first !== undefined) {
      const detail = `the id is used twice (${first}, and ${from}); only the first is read`;
      failures.push({ item: `text ${id}`, detail });
      return false;
    }
    seen.set(id, from);
    return true;
  };
  let imagePages = 0, ocrPages = 0, lowConfidence = 0, storedTexts = 0, duplicates = 0;
  for (const set of sets) {
    for (const [id, t] of Object.entries(set.texts)) {
      storedTexts++;
      const textId = Number(id);
      const shaped = Number.isInteger(textId) && Number.isInteger(t?.institutionId)
        && typeof t?.text === 'string';
      if (!shaped) {
        const detail = `not a stored text (${set.from}): `
          + 'it needs a whole-number id, an institutionId and a text';
        failures.push({ item: `text ${id}`, detail });
        continue;
      }
      if (textId >= FILE_ID_BASE) {
        const detail = `the id is in the stored-file range (${FILE_ID_BASE} and up); `
          + 'a stored text\'s id is below it';
        failures.push({ item: `text ${id}`, detail });
        continue;
      }
      if (!claim(textId, set.from)) { duplicates++; continue; }
      const source = storedTextSource(textId, t.text, t.pageStarts);
      docs.push({ textId, institutionId: t.institutionId, source, fetchedAt: t.fetchedAt ?? null });
    }
  }
  let notConverted = 0;
  for (const f of files) {
    const item = `document ${f.sourceDocumentId} (${f.format})`;
    if (!claim(f.sourceDocumentId, `stored file ${f.filePath}`)) { duplicates++; continue; }
    try {
      const source = convertSource({
        filePath: f.filePath, format: f.format, sourceDocumentId: f.sourceDocumentId,
      });
      const marked = source.pages.filter((p) => p.needsImageReading);
      imagePages += marked.length;
      // A page that could not be read from its image is a failure of its own, never silent.
      for (const p of marked) {
        if (p.imageReadingError) failures.push({ item: `${item} page ${p.page}`, detail: `not read from its image: ${p.imageReadingError}` });
      }
      if (source.notConverted) {
        notConverted++;
        failures.push({ item, detail: `not converted: ${source.notConverted}` });
        continue;
      }
      ocrPages += marked.filter((p) => p.method === 'ocr_tesseract').length;
      lowConfidence += marked.filter((p) => p.lowConfidence).length;
      docs.push({
        textId: f.sourceDocumentId, institutionId: f.institutionId, source,
        fetchedAt: f.fetchedAt ?? null, url: f.url ?? null,
      });
    } catch (err) {
      notConverted++;
      failures.push({ item, detail: errText(err) });
    }
  }
  return {
    docs, failures,
    counts: {
      storedTexts, files: files.length, converted: docs.length, duplicateIds: duplicates,
      notConverted, pagesNeedingImageReading: imagePages, pagesReadByOcr: ocrPages,
      pagesReadWithLowConfidence: lowConfidence,
    },
  };
}

// ---- Knox: read each document ------------------------------------------------------------------

export interface KnoxOut {
  records: FeeToCheck[];
  fees: FeeLine[];
  documents: Record<string, unknown>[];
  counts: Record<string, number>;
  failures: Failure[];
  reconciliation: ReturnType<typeof reconciliationReceipt>[];
}

/** `stopped()` is asked before each document; once true, the rest are listed as not reached.
 * A refusal for money is not a reader failure; any other error is, stop or no stop. */
export async function knoxStage(
  ctx: StageContext, docs: Doc[], stopped: () => boolean, publishing: ReadonlySet<number> = new Set(),
): Promise<KnoxOut> {
  const results = new Map<number, ReadResult[]>();
  const documents: Record<string, unknown>[] = [];
  const failures: Failure[] = [];
  let read = 0, dropped = 0, notReached = 0, noPrices = 0;
  await eachParallel(docs, async (d) => {
    const base = { textId: d.textId, institutionId: d.institutionId };
    if (stopped()) {
      notReached++;
      documents.push({ ...base, note: 'not read: the cycle stopped before this document' });
      return;
    }
    try {
      const r = await readDocument({
        ...ctx, institutionId: d.institutionId, sourceDocumentId: d.textId, source: d.source,
      });
      if (r.notReadNoPrices) noPrices++;
      results.set(d.institutionId, [...(results.get(d.institutionId) ?? []), r]);
      if (r.completion?.stopKind === 'error') failures.push({ item: `text ${d.textId}`, detail: `partial second read: ${r.completion.stopReason}` });
      read++;
      dropped += r.dropped.length;
      documents.push({
        ...base, kept: r.fees.length, turns: r.turns, costUsd: r.costUsd, note: r.note,
        families: r.families, dropped: r.dropped, searches: r.searches, secondLook: r.secondLook,
        selection: r.selection,
        completion: r.completion,
      });
    } catch (err) {
      documents.push({ ...base, note: `not read: ${errText(err)}` });
      if (isStopError(err)) notReached++;
      else failures.push({ item: `text ${d.textId}`, detail: `not read: ${errText(err)}` });
    }
  });
  const sources = new Map(docs.map((d) => [d.textId, d.source]));
  const reconciliation = [...results.values()].map((r) => institutionReconciliation(r, publishing, sources));
  const records = reconciliation.flatMap((r) => r.records)
    .map((r) => ({ family: r.family ?? 'unknown', record: r.record }));
  const fees = familyFeeLines(records);
  return {
    records, fees, documents, failures, reconciliation: reconciliation.map(reconciliationReceipt),
    counts: {
      documents: docs.length, read, notRead: failures.length, notReached, notReadNoPrices: noPrices,
      feesKept: fees.length, feesDroppedByQuoteCheck: dropped,
    },
  };
}

// ---- Darwin: check each kept fee against its document ------------------------------------------

export interface DarwinOut {
  verdicts: Verdict[];
  /** The same verdicts before the twin and reprint rule (markTwins): Hamilton's schedules rule
   * sets fees aside from these and applies the rule only to what it keeps (src/hamilton/publish-sources.ts). */
  unpaired: Verdict[];
  fees: FeeLine[];
  documents: Record<string, unknown>[];
  counts: Record<string, number>;
  failures: Failure[];
}

/** Every fee in leaves with a verdict. Darwin's notes (a call that failed and left fees
 * unchecked) are all failures, before or after a stop, so none is lost. */
export async function darwinStage(
  ctx: StageContext, records: FeeToCheck[], docs: Doc[], stopped: () => boolean,
): Promise<DarwinOut> {
  const byDoc = new Map<number, FeeToCheck[]>();
  for (const f of records) {
    byDoc.set(f.record.sourceDocumentId, [...(byDoc.get(f.record.sourceDocumentId) ?? []), f]);
  }
  const sources = new Map(docs.map((d) => [d.textId, d.source]));
  const verdicts: Verdict[] = [];
  const documents: Record<string, unknown>[] = [];
  const failures: Failure[] = [];
  await eachParallel([...byDoc.entries()], async ([docId, fees]) => {
    const source = sources.get(docId);
    const base = { textId: docId, fees: fees.length };
    if (!source) {
      verdicts.push(...unchecked(fees, 'no_stored_text', `no stored text for document ${docId}`));
      failures.push({ item: `text ${docId}`, detail: 'no stored text for fees Knox kept from it' });
      documents.push({ ...base, note: 'no stored text' });
      return;
    }
    if (stopped()) {
      verdicts.push(...unchecked(fees, 'not_checked', 'the cycle stopped before this document'));
      documents.push({ ...base, note: 'not checked: the cycle stopped' });
      return;
    }
    try {
      const r = await checkDocument({ ...ctx, source, fees });
      verdicts.push(...r.verdicts);
      documents.push({
        ...base, kept: r.verdicts.filter((v) => v.verdict === 'kept').length,
        turns: r.turns, costUsd: r.costUsd, notes: r.notes,
      });
      for (const n of r.notes) failures.push({ item: `text ${docId}`, detail: n });
    } catch (err) {
      verdicts.push(...unchecked(fees, 'not_checked', `not checked: ${errText(err)}`));
      documents.push({ ...base, note: `not checked: ${errText(err)}` });
      if (!isStopError(err)) {
        failures.push({ item: `text ${docId}`, detail: `not checked: ${errText(err)}` });
      }
    }
  });
  const unpaired = [...verdicts];
  verdicts.splice(0, verdicts.length, ...markTwins(verdicts));
  const keptNow = keptByDocument(verdicts);
  for (const d of documents) if (typeof d.kept === 'number') d.kept = keptNow.get(d.textId as number) ?? 0;
  const fees = familyFeeLines(verdicts);
  const counts: Record<string, number> = {
    feesIn: records.length, verdicts: verdicts.length, kept: fees.length,
    rejected: verdicts.length - fees.length,
  };
  for (const [reason, n] of Object.entries(reasonCounts(verdicts))) counts[`reason_${reason}`] = n;
  if (verdicts.length !== records.length) {
    const detail = `${records.length} fees in but ${verdicts.length} verdicts out`;
    failures.push({ item: 'all fees', detail });
  }
  return { verdicts, unpaired, fees, documents, counts, failures };
}

// ---- Deming: the score and the casebook, from Deming's own code --------------------------------

export function summarize(key: KeyFile, fees: FeeLine[]): ScoreSummary {
  const { total } = score(keyFeeLines(key), fees);
  const cov = coverage(key, fees);
  return {
    precision: total.precision, precisionWorstCase: total.precisionWorstCase, recall: total.recall, coverage: cov.share,
    precisionInterval: total.precisionInterval, recallInterval: total.recallInterval,
    keyLines: total.keyLines, readerFees: total.readerFees, againstUnscored: total.againstUnscored, matched: total.matched,
    wrongPrice: total.wrongPrice, extra: total.extra, missed: total.missed,
    covered: cov.covered, institutions: cov.institutions,
  };
}

/** Deming's casebook check on the files this cycle wrote: Darwin's verdicts and Knox's report. */
export function casebookStage(
  cases: Case[], darwinVerdictsPath: string, knoxReportPath: string,
): { results: CaseResult[]; passed: number; failed: number } {
  return checkCasebook(cases, loadDarwinRun(darwinVerdictsPath, knoxReportPath));
}

export function writeJson(dir: string, name: string, value: unknown): string {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(value, null, 1));
  return path;
}
