// Darwin, the independent fee checker. For each fee another agent kept, plain code runs the
// shared quote check first; a fee that passes is then re-read by a model with one job
// (prompt.ts), its own tools (tools.ts) and a turn budget, every call through the one wrapper.
// Every fee leaves with a verdict and one reason from a fixed list: nothing is dropped silently.

import type { Message, ModelClient } from '../model/wrapper.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { toFeeLine, type FeeRecord } from '../fees/record.ts';
import type { FeeLine } from '../deming/score.ts';
import { FAMILY_MEANING, KEPT_REASONS, MODEL_REASONS, REJECT_REASONS, SYSTEM_PROMPT, firstMessage, type FeeView, type ModelReason, type Reason } from './prompt.ts';
import { checkCorrection, context, plainCheck, search, type Correction } from './tools.ts';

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

/** The rule that a field left empty is never a rejection, in plain code. A rejection stands only
 * when the record names something the text contradicts:
 *  - wrong_product on a fee with no product is kept, flagged incomplete_product;
 *  - wrong_audience stands only when the record names an audience and the text supports a
 *    different named one; otherwise the fee is kept, flagged incomplete_audience;
 *  - wrong_fee_type stands only when no other known type is offered; a real fee that fits another
 *    known type better is kept, flagged disputed_type, with that type as the suggestion. */
export function settle(v: ModelVerdict, fee: FeeToCheck): ModelVerdict {
  if (v.verdict !== 'rejected') return v;
  const r = fee.record, c = v.correction;
  const keep = (reason: ModelReason): ModelVerdict => ({ ...v, verdict: 'kept', reason });
  if (v.reason === 'wrong_product' && r.product == null) return keep('incomplete_product');
  if (v.reason === 'wrong_audience') {
    const contradicted = NAMED_AUDIENCES.includes(r.audience) && c?.audience != null &&
      NAMED_AUDIENCES.includes(c.audience) && c.audience !== r.audience;
    return contradicted ? v : keep('incomplete_audience');
  }
  if (v.reason === 'wrong_fee_type' && c?.family && c.family in FAMILY_MEANING && c.family !== fee.family) return keep('disputed_type');
  return v;
}

/** What Darwin sees of a fee: the record's facts, never its run, status or check stamps. */
export function view(id: number, f: FeeToCheck): FeeView {
  const r = f.record;
  return {
    id, family: f.family, feeName: r.feeName, quote: r.quote, page: r.page, priceKind: r.priceKind,
    amountUsd: r.amountUsd, amountMaxUsd: r.amountMaxUsd, ratePct: r.ratePct, unit: r.unit,
    conditions: r.conditions, product: r.product, audience: r.audience,
  };
}

/** One conversation over a group of fees that passed the plain check. Returns a verdict per
 * id that was decided; ids left out are not checked. */
async function checkGroup(input: CheckInput, group: FeeToCheck[], out: CheckResult): Promise<Map<number, ModelVerdict>> {
  const decided = new Map<number, ModelVerdict>();
  const items = group.map((f, i) => ({ view: view(i + 1, f), context: context(input.source, f.record.quote, f.record.page) }));
  const messages: Message[] = [{ role: 'user', content: firstMessage(items) }];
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
        else decided.set(v.id, v);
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
    if (plain.reason) verdicts.push({ family: f.family, record, verdict: 'rejected', reason: plain.reason, note: plain.problems.join('; '), correction: null });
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
