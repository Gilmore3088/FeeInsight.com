// Hamilton's publish rule: plain code, no model, no database, no network. It takes one Atlas run
// (whether the run may publish at all), Darwin's verdicts and what is known of each document, and
// sorts every kept fee into published (a dollar row or a rate row) or held, with its reasons.
// Rules are written out in docs/hamilton.md. Change them there and here together.

import { canGoLive } from '../fees/publish.ts';
import { isFamily, type Family } from '../fees/families.ts';
import { priceKey, type Audience, type FeeRecord, type Unit } from '../fees/record.ts';
import type { Verdict } from '../darwin/check.ts';

/** The holds that wait for a person. Darwin's `disputed_type` flag holds a fee until James
 * decides. `incomplete_audience` is not held (James, 2026-12-07): a fee schedule that does not
 * say consumer or business applies to every customer, so the fee publishes with its audience
 * unknown; `ocr_unconfirmed` holds a fee quoted from a page read from a scan
 * until a person confirms it against the page image (ocr-confirmations.json). Lifting a hold is a
 * one-line change here (and in docs/hamilton.md). `not_a_fee_name` (Darwin's plain rule,
 * src/darwin/plain-rules.ts) holds a fee whose name is a price or a sentence's tail until a person
 * names it. `incomplete_product` is not on it: such a fee is published with its product unknown. */
export const HELD_FLAGS: readonly string[] = ['disputed_type', 'ocr_unconfirmed', 'not_a_fee_name'];

/** How a person's confirmation names one fee from a scanned page: document, page, quote and the
 * price confirmed. The price is part of it, so confirming one price of a quote that prints several
 * releases only that row. */
export type OcrConfirmable = Pick<FeeRecord, 'sourceDocumentId' | 'page' | 'quote' | 'priceKind' | 'amountUsd'
  | 'amountMaxUsd' | 'ratePct' | 'rateMinUsd' | 'rateMaxUsd'>;
export const ocrKey = (r: OcrConfirmable) =>
  `${r.sourceDocumentId}|${r.page}|${r.quote.replace(/\s+/g, ' ').trim()}|${priceKey(r as FeeRecord)}`;

/** PLAN.md, "The bar": every published fee from a document fetched in the last 90 days. */
export const FRESH_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What Hamilton needs of an Atlas run to decide whether it may publish at all. */
export interface RunGate {
  runId: string;
  status: string;
  gatesPassed: boolean;
  barPassed?: boolean;
  startedAt?: string;
}

/** Why a run may not publish, or null when it may. Only a complete run whose gates all passed
 * publishes; Atlas has already written the gate result into the run record. */
export function runBlock(run: RunGate): string | null {
  if (run.status !== 'complete') {
    return `run ${run.runId} is ${run.status}, not complete, so nothing is published`;
  }
  if (!run.gatesPassed) {
    return `run ${run.runId} did not pass its gates (see the run record), so nothing is published`;
  }
  return null;
}

/** Where a document came from, as Atlas records it. Fees from casebook excerpts are tests and
 * are never published. A person-supplied file gets no special trust: the same rule as any
 * fetched document, with the date the person got it as its fetch date. */
export type Origin = 'stored_text' | 'stored_file' | 'person_supplied' | 'casebook';
export interface DocumentInfo {
  institutionId: number; fetchedAt: string | null; origin: Origin;
  ocrPages?: number[];           // pages whose text was read from the image (Rosetta's OCR)
  role?: string | null;          // Magellan's label for a fetched file (primary, supporting, ...)
  format?: string | null;        // a stored file's format (text_pdf, html, ...)
}

/** One published dollar fee (flat, range, free or varies). */
export interface PublishedFee {
  institutionId: number;
  family: Family;                // always on the shared list (src/fees/families.ts)
  feeName: string;
  priceKind: 'flat' | 'range' | 'free' | 'varies';
  amountUsd: number | null;      // free is 0; varies is null
  amountMaxUsd: number | null;   // the high end of a range
  unit: Unit;
  product: string | null;        // null: the document names no product (flag incomplete_product)
  conditions: string | null;     // tiers, waivers and limits, as written
  audience: Audience;
  quote: string;
  sourceDocumentId: number;
  page: number | null;
  fetchedAt: string;
  runId: string;
  flag: string | null;           // Darwin's flag when the fee was kept with one
}

/** One published rate fee: a percent, never pooled with dollar fees. */
export interface PublishedRate extends Omit<PublishedFee, 'priceKind' | 'amountUsd' | 'amountMaxUsd'> {
  priceKind: 'rate';
  ratePct: number;
}

/** A fee Darwin kept that is not published, with every reason it is held. */
export interface HeldFee {
  institutionId: number;
  family: string;
  feeName: string;
  quote: string;
  sourceDocumentId: number;
  page: number | null;
  fetchedAt: string | null;
  reasons: string[];
  note: string;
}

export type Decision =
  | { kind: 'fee'; row: PublishedFee }
  | { kind: 'rate'; row: PublishedRate }
  | { kind: 'held'; row: HeldFee }
  | { kind: 'rejected'; reason: string }
  | { kind: 'case' };

