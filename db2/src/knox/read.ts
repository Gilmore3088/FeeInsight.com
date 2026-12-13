// Knox, the fee reader for every fee family (src/fees/families.ts).
// A model with one job (prompt.ts), its own tools (tools.ts), a turn budget, and every call
// through the one model wrapper. What is kept is decided by the plain-code quote check only.

import type { Message, ModelClient } from '../model/wrapper.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { applyCheck } from '../fees/publish.ts';
import { AUDIENCES, PRICE_KINDS, UNITS, priceKey, toFeeLine, type Audience, type FeeRecord, type Unit } from '../fees/record.ts';
import type { FeeLine, PriceKind } from '../deming/score.ts';
import { isFamily } from '../fees/families.ts';
import { settleUnit } from '../fees/units.ts';
import { SYSTEM_PROMPT, firstMessage, type Family } from './prompt.ts';
import { check, excerpt, search } from './tools.ts';
import { secondLookMessage, unquotedLines } from './second-look.ts';
import { NO_PRICES_NOTE, NO_READABLE_PAGE_NOTE, selectFeePages } from './fee-pages.ts';

export const MAX_TURNS = 5;       // model calls per document
// Every submit is the whole list. A document holds up to about 70 key lines across all families,
// about 100 output tokens a fee, so 6,000 (enough for three families) would cut a list short.
export const MAX_REPLY_TOKENS = 16000;

export interface ReadInput {
  client: ModelClient;
  model: string;
  runId: string;
  institutionId: number;
  sourceDocumentId: number;
  source: StandardSource;
  now: () => Date;
}

export interface Dropped { feeName: string; quote: string; price: string; problems: string[] }

export interface ReadResult {
  fees: FeeRecord[];       // passed the quote check (status `checked`)
  families: Family[];      // the family of each kept fee, same order
  dropped: Dropped[];      // handed in but failed the check on the last submit; never silent
  turns: number;
  costUsd: number;
  note: string;            // why reading stopped
  searches: string[];      // every search Knox made, in order
  secondLook: { lines: number; added: number } | null; // lines shown again, fees added; null when not asked
  // The fee-page selection: lines of the readable pages, lines shown; null when it was off.
  selection: { linesIn: number; linesKept: number; pricedLines: number; trimmed: boolean } | null;
  notReadNoPrices: boolean; // the document prints no price, so no model call was made
}

type Reply = { action: 'search'; query: string } | { action: 'submit' | 'add'; fees: unknown[] } | null;

