// Source-only work list. A model decides what a line means; these helpers never invent a fee.
import { createHash } from 'node:crypto';
import { isReadable, type StandardSource } from '../rosetta/convert.ts';
import { normalizeText } from '../rosetta/normalize.ts';
import { pickLines } from './tools.ts';
import type { FeeRecord } from '../fees/record.ts';
import { coveredMask, hasUnquotedPrice } from './second-look.ts';
export const COMPLETENESS_VERSION = 'knox-completeness-2';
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