/** Why a fetch date does not allow publishing, or null when it is within FRESH_DAYS of now. */
export function freshnessProblem(fetchedAt: string | null, now: Date): string | null {
  if (fetchedAt == null) return 'fetch_date_unknown';
  const t = Date.parse(fetchedAt);
  if (Number.isNaN(t) || t > now.getTime()) return 'fetch_date_unknown';
  return now.getTime() - t > FRESH_DAYS * DAY_MS ? 'fetched_over_90_days' : null;
}

const HOLD_NOTES: Record<string, string> = {
  fetch_date_unknown: 'the date the document was fetched is not known (or is not a past date)',
  fetched_over_90_days: `the document was fetched more than ${FRESH_DAYS} days ago`,
  quote_check_not_current: 'the fee has not passed today\'s version of the quote check',
  not_on_record: 'the document is not in the run\'s list of documents',
  family_not_on_list: 'the fee\'s family is not on the shared list (src/fees/families.ts)',
  ocr_unconfirmed: 'the quote comes from a page read from a scan (OCR); held until a person checks the price against the page image and adds it to ocr-confirmations.json',
};

/** The one fee rule. A fee is published only when Darwin kept it, its flag is not held, it passed
 * today's quote check (canGoLive in src/fees/publish.ts), and its document was fetched within
 * FRESH_DAYS. Rate fees and dollar fees come out as different kinds. */
export function decide(
  v: Verdict, doc: DocumentInfo | undefined, now: Date, ocrConfirmed: ReadonlySet<string> = new Set(),
): Decision {
  if (doc?.origin === 'casebook') return { kind: 'case' };
  if (v.verdict !== 'kept') return { kind: 'rejected', reason: v.reason };
  const r = v.record;
  const fetchedAt = doc?.fetchedAt ?? null;
  const reasons: string[] = [];
  const notes: string[] = [];
  if (HELD_FLAGS.includes(v.reason)) {
    reasons.push(v.reason);
    notes.push(`Darwin flagged it ${v.reason}${v.note ? ` (${v.note})` : ''}; held until James decides`);
  }
  const scanned = r.page != null && (doc?.ocrPages ?? []).includes(r.page);
  if (scanned && HELD_FLAGS.includes('ocr_unconfirmed') && !ocrConfirmed.has(ocrKey(r))) reasons.push('ocr_unconfirmed');
  if (!isFamily(v.family)) reasons.push('family_not_on_list');
  if (!canGoLive(r)) reasons.push('quote_check_not_current');
  if (!doc) reasons.push('not_on_record');
  else {
    const fresh = freshnessProblem(fetchedAt, now);
    if (fresh) reasons.push(fresh);
  }
  for (const reason of reasons) if (HOLD_NOTES[reason]) notes.push(HOLD_NOTES[reason]);
  if (reasons.length) {
    return {
      kind: 'held',
      row: {
        institutionId: r.institutionId, family: v.family, feeName: r.feeName, quote: r.quote,
        sourceDocumentId: r.sourceDocumentId, page: r.page, fetchedAt, reasons, note: notes.join('; '),
      },
    };
  }
  const base = {
    institutionId: r.institutionId, family: v.family as Family, feeName: r.feeName, unit: r.unit,
    product: r.product, conditions: r.conditions, audience: r.audience, quote: r.quote,
    sourceDocumentId: r.sourceDocumentId, page: r.page, fetchedAt: fetchedAt!, runId: r.runId,
    flag: v.reason === 'confirmed' ? null : v.reason,
  };
  if (r.priceKind === 'rate') return { kind: 'rate', row: { ...base, priceKind: 'rate', ratePct: r.ratePct! } };
  const amountUsd = r.priceKind === 'free' ? 0 : r.amountUsd;
  return { kind: 'fee', row: { ...base, priceKind: r.priceKind, amountUsd, amountMaxUsd: r.amountMaxUsd } };
}

export interface Sorted {
  fees: PublishedFee[];
  rates: PublishedRate[];
  held: HeldFee[];
  rejectedByReason: Record<string, number>;
  caseTextFees: number;
}

/** Every verdict of a run, sorted. Every fee in is counted once out: nothing is dropped silently. */
export function sortVerdicts(
  verdicts: Verdict[], documents: Record<string, DocumentInfo>, now: Date,
  ocrConfirmed: ReadonlySet<string> = new Set(),
): Sorted {
  const out: Sorted = { fees: [], rates: [], held: [], rejectedByReason: {}, caseTextFees: 0 };
  for (const v of verdicts) {
    const d = decide(v, documents[String(v.record.sourceDocumentId)], now, ocrConfirmed);
    if (d.kind === 'fee') out.fees.push(d.row);
    else if (d.kind === 'rate') out.rates.push(d.row);
    else if (d.kind === 'held') out.held.push(d.row);
    else if (d.kind === 'case') out.caseTextFees++;
    else out.rejectedByReason[d.reason] = (out.rejectedByReason[d.reason] ?? 0) + 1;
  }
  return out;
}
