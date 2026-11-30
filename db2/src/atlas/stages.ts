// Atlas's stages: each calls the exported functions of the agent that owns the work. Atlas adds
// no reading, checking or scoring of its own; it only passes outputs on, counts them and keeps
// every failure. Plain code, no model.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convertSource, type StandardSource } from '../rosetta/convert.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { institutionRecords, readDocument, type ReadResult } from '../knox/read.ts';
import { checkDocument, keptFeeLines, reasonCounts, unchecked, type FeeToCheck, type Verdict } from '../darwin/check.ts';
import { toFeeLine } from '../fees/record.ts';
import { score, type FeeLine } from '../deming/score.ts';
import { keyFeeLines, type KeyFile } from '../deming/key-file.ts';
import { coverage } from '../deming/score-cli.ts';
import type { CasebookRun, Failure, FileDocument, ScoreSummary, StageContext, StoredText } from './record.ts';

/** How many documents one stage works on at once, as in Knox's and Darwin's own CLIs. */
export const PARALLEL = 4;

/** A document ready to read: its standard text and whose it is. */
export interface Doc { textId: number; institutionId: number; source: StandardSource }

const errText = (err: unknown) => `${(err as Error).name}: ${(err as Error).message}`;

async function eachParallel<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await work(queue.shift()!); }));
}

// ---- Rosetta: every stored text and every stored file into one standard text -------------------

export interface RosettaOut { docs: Doc[]; counts: Record<string, number>; failures: Failure[] }

export function rosettaStage(texts: Record<string, StoredText>, files: FileDocument[]): RosettaOut {
  const docs: Doc[] = [];
  const failures: Failure[] = [];
  let imagePages = 0;
  for (const [id, t] of Object.entries(texts)) {
    const textId = Number(id);
    if (!Number.isInteger(textId) || !Number.isInteger(t?.institutionId) || typeof t?.text !== 'string') {
      failures.push({ item: `text ${id}`, detail: 'not a stored text: it needs a whole-number id, an institutionId and a text' });
      continue;
    }
    docs.push({ textId, institutionId: t.institutionId, source: storedTextSource(textId, t.text, t.pageStarts) });
  }
  for (const f of files) {
    const item = `document ${f.sourceDocumentId} (${f.format})`;
    try {
      const source = convertSource({ filePath: f.filePath, format: f.format, sourceDocumentId: f.sourceDocumentId });
      if (source.notConverted) { failures.push({ item, detail: `not converted: ${source.notConverted}` }); continue; }
      imagePages += source.pages.filter((p) => p.needsImageReading).length;
      docs.push({ textId: f.sourceDocumentId, institutionId: f.institutionId, source });
    } catch (err) {
      failures.push({ item, detail: errText(err) });
    }
  }
  return {
    docs, failures,
    counts: { storedTexts: Object.keys(texts).length, files: files.length, converted: docs.length, notConverted: failures.length, pagesNeedingImageReading: imagePages },
  };
}

// ---- Knox: read each document ------------------------------------------------------------------

export interface KnoxOut {
  records: FeeToCheck[];
  fees: FeeLine[];
  documents: Record<string, unknown>[];
  counts: Record<string, number>;
  failures: Failure[];
}

/** `stopped()` is asked before each document; once true, the rest are listed as not read. */
export async function knoxStage(ctx: StageContext, docs: Doc[], stopped: () => boolean): Promise<KnoxOut> {
  const results = new Map<number, ReadResult[]>();
  const documents: Record<string, unknown>[] = [];
  const failures: Failure[] = [];
  let read = 0, dropped = 0, notReached = 0;
  await eachParallel(docs, async (d) => {
    const base = { textId: d.textId, institutionId: d.institutionId };
    if (stopped()) { notReached++; documents.push({ ...base, note: 'not read: the cycle stopped before this document' }); return; }
    try {
      const r = await readDocument({ ...ctx, institutionId: d.institutionId, sourceDocumentId: d.textId, source: d.source });
      results.set(d.institutionId, [...(results.get(d.institutionId) ?? []), r]);
      read++;
      dropped += r.dropped.length;
      documents.push({ ...base, kept: r.fees.length, turns: r.turns, costUsd: r.costUsd, note: r.note, families: r.families, dropped: r.dropped });
    } catch (err) {
      documents.push({ ...base, note: `not read: ${errText(err)}` });
      if (!stopped()) failures.push({ item: `text ${d.textId}`, detail: `not read: ${errText(err)}` });
      else notReached++;
    }
  });
  const records = [...results.values()].flatMap(institutionRecords).map((r) => ({ family: r.family ?? 'unknown', record: r.record }));
  const fees = records.map((r) => toFeeLine(r.record));
  return {
    records, fees, documents, failures,
    counts: { documents: docs.length, read, notRead: failures.length, notReached, feesKept: fees.length, feesDroppedByQuoteCheck: dropped },
  };
}

