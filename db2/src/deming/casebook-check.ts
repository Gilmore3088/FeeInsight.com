// Deming checks a pipeline run against the casebook: pass or fail per case, and a count.
// Plain code, no model. Deming grades; no agent grades itself. Rules in docs/casebook.md.

import { readFileSync } from 'node:fs';
import { overlap, SAME_FEE, sameFee, samePrice, type FeeLine } from './score.ts';
import type { Case, Expectation } from './casebook.ts';
import { toFeeLine, type FeeRecord } from '../fees/record.ts';

/** A kept fee as a run writes it: the scorer's shape, the stored text it was read from, and its
 * family when the run says it. Cases are matched by text, never by institution alone. */
export type OutputFee = FeeLine & { textId: number; family?: string | null };

/** A fee the run looked at and turned down, with its reasons. */
export interface RejectedFee { textId: number; feeName: string; quote: string; problems: string[] }

/** One pipeline run, as the checker reads it, keyed by stored text id. `read` is null when the
 * run did not say which texts it read; then only texts with a kept or rejected fee count as read. */
export interface RunOutput {
  kept: OutputFee[];
  rejected: RejectedFee[];
  read: Set<number> | null;
  unchecked?: Set<number>;   // texts with a fee the checker never got to
}

export interface CaseResult { id: string; pass: boolean; reasons: string[] }

const asLine = (e: Expectation, institutionId: number): FeeLine => ({
  institutionId, feeName: e.feeName, quote: e.quote, priceKind: e.priceKind ?? 'varies',
  amountUsd: e.amountUsd, amountMaxUsd: e.amountMaxUsd, ratePct: e.ratePct, product: e.product,
});

function price(f: FeeLine): string {
  const usd = (n: number | null | undefined) => (n == null ? '?' : `$${n}`);
  switch (f.priceKind) {
    case 'flat': return usd(f.amountUsd);
    case 'range': return `${usd(f.amountUsd)} to ${usd(f.amountMaxUsd)}`;
    case 'rate': return `${f.ratePct}%`;
    default: return f.priceKind;
  }
}
const show = (f: OutputFee) => `"${f.feeName}" ${price(f)}${f.family ? ` (${f.family})` : ''}`;

/** Fields set on the expectation that the fee does not share. Empty means it fits. */
function misfits(e: Expectation, f: OutputFee): string[] {
  const m: string[] = [];
  if (e.product && !(f.product && overlap(e.product, f.product) > 0)) m.push(`product ${f.product ?? 'none'}`);
  if (e.audience && f.audience !== e.audience) m.push(`audience ${f.audience ?? 'none'}`);
  if (e.unit && f.unit !== e.unit) m.push(`unit ${f.unit ?? 'none'}`);
  if (e.family && f.family !== e.family) m.push(`family ${f.family ?? 'not given'}`);
  return m;
}

function checkExpectation(e: Expectation, n: number, c: Case, run: RunOutput): string[] {
  const want = asLine(e, c.text.institutionId);
  const alike = run.kept.filter((f) => f.textId === c.text.textId && sameFee(want, f) >= SAME_FEE);
  const priced = e.priceKind == null ? alike : alike.filter((f) => samePrice(want, f));
  const at = `expectation ${n} (${e.outcome} "${e.feeName}"${e.priceKind ? ` ${price(want)}` : ''})`;

  if (e.outcome === 'present') {
    if (priced.some((f) => misfits(e, f).length === 0)) return [];
    if (!alike.length) return [`${at}: no kept fee like it`];
    return [`${at}: kept instead ${alike.map((f) => `${show(f)}${misfits(e, f).length ? ` [${misfits(e, f).join(', ')}]` : ''}`).join('; ')}`];
  }
  const unknownFamily = e.family ? priced.filter((f) => !f.family) : [];
  if (unknownFamily.length) return [`${at}: the run does not say which family ${unknownFamily.map(show).join('; ')} is in, so this cannot be checked`];
  const offending = e.family ? priced.filter((f) => f.family === e.family) : priced;
  if (offending.length) return [`${at}: kept ${offending.map(show).join('; ')}`];
  if (e.outcome === 'rejected') {
    const seen = run.rejected.some((r) => r.textId === c.text.textId
      && sameFee(want, { ...r, institutionId: want.institutionId, priceKind: 'varies' }) >= SAME_FEE);
    if (!seen) return [`${at}: not kept, but not among the rejected fees either, so it was never looked at`];
  }
  return [];
}