/** The first JSON object in a reply, or null. */
export function parseReply(text: string): Reply {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj: any;
  try { obj = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (obj?.action === 'search' && typeof obj.query === 'string') return { action: 'search', query: obj.query };
  if ((obj?.action === 'submit' || obj?.action === 'add') && Array.isArray(obj.fees)) return { action: obj.action, fees: obj.fees };
  return null;
}

function num(v: unknown): number | null { return typeof v === 'number' && Number.isFinite(v) ? v : null; }
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const pick = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/** One fee as Knox handed it in, made into a record. Only the shape is fixed here, never a price. */
export function toRecord(raw: any, input: ReadInput): { record: FeeRecord; family: Family | null } {
  const priceKind = pick(PRICE_KINDS, raw?.priceKind, 'flat') as PriceKind;
  const rate = priceKind === 'rate';
  const record: FeeRecord = {
    institutionId: input.institutionId, sourceDocumentId: input.sourceDocumentId,
    page: Number.isInteger(raw?.page) && raw.page >= 1 ? raw.page : null,
    quote: typeof raw?.quote === 'string' ? raw.quote : '', feeName: str(raw?.feeName) ?? '',
    category: null, priceKind,
    amountUsd: rate ? null : num(raw?.amountUsd), amountMaxUsd: rate ? null : num(raw?.amountMaxUsd),
    ratePct: rate ? num(raw?.ratePct) : null,
    rateMinUsd: rate ? num(raw?.rateMinUsd) : null, rateMaxUsd: rate ? num(raw?.rateMaxUsd) : null,
    unit: pick(UNITS, raw?.unit, 'other') as Unit, conditions: str(raw?.conditions), product: str(raw?.product),
    audience: pick(AUDIENCES, raw?.audience, 'unknown') as Audience, documentDate: null,
    readAt: input.now().toISOString(), runId: input.runId, status: 'read', withdrawalReason: null,
    quoteCheckedAt: null, quoteCheckVersion: null,
  };
  if (priceKind === 'free' && record.amountUsd === 0) record.amountUsd = null;
  const family = isFamily(raw?.family) ? raw.family : null;
  record.unit = settleUnit({ ...record, family });
  return { record, family };
}

// "$0/$25", "$35 / $60" or "Free/$25": two prices in one cell, split by a slash.
const MONEY = String.raw`\$\s*(\d[\d,]*(?:\.\d+)?)`;
const SLASH_PAIR = new RegExp(String.raw`(?:${MONEY}|\b(free|none|n\/c)\b)\s*\/\s*${MONEY}`, 'gi');
const usdOf = (s: string | undefined) => (s === undefined ? 0 : Number(s.replace(/,/g, '')));

/** A cell printed as two prices split by a slash is two prices, not a range: when Knox hands in
 * such a cell as a range from the first price to the second, it becomes two rows, one per price
 * (the same quote), so both are checked and scored as the document prints them. */
export function splitSlashPrices(raw: any): unknown[] {
  if (raw?.priceKind !== 'range' || typeof raw.quote !== 'string') return [raw];
  const lo = num(raw.amountUsd), hi = num(raw.amountMaxUsd);
  if (lo == null || hi == null) return [raw];
  const pairs = [...raw.quote.matchAll(SLASH_PAIR)].map((m) => [usdOf(m[1]), usdOf(m[3])]);
  if (!pairs.some(([a, b]) => Math.abs(a - lo) < 1e-9 && Math.abs(b - hi) < 1e-9)) return [raw];
  const one = (n: number) => ({ ...raw, priceKind: n === 0 ? 'free' : 'flat', amountUsd: n === 0 ? null : n, amountMaxUsd: null });
  return [one(lo), one(hi)];
}

/** Checks every fee handed in. Returns what passed, what failed, and the words to send back. */
function checkAll(fees: unknown[], input: ReadInput) {
  const kept: { record: FeeRecord; family: Family }[] = [];
  const dropped: Dropped[] = [];
  const lines: string[] = [];
  fees.flatMap(splitSlashPrices).forEach((raw, i) => {
    const { record, family } = toRecord(raw, input);
    const { record: placed, result } = check(record, input.source);
    if (family == null) result.problems.push(`the family "${String((raw as any)?.family)}" is not on the list; use one of the family ids`);
    if (result.ok && family != null) kept.push({ record: applyCheck(placed, result, input.now()), family });
    else {
      dropped.push({ feeName: record.feeName, quote: record.quote, price: priceKey(record), problems: result.problems });
      lines.push(`fee ${i + 1} (${record.feeName || 'no name'}): ${result.problems.join('; ')}`);
    }
  });
  return { kept, dropped, lines };
}

/** One fee of one family at one price is kept once: a second row with the same quote (one line
 * split over products), or the same name and product, at the same price is the same fee printed
 * twice, not a new fee. The first row read is kept. */
export function dedupe<T extends { record: FeeRecord; family?: Family }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter(({ record: r, family }) => {
    const price = `${family ?? ''}|${priceKey(r)}`;
    const byQuote = `q|${price}|${r.quote.replace(/\s+/g, '').toLowerCase()}`;
    const byName = `n|${price}|${r.feeName.replace(/\s+/g, ' ').trim().toLowerCase()}|${(r.product ?? '').toLowerCase()}`;
    if (seen.has(byQuote) || seen.has(byName)) return false;
    seen.add(byQuote).add(byName);
    return true;
  });
}

const rejectedText = (c: ReturnType<typeof checkAll>, what: string) =>
  `The quote check kept ${c.kept.length}${what} and rejected ${c.lines.length}:\n${c.lines.join('\n')}\n`;

/** Read one document. Knox submits its whole list until every fee passes the quote check. Then,
 * with a turn left, plain code shows it once the priced lines near a family's words that no kept
 * quote covers (the second look, second-look.ts), and Knox adds the fees it left out; an added fee
 * passes the same check. Stops when the list (and any additions) pass, or at the turn budget. */
