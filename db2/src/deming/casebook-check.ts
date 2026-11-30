// Deming checks a pipeline run against the casebook: pass or fail per case, and a count.
// Plain code, no model. Deming grades; no agent grades itself. Rules in docs/casebook.md.

import { readFileSync } from 'node:fs';
import { overlap, SAME_FEE, sameFee, samePrice, type FeeLine } from './score.ts';
import type { Case, Expectation } from './casebook.ts';

/** A kept fee as a run writes it: the scorer's shape, plus the family when the run says it. */
export type OutputFee = FeeLine & { family?: string | null };

/** A fee the run looked at and turned down, with its reasons. */
export interface RejectedFee { institutionId: number; feeName: string; quote: string; problems: string[] }

/** One pipeline run, as the checker reads it. `read` is null when the run did not say which
 * institutions it read; then only institutions with a kept or rejected fee count as read. */
export interface RunOutput { kept: OutputFee[]; rejected: RejectedFee[]; read: Set<number> | null }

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

function checkExpectation(e: Expectation, n: number, institutionId: number, run: RunOutput): string[] {
  const want = asLine(e, institutionId);
  const alike = run.kept.filter((f) => f.institutionId === institutionId && sameFee(want, f) >= SAME_FEE);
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
    const seen = run.rejected.some((r) => r.institutionId === institutionId && sameFee(want, { ...r, priceKind: 'varies' }) >= SAME_FEE);
    if (!seen) return [`${at}: not kept, but not among the rejected fees either, so it was never looked at`];
  }
  return [];
}

/** One case against one run. A case whose text the run did not read fails: it was not tested. */
export function checkCase(c: Case, run: RunOutput): CaseResult {
  const inst = c.text.institutionId;
  const read = run.read ? run.read.has(inst)
    : run.kept.some((f) => f.institutionId === inst) || run.rejected.some((r) => r.institutionId === inst);
  if (!read) {
    const why = run.read ? 'the run did not read this text' : 'the run holds nothing for this text; give its report so an empty read can be told from no read';
    return { id: c.id, pass: false, reasons: [why] };
  }
  const reasons = c.expect.flatMap((e, n) => checkExpectation(e, n, inst, run));
  return { id: c.id, pass: reasons.length === 0, reasons };
}

export function checkCasebook(cases: Case[], run: RunOutput): { results: CaseResult[]; passed: number; failed: number } {
  const results = cases.map((c) => checkCase(c, run));
  const passed = results.filter((r) => r.pass).length;
  return { results, passed, failed: results.length - passed };
}

/** Knox's output: the fees file (a list of fee lines) and, when given, its report file, which
 * lists every text read and every fee the quote check rejected. A text not read says so. */
export function loadKnoxRun(feesPath: string, reportPath: string | null): RunOutput {
  const kept = JSON.parse(readFileSync(feesPath, 'utf8')) as OutputFee[];
  if (!Array.isArray(kept)) throw new Error(`${feesPath} is not a list of fees`);
  if (!reportPath) return { kept, rejected: [], read: null };
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { documents?: { institutionId: number; note?: string; dropped?: Omit<RejectedFee, 'institutionId'>[] }[] };
  if (!Array.isArray(report.documents)) throw new Error(`${reportPath} has no list of documents`);
  const docs = report.documents.filter((d) => !(d.note ?? '').startsWith('not read'));
  return {
    kept,
    rejected: docs.flatMap((d) => (d.dropped ?? []).map((x) => ({ ...x, institutionId: d.institutionId }))),
    read: new Set(docs.map((d) => d.institutionId)),
  };
}
