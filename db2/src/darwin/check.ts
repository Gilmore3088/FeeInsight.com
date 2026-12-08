// Darwin, the independent fee checker. For each fee another agent kept, plain code runs the
// shared quote check first; a fee that passes is then re-read by a model with one job
// (prompt.ts), its own tools (tools.ts) and a turn budget, every call through the one wrapper.
// Every fee leaves with a verdict and one reason from a fixed list: nothing is dropped silently.

import type { Message, ModelClient } from '../model/wrapper.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { toFeeLine, type FeeRecord } from '../fees/record.ts';
import { repeatsOf, reprintsOf, twinsOf } from '../fees/twins.ts';
import { ACCOUNT_FEE_FAMILIES, isFamily, type Family } from '../fees/families.ts';
import type { FeeLine } from '../deming/score.ts';
import { KEPT_REASONS, MODEL_REASONS, REJECT_REASONS, SYSTEM_PROMPT, firstMessage, type FeeView, type ModelReason, type Reason } from './prompt.ts';
import { checkCorrection, context, plainCheck, search, type Correction } from './tools.ts';
import { thresholdPrice } from './rules.ts';
import { markPlainRules } from './plain-rules.ts';

export const MAX_TURNS = 3;        // model calls per group of fees
export const GROUP_SIZE = 20;      // fees checked together in one conversation
export const MAX_REPLY_TOKENS = 4000;

/** One fee to check: its type and its record, nothing about how it was read. */
export interface FeeToCheck { family: string; record: FeeRecord }

export interface Verdict {
  family: string;
  record: FeeRecord;               // the page is set to where the quote is
  verdict: 'kept' | 'rejected';
  reason: Reason;
  note: string;                    // what the text shows, or what the plain check found
  correction: Correction | null;   // a suggestion only; it never changes the record
}

export interface CheckInput {
  client: ModelClient;
  model: string;
  runId: string;
  source: StandardSource;
  fees: FeeToCheck[];
}

export interface CheckResult { verdicts: Verdict[]; turns: number; costUsd: number; notes: string[] }

type ModelVerdict = { id: number; verdict: 'kept' | 'rejected'; reason: ModelReason; note: string; correction: Correction | null };
type Reply = { action: 'search'; query: string } | { action: 'verdicts'; verdicts: unknown[] } | null;

/** The first JSON object in a reply, or null. */
export function parseReply(text: string): Reply {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj: any;
  try { obj = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (obj?.action === 'search' && typeof obj.query === 'string') return { action: 'search', query: obj.query };
  if (obj?.action === 'verdicts' && Array.isArray(obj.verdicts)) return { action: 'verdicts', verdicts: obj.verdicts };
  return null;
}

/** A verdict as the model gave it, or why it cannot be used. A kept fee takes a kept reason
 * and a rejected fee a rejection reason, each from the model's list. */
export function readVerdict(raw: any, source: StandardSource): ModelVerdict | string {
  if (!Number.isInteger(raw?.id)) return 'a verdict has no id';
  if (raw.verdict !== 'kept' && raw.verdict !== 'rejected') return `id ${raw.id}: the verdict must be "kept" or "rejected"`;
  const allowed: readonly string[] = raw.verdict === 'kept' ? KEPT_REASONS : REJECT_REASONS;
  if (!allowed.includes(raw.reason)) return `id ${raw.id}: a ${raw.verdict} fee takes one of ${allowed.join(', ')}`;
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 300) : '';
  const reason = MODEL_REASONS.find((r) => r === raw.reason)!;
  return { id: raw.id, verdict: raw.verdict, reason, note, correction: checkCorrection(raw, source) };
}

const NAMED_AUDIENCES = ['consumer', 'business', 'both'];
const named = (a: unknown) => typeof a === 'string' && NAMED_AUDIENCES.includes(a);

/** Why a verdict does not fit the record it is about, so the model is asked again; null when it
 * fits. A flag is for an empty field, and a rejection on audience needs the audience it should be. */
export function misfit(v: ModelVerdict, fee: FeeToCheck): string | null {
  const r = fee.record, at = `id ${v.id}`;
  if (v.reason === 'incomplete_product' && r.product != null) {
    return `${at}: incomplete_product is for a fee with no product, and this one names "${r.product}". Keep it as confirmed, or reject it as wrong_product.`;
  }
  if (v.reason === 'incomplete_audience' && named(r.audience)) {
    return `${at}: incomplete_audience is for a fee whose audience is unknown, and this one says ${r.audience}. Keep it as confirmed, or reject it as wrong_audience with the audience the text shows.`;
  }
  if (v.reason === 'wrong_audience' && named(r.audience) && !(named(v.correction?.audience) && v.correction!.audience !== r.audience)) {
    return `${at}: wrong_audience on a fee recorded as ${r.audience} needs "audience": the one the text shows (consumer, business or both, not ${r.audience}). If the text does not contradict ${r.audience}, keep it as confirmed.`;
  }
  return null;
}

