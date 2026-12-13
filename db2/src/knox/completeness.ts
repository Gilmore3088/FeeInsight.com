// Source-only work list. A model decides what a line means; these helpers never invent a fee.
import { createHash } from 'node:crypto';
import { isReadable, type StandardSource } from '../rosetta/convert.ts';
import { normalizeText } from '../rosetta/normalize.ts';
import { pickLines } from './tools.ts';
import type { FeeRecord } from '../fees/record.ts';
import { coveredMask, hasUnquotedPrice } from './second-look.ts';
import { scanFigures, FREE_PHRASE } from '../fees/quote-check.ts';
export const COMPLETENESS_VERSION = 'knox-completeness-3';
export const BATCH_CHARS = 6_000;
export interface SourceLine { id: string; page: number | null; text: string; context: string; unquoted: boolean }
export interface LineReview { lineId: string; decision: 'added' | 'covered' | 'not_a_fee' | 'unresolved'; quote: string; reason: string; feeIds: string[] }
export interface CompletionReceipt { lineIds: string[]; text: string; lines: SourceLine[]; reviews: LineReview[]; decidedLineIds: string[] }
export interface Completion {
  version: string; sourceHash: string; shown: CompletionReceipt[]; decidedLineIds: string[];
  remainingLineIds: string[]; added: number; lessons_applied: string[];
  lessons_prose_only: string[];
  stopReason?: string;
  stopKind?: 'provider_limit' | 'budget' | 'error';
}
export const sourceHash = (s: StandardSource) => createHash('sha256').update(JSON.stringify(s)).digest('hex');
/** Bind the fee's full quote and its own price to this exact page/line occurrence. Cache each
 * quote/page mask once; matching a bare "$25" elsewhere is never evidence for this row. */
export function lineWitness(source: StandardSource): (line: SourceLine, record: FeeRecord) => boolean {
  const spans = new Map<string, { pageIndex: number; from: number; to: number }>(), masks = new Map<string, Uint8Array>();
  source.pages.forEach((page, pageIndex) => { let from = 0; page.text.split('\n').forEach((text, i) => {
    spans.set(`p${pageIndex + 1}:l${i + 1}`, { pageIndex, from, to: from + text.length }); from += text.length + 1;
  }); });
  return (line, record) => {
    const span = spans.get(line.id); if (!span) return false;
    const page = source.pages[span.pageIndex]; if (record.page != null && record.page !== page.page) return false;
    const key = `${span.pageIndex}|${record.quote}`; let mask = masks.get(key);
    if (!mask) { mask = coveredMask(page.text, [record.quote]); masks.set(key, mask); }
    const covered = (start: number, end: number) => end > start && mask!.subarray(span.from + start, span.from + end).every((c) => c === 1);
    // Token positions stay in the original source, including indentation. The shared scanner
    // interprets each whole token; a quote ending at "$2" cannot cover a printed "$25".
    const tokens = /(?:\$\s*)?(?<![\p{L}\p{N}.,])\.?\d{1,6}(?:,\d{3}){0,3}(?:\.\d{1,4})?(?:\s*(?:%|percent\b|¢|cents?\b))?(?![\p{L}\p{N}]|[.,]\d)/giu;
    for (const token of line.text.matchAll(tokens)) for (const f of scanFigures(token[0]).figures) {
      const own = f.kind === 'percent' ? [record.ratePct] : record.priceKind === 'free' ? [0] : [record.amountUsd, record.amountMaxUsd, record.rateMinUsd, record.rateMaxUsd];
      if (own.some((v) => v != null && Math.abs(v - f.value) < 1e-9) && covered(token.index!, token.index! + token[0].length)) return true;
    }
    const word = record.priceKind === 'free' ? FREE_PHRASE.exec(line.text) : record.priceKind === 'varies' ? /\b(?:varies|at cost)\b/i.exec(line.text) : null;
    return !!word && covered(word.index, word.index + word[0].length);
  };
}
const PRICE = /\$\s*\.?\d|\d\s*%|\b(?:free|none|waived|varies|at cost|no (?:fee|charge|cost)|n\/c)\b/i;
export function sourceLines(source: StandardSource, quotes: string[] = []): SourceLine[] {
  return source.pages.flatMap((p, pageIndex) => {
    if (!isReadable(p)) return [];
    const lines = p.text.split('\n');
    const mask = coveredMask(p.text, quotes), starts: number[] = [];
    lines.reduce((at, l) => (starts.push(at), at + l.length + 1), 0);
    return pickLines(lines).filter((i) => PRICE.test(lines[i])).map((i) => ({
      id: `p${pageIndex + 1}:l${i + 1}`, page: p.page, text: lines[i],
      context: lines.slice(Math.max(0, i - 2), i + 2).join('\n'),
      unquoted: hasUnquotedPrice(lines[i], starts[i], mask),
    }));
  });
}
export function nextBatch(lines: SourceLine[], decided: Set<string>, seen = new Set<string>()): SourceLine[] {
  const batch: SourceLine[] = []; let size = 0;
  for (const line of [...lines].sort((a, b) => Number(seen.has(a.id)) - Number(seen.has(b.id)) || Number(b.unquoted) - Number(a.unquoted))) {
    if (decided.has(line.id)) continue;
    const chars = JSON.stringify(line).length;
    if (chars > BATCH_CHARS) continue; // remains explicitly pending; never cut a source line
    if (size + chars > BATCH_CHARS) break;
    batch.push(line); size += chars;
  }
  return batch;
}
export function completionMessage(batch: SourceLine[], fees: { family: string; record: FeeRecord }[]): string {
  const known = fees.map(({ family, record: r }, i) => ({ id: `kept:${i}`, family, feeName: r.feeName, quote: r.quote,
    priceKind: r.priceKind, amountUsd: r.amountUsd, amountMaxUsd: r.amountMaxUsd, ratePct: r.ratePct,
    rateMinUsd: r.rateMinUsd, rateMaxUsd: r.rateMaxUsd, unit: r.unit, product: r.product, audience: r.audience, conditions: r.conditions }));
  return `Second look: check each source line below, including every named fee, price, product and unit in a row. A quoted row may still have an unread fee. Existing fees are immutable. Add only missing fees under the original rules and cite their own text; never fill a gap by guessing.\n<known>\n${JSON.stringify(known)}\n</known>\n<lines>\n${JSON.stringify(batch)}\n</lines>\n`
    + 'Reply {"action":"add","fees":[...],"reviews":[{"lineId":"p1:l2","decision":"added|covered|not_a_fee|unresolved","quote":"the exact line text","reason":"what its source says","feeIds":["add:0"]}]}. '
    + 'Review each line separately. added cites add:N (zero-based fees in this reply); covered cites kept:N from the known list. not_a_fee explains from the source why this line is outside the fee rules; do not invent a negative decision to finish. unresolved leaves it pending, and you may search the source. Quote each reviewed line exactly; do not count a searched or merely displayed line as decided.';
}
export function reviewsOf(raw: unknown, batch: SourceLine[]): LineReview[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(batch.map((l) => [l.id, l])); const seen = new Set<string>();
  return raw.filter((r): r is LineReview => {
    const line = byId.get(r?.lineId);
    if (!line || seen.has(r.lineId) || !['added', 'covered', 'not_a_fee', 'unresolved'].includes(r.decision)
      || typeof r.quote !== 'string' || normalizeText(r.quote) !== normalizeText(line.text)
      || typeof r.reason !== 'string' || !r.reason.trim() || !Array.isArray(r.feeIds) || r.feeIds.some((id: unknown) => typeof id !== 'string')) return false;
    seen.add(r.lineId); return true;
  });
}