/** One case against one run. A case whose text the run did not read fails: it was not tested. */
export function checkCase(c: Case, run: RunOutput): CaseResult {
  const text = c.text.textId;
  const read = run.read ? run.read.has(text)
    : run.kept.some((f) => f.textId === text) || run.rejected.some((r) => r.textId === text);
  if (!read) {
    const why = run.read ? 'the run did not read this text' : 'the run holds nothing for this text; give its report so an empty read can be told from no read';
    return { id: c.id, pass: false, reasons: [why] };
  }
  if (run.unchecked?.has(text)) return { id: c.id, pass: false, reasons: ['a fee from this text was never checked, so the case was not tested'] };
  const reasons = c.expect.flatMap((e, n) => checkExpectation(e, n, c, run));
  return { id: c.id, pass: reasons.length === 0, reasons };
}

export function checkCasebook(cases: Case[], run: RunOutput): { results: CaseResult[]; passed: number; failed: number } {
  const results = cases.map((c) => checkCase(c, run));
  const passed = results.filter((r) => r.pass).length;
  return { results, passed, failed: results.length - passed };
}

/** Knox's report file: every text read, and every fee the quote check rejected. */
function loadKnoxReport(reportPath: string): { rejected: RejectedFee[]; read: Set<number> } {
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { documents?: { textId: number; note?: string; dropped?: Omit<RejectedFee, 'textId'>[] }[] };
  if (!Array.isArray(report.documents)) throw new Error(`${reportPath} has no list of documents`);
  const docs = report.documents.filter((d) => !(d.note ?? '').startsWith('not read'));
  return {
    rejected: docs.flatMap((d) => (d.dropped ?? []).map((x) => ({ ...x, textId: d.textId }))),
    read: new Set(docs.map((d) => d.textId)),
  };
}

const asOutput = (record: FeeRecord, family: string | null | undefined): OutputFee =>
  ({ ...toFeeLine(record), textId: record.sourceDocumentId, family: family ?? null });

/** Knox's output: its records file (`<out>.records.json`: each fee with its family and the text
 * it was read from) and, when given, its report file. The plain fees file names no text, so it
 * cannot be checked against cases and is refused. */
export function loadKnoxRun(recordsPath: string, reportPath: string | null): RunOutput {
  const items = JSON.parse(readFileSync(recordsPath, 'utf8')) as { family?: string | null; record?: FeeRecord }[];
  if (!Array.isArray(items)) throw new Error(`${recordsPath} is not a list of fees`);
  if (items.some((x) => !x?.record || !Number.isInteger(x.record.sourceDocumentId))) {
    throw new Error(`${recordsPath} is not Knox's records file (<out>.records.json): each fee must carry its record and text`);
  }
  const kept = items.map((x) => asOutput(x.record!, x.family));
  if (!reportPath) return { kept, rejected: [], read: null };
  return { kept, ...loadKnoxReport(reportPath) };
}

/** Darwin's reasons for a fee it never checked: such a fee is neither kept nor rejected. */
export const NEVER_CHECKED = ['not_checked', 'no_stored_text'];

interface DarwinVerdict { family: string; record: FeeRecord; verdict: 'kept' | 'rejected'; reason: string; note: string }

/** Darwin's verdicts file (`<out>.verdicts.json`). A kept verdict is kept; a rejected one is
 * rejected. A fee Darwin never checked marks its text unchecked, so its cases fail rather than
 * pass on nothing. Knox's report, when given, adds the texts Knox read and the fees its quote
 * check rejected, so a text where Knox kept nothing still counts as read. */
export function loadDarwinRun(verdictsPath: string, knoxReportPath: string | null): RunOutput {
  const verdicts = JSON.parse(readFileSync(verdictsPath, 'utf8')) as DarwinVerdict[];
  if (!Array.isArray(verdicts)) throw new Error(`${verdictsPath} is not a list of verdicts`);
  const checked = verdicts.filter((v) => !NEVER_CHECKED.includes(v.reason));
  const knox = knoxReportPath ? loadKnoxReport(knoxReportPath) : null;
  return {
    kept: checked.filter((v) => v.verdict === 'kept').map((v) => asOutput(v.record, v.family)),
    rejected: [
      ...checked.filter((v) => v.verdict === 'rejected').map((v) => ({
        textId: v.record.sourceDocumentId, feeName: v.record.feeName, quote: v.record.quote, problems: [`${v.reason}: ${v.note}`],
      })),
      ...(knox?.rejected ?? []),
    ],
    read: new Set([...checked.map((v) => v.record.sourceDocumentId), ...(knox?.read ?? [])]),
    unchecked: new Set(verdicts.filter((v) => NEVER_CHECKED.includes(v.reason)).map((v) => v.record.sourceDocumentId)),
  };
}