/** wrong_fee_type that names another of the known types: the model is asked once whether the
 * line is a real fee that fits that type (disputed_type) or a fee outside every type. */
export function pairsKnownType(v: ModelVerdict, fee: FeeToCheck): boolean {
  const f = v.correction?.family;
  return v.reason === 'wrong_fee_type' && isFamily(f) && f !== fee.family;
}

const CARD = /\bcards?\b/i;
const CARD_ONLY = /\b(prepaid|gift)\b/i;
const DEPOSIT_ACCOUNT = /\b(checking|savings|share|shares|money market|account|club)\b/i;

/** The card that a fee on the deposit account itself (monthly maintenance, minimum balance,
 * dormant, early closure: `accountFee` in src/fees/families.ts) records as its product, or null.
 * A card is not a deposit account, so its monthly or inactivity fee is none of these. Only the
 * recorded product counts (never a product the model suggested). Any deposit-account word
 * (checking, savings, share, money market, account, club) vetoes the rule unless the product also
 * says prepaid or gift: "Travel Rewards Card Checking" and "Payroll Card Account" stay, "Prepaid
 * Card Account" and "Gift Card" do not. Card families (card replacement) are left alone. */
export function cardProduct(fee: FeeToCheck): string | null {
  const product = fee.record.product;
  if (!ACCOUNT_FEE_FAMILIES.includes(fee.family as Family) || !product || !CARD.test(product)) return null;
  return CARD_ONLY.test(product) || !DEPOSIT_ACCOUNT.test(product) ? product : null;
}

/** The rule that a field left empty is never a rejection, in plain code. A rejection stands only
 * when the record names something the text contradicts:
 *  - wrong_product on a fee with no product is kept, flagged incomplete_product;
 *  - wrong_audience on a fee whose audience is unknown is kept, flagged incomplete_audience; on a
 *    named audience it stands (misfit has made sure it names a different audience);
 *  - wrong_fee_type that still names another known type after being asked again is kept, flagged
 *    disputed_type, with that type as the suggestion. */
export function settle(v: ModelVerdict, fee: FeeToCheck): ModelVerdict {
  const card = cardProduct(fee);
  if (card) return { ...v, verdict: 'rejected', reason: 'wrong_fee_type', note: `a fee on a card ("${card}") is not a deposit account's ${fee.family.replace(/_/g, ' ')} fee` };
  if (v.verdict !== 'rejected') return v;
  const keep = (reason: ModelReason): ModelVerdict => ({ ...v, verdict: 'kept', reason });
  if (v.reason === 'wrong_product' && fee.record.product == null) return keep('incomplete_product');
  if (v.reason === 'wrong_audience' && fee.record.audience === 'unknown') return keep('incomplete_audience');
  if (pairsKnownType(v, fee)) return keep('disputed_type');
  return v;
}

/** What Darwin sees of a fee: the record's facts, never its run, status or check stamps. */
export function view(id: number, f: FeeToCheck): FeeView {
  const r = f.record;
  return {
    id, family: f.family, feeName: r.feeName, quote: r.quote, page: r.page, priceKind: r.priceKind,
    amountUsd: r.amountUsd, amountMaxUsd: r.amountMaxUsd, ratePct: r.ratePct,
    rateMinUsd: r.rateMinUsd ?? null, rateMaxUsd: r.rateMaxUsd ?? null, unit: r.unit,
    conditions: r.conditions, product: r.product, audience: r.audience,
  };
}

/** One conversation over a group of fees that passed the plain check. Returns a verdict per
 * id that was decided; ids left out are not checked. */