// ---- Darwin: check each kept fee against its document ------------------------------------------

export interface DarwinOut { verdicts: Verdict[]; fees: FeeLine[]; documents: Record<string, unknown>[]; counts: Record<string, number>; failures: Failure[] }

export async function darwinStage(ctx: StageContext, records: FeeToCheck[], docs: Doc[], stopped: () => boolean): Promise<DarwinOut> {
  const byDoc = new Map<number, FeeToCheck[]>();
  for (const f of records) byDoc.set(f.record.sourceDocumentId, [...(byDoc.get(f.record.sourceDocumentId) ?? []), f]);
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
      documents.push({ ...base, kept: r.verdicts.filter((v) => v.verdict === 'kept').length, turns: r.turns, costUsd: r.costUsd, notes: r.notes });
      if (!stopped()) for (const n of r.notes) failures.push({ item: `text ${docId}`, detail: n });
    } catch (err) {
      verdicts.push(...unchecked(fees, 'not_checked', `not checked: ${errText(err)}`));
      documents.push({ ...base, note: `not checked: ${errText(err)}` });
      if (!stopped()) failures.push({ item: `text ${docId}`, detail: `not checked: ${errText(err)}` });
    }
  });
  const fees = keptFeeLines(verdicts);
  const byReason = reasonCounts(verdicts);
  const counts: Record<string, number> = { feesIn: records.length, verdicts: verdicts.length, kept: fees.length, rejected: verdicts.length - fees.length };
  for (const [reason, n] of Object.entries(byReason)) counts[`reason_${reason}`] = n;
  if (verdicts.length !== records.length) failures.push({ item: 'all fees', detail: `${records.length} fees in but ${verdicts.length} verdicts out` });
  return { verdicts, fees, documents, counts, failures };
}

// ---- Deming: the score, from Deming's own scorer -----------------------------------------------

export function summarize(key: KeyFile, fees: FeeLine[]): ScoreSummary {
  const { total } = score(keyFeeLines(key), fees);
  const cov = coverage(key, fees);
  return {
    precision: total.precision, recall: total.recall, coverage: cov.share,
    precisionInterval: total.precisionInterval, recallInterval: total.recallInterval,
    keyLines: total.keyLines, readerFees: total.readerFees, matched: total.matched, wrongPrice: total.wrongPrice,
    extra: total.extra, missed: total.missed, covered: cov.covered, institutions: cov.institutions,
  };
}

// ---- Casebook input: what the slot will check once it is wired ---------------------------------

export function casebookRun(knox: KnoxOut, darwin: DarwinOut): CasebookRun {
  const rejected = [
    ...knox.documents.flatMap((d) => ((d.dropped as { feeName: string; quote: string; problems: string[] }[] | undefined) ?? [])
      .map((x) => ({ institutionId: d.institutionId as number, ...x }))),
    ...darwin.verdicts.filter((v) => v.verdict === 'rejected').map((v) => ({
      institutionId: v.record.institutionId, feeName: v.record.feeName, quote: v.record.quote, problems: [`darwin: ${v.reason}${v.note ? ` (${v.note})` : ''}`],
    })),
  ];
  const kept = darwin.verdicts.filter((v) => v.verdict === 'kept').map((v) => ({ ...toFeeLine(v.record), family: v.family }));
  const read = new Set(knox.documents.filter((d) => !String(d.note ?? '').startsWith('not read')).map((d) => d.institutionId as number));
  return { kept, rejected, read };
}

export function writeJson(dir: string, name: string, value: unknown): string {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(value, null, 1));
  return path;
}