export async function readDocument(input: ReadInput): Promise<ReadResult> {
  const out: ReadResult = {
    fees: [], families: [], dropped: [], turns: 0, costUsd: 0, note: '', searches: [], secondLook: null,
    selection: null, notReadNoPrices: false,
  };
  // Only the first message is built from the selection. Every check below (the quote check,
  // searches, the second look) reads input.source, the whole text.
  // Knox is shown only a long document's fee pages (fee-pages.ts); the quote check reads the whole text.
  const sel = selectFeePages(input.source);
  out.selection = { linesIn: sel.linesIn, linesKept: sel.linesKept, pricedLines: sel.pricedLines, trimmed: sel.trimmed };
  if (sel.readablePages === 0) { out.note = NO_READABLE_PAGE_NOTE; return out; }
  if (sel.pricedLines === 0) { out.note = NO_PRICES_NOTE; out.notReadNoPrices = true; return out; }
  const shown = sel.source;
  const ex = excerpt(shown);
  if (!ex.text.trim()) { out.note = 'no line mentions a fee family; no model call made'; return out; }

  const messages: Message[] = [{ role: 'user', content: firstMessage(ex.text, ex.shownChars, totalChars(input.source), shown !== input.source) }];
  let last: ReturnType<typeof checkAll> | null = null;
  let added: ReturnType<typeof checkAll> | null = null;
  const rejected = new Map<string, Dropped>(); // every fee the check rejected, on any submit
  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const res = await input.client.call({
      agent: 'knox', runId: input.runId, model: input.model, system: SYSTEM_PROMPT, messages: [...messages], maxTokens: MAX_REPLY_TOKENS,
    });
    out.turns = turn;
    out.costUsd += res.costUsd;
    messages.push({ role: 'assistant', content: res.text });
    const reply = parseReply(res.text);
    let answer: string;
    if (!reply) answer = 'That was not one JSON object with "action" set to "search", "submit" or "add". Reply with one JSON object only.';
    else if (reply.action === 'search') {
      out.searches.push(reply.query);
      answer = `Search results for "${reply.query}":\n${search(input.source, reply.query)}`;
    } else if (reply.action === 'add' && !out.secondLook) {
      answer = 'An "add" reply is only for the second look, which has not been shown. Submit your whole list with "action":"submit".';
    } else if (out.secondLook) {
      added = checkAll(reply.fees, input);
      for (const d of added.dropped) rejected.set(quoteKey(d.quote, d.price), d);
      out.secondLook.added = added.kept.length;
      if (!added.lines.length) { out.note = `second look on turn ${turn}; every added fee passed`; break; }
      answer = `${rejectedText(added, ' of the added fees')}Fix each rejected fee or drop it, and send every added fee again with "action":"add".`;
    } else {
      last = checkAll(reply.fees, input);
      for (const d of last.dropped) rejected.set(quoteKey(d.quote, d.price), d);
      if (last.lines.length) {
        answer = `${rejectedText(last, '')}Fix each rejected fee (copy the quote exactly from the text, with its price inside) or drop it, and submit the whole list again.`;
      } else {
        const lines = turn < MAX_TURNS ? unquotedLines(input.source, last.kept.map((k) => k.record.quote)) : '';
        if (!lines) { out.note = `submitted on turn ${turn}; every fee passed`; break; }
        out.secondLook = { lines: countLines(lines), added: 0 };
        answer = secondLookMessage(lines);
        // The list that passed replaces the turns that led to it, so the second look does not pay
        // to re-send rejected lists: the document, the passed list, then the lines.
        messages.splice(1, messages.length - 2);
      }
    }
    if (turn === MAX_TURNS) { out.note = `turn budget of ${MAX_TURNS} used`; break; }
    if (turn === MAX_TURNS - 1) {
      answer += out.secondLook ? '\nYour next reply is your last turn: send the added fees now, with no more searches.'
        : '\nYour next reply is your last turn: submit your whole list now, with no more searches.';
    }
    messages.push({ role: 'user', content: answer });
  }
  if (last) {
    const kept = dedupe([...last.kept, ...(added?.kept ?? [])]);
    out.fees = kept.map((k) => k.record);
    out.families = kept.map((k) => k.family);
    out.dropped = [...last.dropped, ...(added?.dropped ?? [])];
    // A fee rejected on an earlier submit and then left off the list is dropped too, never silently.
    // It counts as fixed when a kept fee has its quote and price, or (a quote corrected to the
    // text) its name and price; a fee of the same name at another price does not fix it.
    const done = new Set([
      ...kept.flatMap((k) => [quoteKey(k.record.quote, priceKey(k.record)), nameKey(k.record.feeName, priceKey(k.record))]),
      ...out.dropped.map((d) => quoteKey(d.quote, d.price)),
    ]);
    for (const [key, d] of rejected) {
      if (done.has(key) || done.has(nameKey(d.feeName, d.price))) continue;
      out.dropped.push({ ...d, problems: [...d.problems, 'left off the list after the quote check rejected it'] });
    }
  } else if (!out.note) out.note = 'nothing was submitted';
  return out;
}

const totalChars = (s: StandardSource) => s.pages.reduce((n, p) => n + p.text.length, 0);
const quoteKey = (quote: string, price: string) => `q|${quote.replace(/\s+/g, '')}|${price}`;
const nameKey = (feeName: string, price: string) => `n|${feeName.replace(/\s+/g, ' ').trim().toLowerCase()}|${price}`;

/** The text lines shown in a second look, page labels and gap marks left out. */
const countLines = (shown: string) => shown.split('\n').filter((l) => l.trim() && !/^\[page \d+\]$/.test(l) && l !== '...').length;

/** The kept fees of every document of one institution with their family, once each. This is
 * what Darwin checks, and the same rows the scorer reads. A fee printed on two documents keeps the
 * copy on a publishing document (Hamilton's sources rule, known from the labels before Knox
 * reads), then the copy on the lowest document id: documents are read in parallel, so the order
 * they finish in must not choose, or the kept copy can land on a set-aside document and the fee
 * is published nowhere. */
export function institutionRecords(
  results: ReadResult[], publishing: ReadonlySet<number> = new Set(),
): { family?: Family; record: FeeRecord }[] {
  const docOf = (r: ReadResult) => r.fees[0]?.sourceDocumentId ?? Number.MAX_SAFE_INTEGER;
  const rank = (r: ReadResult) => (publishing.has(docOf(r)) ? 0 : 1);
  const ordered = [...results].sort((a, b) => rank(a) - rank(b) || docOf(a) - docOf(b));
  return dedupe(ordered.flatMap((r) => r.fees.map((record, i) => ({ record, family: r.families[i] }))))
    .map(({ record, family }) => ({ family, record }));
}

/** The kept fees of every document of one institution, as the scorer reads them, once each. */
export function institutionFeeLines(results: ReadResult[]): FeeLine[] {
  return institutionRecords(results).map(({ record }) => toFeeLine(record));
}