async function checkGroup(input: CheckInput, group: FeeToCheck[], out: CheckResult): Promise<Map<number, ModelVerdict>> {
  const decided = new Map<number, ModelVerdict>();
  const items = group.map((f, i) => ({ view: view(i + 1, f), context: context(input.source, f.record.quote, f.record.page) }));
  const messages: Message[] = [{ role: 'user', content: firstMessage(items) }];
  const typeAsked = new Set<number>();
  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    let text: string;
    try {
      const res = await input.client.call({
        agent: 'darwin', runId: input.runId, model: input.model, system: SYSTEM_PROMPT, messages: [...messages], maxTokens: MAX_REPLY_TOKENS,
      });
      out.turns++;
      out.costUsd += res.costUsd;
      text = res.text;
    } catch (err) {
      out.notes.push(`a model call failed and the rest of a group was not checked: ${(err as Error).name}: ${(err as Error).message}`);
      break;
    }
    messages.push({ role: 'assistant', content: text });
    const reply = parseReply(text);
    let answer: string;
    if (!reply) answer = 'That was not one JSON object with "action" set to "search" or "verdicts". Reply with one JSON object only.';
    else if (reply.action === 'search') answer = `Search results for "${reply.query}":\n${search(input.source, reply.query)}`;
    else {
      const problems: string[] = [];
      for (const raw of reply.verdicts) {
        const v = readVerdict(raw, input.source);
        if (typeof v === 'string') problems.push(v);
        else if (v.id < 1 || v.id > group.length) problems.push(`id ${v.id} is not a fee you were given; it is ignored`);
        else {
          const fee = group[v.id - 1];
          const why = misfit(v, fee);
          if (why) problems.push(why);
          else if (pairsKnownType(v, fee) && !typeAsked.has(v.id) && turn < MAX_TURNS) {
            typeAsked.add(v.id);
            problems.push(`id ${v.id}: you rejected it as wrong_fee_type but named ${v.correction!.family}. If the line is a real fee at this price that fits ${v.correction!.family}, keep it as disputed_type with that "family"; if it is outside every type, reject it as wrong_fee_type with no "family".`);
          } else decided.set(v.id, v);
        }
      }
      const missing = group.map((_, i) => i + 1).filter((id) => !decided.has(id));
      if (!missing.length) break;
      answer = `${problems.length ? `${problems.join('\n')}\n` : ''}No usable verdict yet for ids ${missing.join(', ')}. Give a verdict for each of them.`;
    }
    if (turn === MAX_TURNS) break;
    if (turn === MAX_TURNS - 1) answer += '\nYour next reply is your last turn: give your verdicts now, with no more searches.';
    messages.push({ role: 'user', content: answer });
  }
  return decided;
}

/** Check every fee of one document. The verdicts come back in the order the fees came in. */
export async function checkDocument(input: CheckInput): Promise<CheckResult> {
  const out: CheckResult = { verdicts: [], turns: 0, costUsd: 0, notes: [] };
  const verdicts: (Verdict | null)[] = [];
  const toRead: { index: number; fee: FeeToCheck }[] = [];
  input.fees.forEach((f, index) => {
    const plain = plainCheck(f.record, input.source);
    const record = { ...f.record, page: plain.page ?? f.record.page };
    const threshold = plain.reason ? null : thresholdPrice(record);
    if (plain.reason) verdicts.push({ family: f.family, record, verdict: 'rejected', reason: plain.reason, note: plain.problems.join('; '), correction: null });
    else if (threshold) verdicts.push({ family: f.family, record, verdict: 'rejected', reason: 'wrong_price', note: threshold, correction: null });
    else { verdicts.push(null); toRead.push({ index, fee: { family: f.family, record } }); }
  });
  for (let g = 0; g < toRead.length; g += GROUP_SIZE) {
    const group = toRead.slice(g, g + GROUP_SIZE);
    const decided = await checkGroup(input, group.map((x) => x.fee), out);
    group.forEach(({ index, fee }, i) => {
      const v = decided.get(i + 1);
      const s = v && settle(v, fee);
      verdicts[index] = s
        ? { ...fee, verdict: s.verdict, reason: s.reason, note: s.note, correction: s.correction }
        : { ...fee, verdict: 'rejected', reason: 'not_checked', note: `no verdict within the budget of ${MAX_TURNS} model calls`, correction: null };
    });
  }
  out.verdicts = verdicts as Verdict[];
  return out;
}

/** Fees that cannot be read by the model (no stored text, or the run budget is spent) still each
 * get a verdict, so none is dropped silently. */
export function unchecked(fees: FeeToCheck[], reason: 'no_stored_text' | 'not_checked', note: string): Verdict[] {
  return fees.map((f) => ({ ...f, verdict: 'rejected', reason, note, correction: null }));
}

/** A stored text as a run reads it: the same file Knox read. */
export interface StoredText { institutionId: number; text: string; pageStarts: number[] | null }

export interface StoredInput {
  client: ModelClient; model: string; runId: string;
  docId: number; fees: FeeToCheck[]; text: StoredText | undefined; budgetSpent: boolean;
}

/** One document of a run. Whatever happens, every fee comes back with a verdict: no stored
 * text, a spent run budget, or a throw each become a rejection with a note, never a lost fee. */
export async function checkStored(input: StoredInput): Promise<{ verdicts: Verdict[]; document: Record<string, unknown> }> {
  const { docId, fees, text } = input;
  const base = { textId: docId, institutionId: text?.institutionId ?? fees[0]?.record?.institutionId, fees: fees.length };
  if (!text) return { verdicts: unchecked(fees, 'no_stored_text', `no stored text for document ${docId}`), document: { ...base, note: 'no stored text' } };
  if (input.budgetSpent) return { verdicts: unchecked(fees, 'not_checked', 'the run budget is spent'), document: { ...base, note: 'run budget spent' } };
  try {
    const r = await checkDocument({ client: input.client, model: input.model, runId: input.runId, source: storedTextSource(docId, text.text, text.pageStarts), fees });
    const kept = r.verdicts.filter((v) => v.verdict === 'kept').length;
    return { verdicts: r.verdicts, document: { ...base, kept, turns: r.turns, costUsd: r.costUsd, notes: r.notes } };
  } catch (err) {
    const note = `not checked: ${(err as Error).name}: ${(err as Error).message}`;
    return { verdicts: unchecked(fees, 'not_checked', note), document: { ...base, note } };
  }
}

/** One institution's kept fees, after every document is checked, in plain code. A kept monthly
 * maintenance fee that records the same account at the same price as another kept one, with no
 * clash of named audiences (twinsOf in src/fees/twins.ts), is rejected as `twin`. So is a kept fee
 * printed again in another document with the same type, price, name and product and no clashing
 * audience (reprintsOf), and a kept business row that repeats a consumer row of the same document
 * (same type, price, unit, product and name words, audience words aside: repeatsOf). Each note names the one kept (for twins the first in document order, for
 * reprints the row that prints the fee's own name), so the result does not depend on which
 * document finished first. Fees in still equal fees out. */
export function markTwins(all: Verdict[]): Verdict[] {
  const verdicts = markPlainRules(all);
  const keptOnly = (v: Verdict) => (v.verdict === 'kept' ? v : null);
  const twins = twinsOf(verdicts, keptOnly);
  const first = verdicts.map((v, i) => (twins[i] == null ? v : twin(v, verdicts[twins[i]!], 'one account, one monthly fee at this price')));
  const reprints = reprintsOf(first, keptOnly);
  const second = first.map((v, i) => (reprints[i] == null ? v : twin(v, first[reprints[i]!], `the same fee printed again in another document (${v.record.sourceDocumentId})`)));
  const repeats = repeatsOf(second, keptOnly);
  return second.map((v, i) => (repeats[i] == null ? v : twin(v, second[repeats[i]!], 'the same fee printed in this document for consumers and again for business: one fee for both')));
}

function twin(v: Verdict, of: Verdict, why: string): Verdict {
  const kept = of.record;
  return { ...v, verdict: 'rejected', reason: 'twin', note: `the same fee as "${kept.feeName}" (${kept.quote.slice(0, 80)}): ${why}` };
}

/** Each document's kept count, from the verdicts as they finally stand (after markTwins). */
export function keptByDocument(verdicts: Verdict[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const v of verdicts) if (v.verdict === 'kept') out.set(v.record.sourceDocumentId, (out.get(v.record.sourceDocumentId) ?? 0) + 1);
  return out;
}

/** The fees Darwin kept, as the scorer reads them. */
export function keptFeeLines(verdicts: Verdict[]): FeeLine[] {
  return verdicts.filter((v) => v.verdict === 'kept').map((v) => toFeeLine(v.record));
}

/** How many fees left with each reason. Deming counts these; Darwin does not grade itself. */
export function reasonCounts(verdicts: Verdict[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of verdicts) counts[v.reason] = (counts[v.reason] ?? 0) + 1;
  return counts;
}

/** A fee as the report lists it. */
function listed(v: Verdict) {
  const r = v.record;
  return {
    institutionId: r.institutionId, sourceDocumentId: r.sourceDocumentId, page: r.page, family: v.family, feeName: r.feeName,
    quote: r.quote, product: r.product, audience: r.audience, reason: v.reason, note: v.note, correction: v.correction,
  };
}

/** What a run's report holds about its verdicts: the count for each reason, every rejected fee,
 * and, beside them, every kept fee with a flag (an empty product or audience, or a disputed type). */
export function reportLists(verdicts: Verdict[]) {
  return {
    byReason: reasonCounts(verdicts),
    rejections: verdicts.filter((v) => v.verdict === 'rejected').map(listed),
    flagged: verdicts.filter((v) => v.verdict === 'kept' && v.reason !== 'confirmed').map(listed),
  };
}
