import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelClient, InMemoryLedger, type LedgerEntry, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import type { FeeRecord } from '../fees/record.ts';
import { checkDocument, checkStored, settle, GROUP_SIZE, keptFeeLines, MAX_TURNS, parseReply, readVerdict, reasonCounts, unchecked, view, type FeeToCheck } from './check.ts';
import type { ReadResult } from '../knox/read.ts';
import { institutionFeeLines, institutionRecords } from '../knox/read.ts';
import { toFeeLine } from '../fees/record.ts';
import { checkCorrection, context, locate, plainCheck, reasonOf, search } from './tools.ts';
import { REASONS, SYSTEM_PROMPT } from './prompt.ts';

const PAGE1 = 'Schedule of Fees\nWire transfer $25.00\nStop payment $30.00';
const PAGE2 = 'Personal Accounts\nRegular Checking\nmonthly service fee $8.00\nNSF Fee $32.00 per item\nOverdraft Fee $32.00 per item\nBusiness Accounts\nBusiness Checking\nmonthly service fee $15.00\nDaily overdraft limit 4 items';
const source = storedTextSource(7, `${PAGE1}\n${PAGE2}`, [0, PAGE1.length + 1]);
const T0 = new Date('2026-11-30T00:00:00Z');

function rec(over: Partial<FeeRecord> = {}): FeeRecord {
  return {
    institutionId: 100, sourceDocumentId: 7, page: 2, quote: 'NSF Fee $32.00 per item', feeName: 'NSF Fee', category: null,
    priceKind: 'flat', amountUsd: 32, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null, product: null,
    audience: 'consumer', documentDate: null, readAt: T0.toISOString(), runId: 'knox-secret-run', status: 'checked',
    withdrawalReason: null, quoteCheckedAt: T0.toISOString(), quoteCheckVersion: 'quote-check-2', ...over,
  };
}
const nsf: FeeToCheck = { family: 'nsf', record: rec() };
const od: FeeToCheck = { family: 'overdraft', record: rec({ quote: 'Overdraft Fee $32.00 per item', feeName: 'Overdraft Fee' }) };
const bizMonthly: FeeToCheck = { family: 'monthly_maintenance', record: rec({ quote: 'monthly service fee $15.00', feeName: 'monthly service fee', amountUsd: 15, unit: 'per_month', product: 'Regular Checking' }) };

function client(replies: string[]) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (r) => {
    requests.push(r);
    return { text: replies[Math.min(requests.length - 1, replies.length - 1)], usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  const ledger = new InMemoryLedger();
  const c = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger, now: () => T0 });
  return { c, requests, ledger };
}
const input = (c: ReturnType<typeof client>['c'], fees: FeeToCheck[]) => ({ client: c, model: 'm', runId: 'darwin-r', source, fees });
const verdicts = (vs: object[]) => JSON.stringify({ action: 'verdicts', verdicts: vs });
const kept = (id: number) => ({ id, verdict: 'kept', reason: 'confirmed', note: 'the line names it' });

test('should_reject_with_a_plain_reason_and_no_model_call_when_the_quote_check_fails', async () => {
  const fees: FeeToCheck[] = [
    { family: 'nsf', record: rec({ quote: 'NSF Fee $35.00 per item', amountUsd: 35 }) },
    { family: 'nsf', record: rec({ amountUsd: 30 }) },
    { family: 'nsf', record: rec({ feeName: 'Wire transfer' }) },
    { family: 'nsf', record: rec({ priceKind: 'flat', amountUsd: null }) },
  ];
  const { c, requests } = client([verdicts([])]);
  const r = await checkDocument(input(c, fees));
  assert.equal(requests.length, 0);
  assert.deepEqual(r.verdicts.map((v) => [v.verdict, v.reason]), [
    ['rejected', 'quote_not_in_text'], ['rejected', 'amount_not_in_quote'], ['rejected', 'name_not_in_quote'], ['rejected', 'bad_record'],
  ]);
  assert.ok(r.verdicts.every((v) => v.note.length > 0));
});

test('should_keep_fees_the_model_confirms_and_reject_with_its_reason', async () => {
  const { c, requests } = client([verdicts([kept(1), kept(2), { id: 3, verdict: 'rejected', reason: 'wrong_product', note: 'the $15 line sits under Business Checking', product: 'Business Checking', audience: 'business' }])]);
  const r = await checkDocument(input(c, [nsf, od, bizMonthly]));
  assert.equal(requests.length, 1);
  assert.deepEqual(r.verdicts.map((v) => [v.verdict, v.reason]), [['kept', 'confirmed'], ['kept', 'confirmed'], ['rejected', 'wrong_product']]);
  assert.deepEqual(r.verdicts[2].correction, { product: 'Business Checking', audience: 'business' });
  assert.equal(r.verdicts[2].record.product, 'Regular Checking', 'a suggestion never changes the record');
  assert.equal(keptFeeLines(r.verdicts).length, 2);
  assert.deepEqual(reasonCounts(r.verdicts), { confirmed: 2, wrong_product: 1 });
});

test('should_show_the_model_only_the_fee_record_and_the_text_never_how_it_was_read', async () => {
  const { c, requests } = client([verdicts([kept(1)])]);
  await checkDocument(input(c, [nsf]));
  const sent = requests[0].system + requests[0].messages.map((m) => m.content).join('\n');
  assert.doesNotMatch(sent, /knox-secret-run|quoteChecked|status|readAt|Knox/);
  assert.deepEqual(Object.keys(view(1, nsf)).sort(), ['amountMaxUsd', 'amountUsd', 'audience', 'conditions', 'family', 'feeName', 'id', 'page', 'priceKind', 'product', 'quote', 'ratePct', 'unit']);
  assert.match(requests[0].messages[0].content, /Personal Accounts/);
  assert.match(requests[0].messages[0].content, /> NSF Fee \$32\.00 per item/);
});

test('should_ignore_a_verdict_for_a_fee_it_was_not_given_so_darwin_cannot_add_fees', async () => {
  const { c, requests } = client([verdicts([kept(1), kept(2)]), verdicts([kept(1)])]);
  const r = await checkDocument(input(c, [nsf]));
  assert.equal(r.verdicts.length, 1);
  assert.equal(requests.length, 1);
  const { c: c2, requests: req2 } = client([verdicts([kept(9)]), verdicts([kept(1)])]);
  const r2 = await checkDocument(input(c2, [nsf]));
  assert.equal(req2.length, 2);
  assert.match(req2[1].messages.at(-1)!.content, /id 9 is not a fee you were given/);
  assert.equal(r2.verdicts.length, 1);
  assert.equal(r2.verdicts[0].verdict, 'kept');
});

test('should_reject_as_not_checked_when_no_verdict_comes_back_within_the_budget', async () => {
  const { c, requests } = client(['not json']);
  const r = await checkDocument(input(c, [nsf, od]));
  assert.equal(requests.length, MAX_TURNS);
  assert.match(requests[MAX_TURNS - 1].messages.at(-1)!.content, /last turn/);
  assert.deepEqual(r.verdicts.map((v) => v.reason), ['not_checked', 'not_checked']);
  assert.ok(r.verdicts.every((v) => v.verdict === 'rejected'));
});

test('should_ask_again_for_fees_left_out_or_given_a_bad_verdict', async () => {
  const { c, requests } = client([verdicts([kept(1), { id: 2, verdict: 'kept', reason: 'wrong_price' }]), verdicts([{ id: 2, verdict: 'rejected', reason: 'not_a_fee', note: 'a limit' }])]);
  const r = await checkDocument(input(c, [nsf, od]));
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages.at(-1)!.content, /id 2: a kept fee takes one of confirmed, incomplete_product/);
  assert.deepEqual(r.verdicts.map((v) => v.reason), ['confirmed', 'not_a_fee']);
});

test('should_answer_a_search_from_the_text', async () => {
  const { c, requests } = client(['{"action":"search","query":"business checking"}', verdicts([kept(1)])]);
  const r = await checkDocument(input(c, [nsf]));
  assert.match(requests[1].messages.at(-1)!.content, /\[page 2\] Business Checking/);
  assert.equal(r.verdicts[0].verdict, 'kept');
  assert.match(search(source, 'zzz'), /No line holds/);
});

test('should_turn_a_failed_model_call_into_not_checked_verdicts', async () => {
  const transport: Transport = async () => { throw new Error('down'); };
  const c = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger: new InMemoryLedger(), now: () => T0, sleep: async () => {} });
  const r = await checkDocument(input(c, [nsf]));
  assert.equal(r.verdicts[0].reason, 'not_checked');
  assert.match(r.notes[0], /ModelCallError: model call failed/);
});

test('should_reject_as_not_checked_when_the_spend_cap_or_pause_refuses_the_call', async () => {
  const spent = (cost: number) => { const l = new InMemoryLedger(); l.record({ time: T0, agent: 'knox', runId: 'k', model: 'm', inputTokens: 0, outputTokens: 0, costUsd: cost, outcome: 'ok', note: '' } as LedgerEntry); return l; };
  const transport: Transport = async () => ({ text: verdicts([kept(1)]), usage: { inputTokens: 1, outputTokens: 1 } });
  const paused = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger: spent(200), now: () => T0 });
  const p = await checkDocument(input(paused, [nsf]));
  assert.equal(p.verdicts[0].reason, 'not_checked');
  assert.match(p.notes[0], /SpendPausedError: paused/);
  const capped = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 0.01, pauseAtUsd: 0.01, ledger: new InMemoryLedger(), now: () => T0 });
  const c = await checkDocument(input(capped, [nsf]));
  assert.equal(c.verdicts[0].reason, 'not_checked');
  assert.match(c.notes[0], /SpendCapError: refused/);
});

test('should_give_a_verdict_to_every_fee_of_a_run_document_with_no_text_a_spent_budget_or_a_throw', async () => {
  const { c, requests } = client([verdicts([kept(1)])]);
  const base = { client: c, model: 'm', runId: 'darwin-r', docId: 7, fees: [nsf, od] };
  const none = await checkStored({ ...base, text: undefined, budgetSpent: false });
  assert.deepEqual(none.verdicts.map((v) => v.reason), ['no_stored_text', 'no_stored_text']);
  assert.equal(none.document.note, 'no stored text');
  const broke = await checkStored({ ...base, text: { institutionId: 100, text: 'x', pageStarts: null }, budgetSpent: true });
  assert.deepEqual(broke.verdicts.map((v) => v.reason), ['not_checked', 'not_checked']);
  assert.equal(broke.document.note, 'run budget spent');
  assert.equal(requests.length, 0);
  const thrown = await checkStored({ ...base, fees: [nsf, { family: 'nsf', record: null as unknown as FeeRecord }], text: { institutionId: 100, text: 'x', pageStarts: null }, budgetSpent: false });
  assert.equal(thrown.verdicts.length, 2);
  assert.ok(thrown.verdicts.every((v) => v.reason === 'not_checked'));
  assert.match(String(thrown.document.note), /^not checked: TypeError/);
  const ok = await checkStored({ ...base, fees: [nsf], text: { institutionId: 100, text: `${PAGE1}\n${PAGE2}`, pageStarts: [0, PAGE1.length + 1] }, budgetSpent: false });
  assert.equal(ok.verdicts[0].verdict, 'kept');
  assert.equal(ok.document.kept, 1);
});

test('should_write_knox_records_that_line_up_with_its_fee_lines', () => {
  const r: ReadResult = { fees: [nsf.record, od.record, nsf.record], families: ['nsf', 'overdraft', 'nsf'], dropped: [], turns: 1, costUsd: 0, note: '' };
  const records = institutionRecords([r, r]);
  assert.deepEqual(records.map((x) => x.family), ['nsf', 'overdraft']);
  assert.deepEqual(records.map(({ record }) => toFeeLine(record)), institutionFeeLines([r, r]));
});

test('should_check_many_fees_in_groups_and_keep_their_order', async () => {
  const many = Array.from({ length: GROUP_SIZE + 2 }, (_, i) => (i % 2 ? od : nsf));
  const all = (n: number) => verdicts(Array.from({ length: n }, (_, i) => kept(i + 1)));
  const { c, requests } = client([all(GROUP_SIZE), all(2)]);
  const r = await checkDocument(input(c, many));
  assert.equal(requests.length, 2);
  assert.equal(r.verdicts.length, many.length);
  assert.deepEqual(r.verdicts.map((v) => v.family), many.map((f) => f.family));
});

test('should_place_a_fee_on_the_page_that_holds_its_quote', () => {
  const p = plainCheck(rec({ page: 1 }), source);
  assert.equal(p.reason, null);
  assert.equal(p.page, 2);
});

test('should_find_the_lines_of_a_quote_that_runs_over_a_line_break', () => {
  const lines = ['Heading', 'Regular Checking', 'monthly service fee $8.00', 'other'];
  assert.deepEqual(locate(lines, 'Regular Checking monthly service fee $8.00'), [1, 2]);
  assert.deepEqual(locate(lines, 'monthly service fee $8.00'), [2, 2]);
  assert.equal(locate(lines, 'not here'), null);
  assert.match(context(source, 'monthly service fee $15.00', 2), /Business Checking\n> monthly service fee \$15\.00/);
});

test('should_keep_only_corrections_the_text_supports', () => {
  assert.deepEqual(checkCorrection({ family: 'nsf', product: 'Business Checking', audience: 'business' }, source), { family: 'nsf', product: 'Business Checking', audience: 'business' });
  assert.equal(checkCorrection({ family: 'wire', product: 'Gold Checking', audience: 'everyone' }, source), null);
});

test('should_read_replies_and_verdicts_strictly', () => {
  assert.deepEqual(parseReply('x {"action":"search","query":"nsf"} y'), { action: 'search', query: 'nsf' });
  assert.equal(parseReply('{"action":"submit","fees":[]}'), null);
  assert.match(readVerdict({ id: 1, verdict: 'rejected', reason: 'confirmed' }, source) as string, /a rejected fee takes one of wrong_fee_type/);
  assert.match(readVerdict({ id: 1, verdict: 'maybe', reason: 'confirmed' }, source) as string, /must be "kept" or "rejected"/);
  assert.match(readVerdict({ verdict: 'kept' }, source) as string, /no id/);
  assert.equal(reasonOf(['the quote sits on a page marked for image reading; its text is not trusted']), 'quote_not_in_text');
  assert.equal(reasonOf(['the quote for a fee that varies must be at least two words']), 'quote_too_short');
});

test('should_give_every_unreadable_fee_a_verdict_and_use_only_listed_reasons', () => {
  const vs = unchecked([nsf, od], 'not_checked', 'the run budget is spent');
  assert.equal(vs.length, 2);
  assert.ok(vs.every((v) => v.verdict === 'rejected' && REASONS.includes(v.reason)));
  for (const r of ['wrong_fee_type', 'wrong_price', 'wrong_product', 'wrong_audience', 'not_a_fee']) assert.match(SYSTEM_PROMPT, new RegExp(r));
});

const reject = (id: number, reason: string, extra: object = {}) => ({ id, verdict: 'rejected', reason, note: 'what the text shows', ...extra });

test('should_keep_a_fee_with_no_product_and_flag_it_incomplete_product_with_the_printed_product', async () => {
  const noProduct: FeeToCheck = { family: 'monthly_maintenance', record: rec({ quote: 'monthly service fee $15.00', feeName: 'monthly service fee', amountUsd: 15, unit: 'per_month', product: null }) };
  const { c } = client([verdicts([reject(1, 'wrong_product', { product: 'Business Checking' }), reject(2, 'wrong_product', { product: 'Gold Checking' })])]);
  const r = await checkDocument(input(c, [noProduct, noProduct]));
  assert.deepEqual(r.verdicts.map((v) => [v.verdict, v.reason]), [['kept', 'incomplete_product'], ['kept', 'incomplete_product']]);
  assert.deepEqual(r.verdicts[0].correction, { product: 'Business Checking' });
  assert.equal(r.verdicts[1].correction, null, 'a product the text does not print is never suggested');
  assert.equal(r.verdicts[0].record.product, null, 'the flag never changes the record');
  assert.deepEqual(reasonCounts(r.verdicts), { incomplete_product: 2 });
  assert.equal(keptFeeLines(r.verdicts).length, 2);
});

test('should_still_reject_a_named_product_the_text_contradicts', () => {
  const v = settle({ id: 1, verdict: 'rejected', reason: 'wrong_product', note: '', correction: { product: 'Business Checking' } }, bizMonthly);
  assert.deepEqual([v.verdict, v.reason], ['rejected', 'wrong_product']);
});

test('should_reject_on_audience_only_when_a_named_audience_is_contradicted', () => {
  const v = (audience: string | undefined) => ({ id: 1, verdict: 'rejected' as const, reason: 'wrong_audience' as const, note: '', correction: audience ? { audience: audience as any } : null });
  const unknown: FeeToCheck = { family: 'nsf', record: rec({ audience: 'unknown' }) };
  assert.deepEqual([settle(v('business'), unknown).verdict, settle(v('business'), unknown).reason], ['kept', 'incomplete_audience']);
  assert.equal(settle(v('unknown'), nsf).reason, 'incomplete_audience', 'the text not saying is not a contradiction');
  assert.equal(settle(v(undefined), nsf).reason, 'incomplete_audience');
  assert.deepEqual([settle(v('business'), nsf).verdict, settle(v('business'), nsf).reason], ['rejected', 'wrong_audience']);
});

test('should_keep_a_real_fee_that_fits_another_known_type_as_disputed_type_and_reject_one_outside_every_type', async () => {
  const { c } = client([verdicts([reject(1, 'wrong_fee_type', { family: 'overdraft' }), reject(2, 'wrong_fee_type', { family: 'wire' }), reject(3, 'wrong_fee_type')])]);
  const r = await checkDocument(input(c, [nsf, nsf, nsf]));
  assert.deepEqual(r.verdicts.map((v) => [v.verdict, v.reason]), [['kept', 'disputed_type'], ['rejected', 'wrong_fee_type'], ['rejected', 'wrong_fee_type']]);
  assert.deepEqual(r.verdicts[0].correction, { family: 'overdraft' });
  assert.equal(r.verdicts[0].family, 'nsf');
  assert.equal(settle({ id: 1, verdict: 'rejected', reason: 'wrong_fee_type', note: '', correction: { family: 'nsf' } }, nsf).reason, 'wrong_fee_type', 'the same type is no dispute');
});

test('should_accept_the_flag_reasons_straight_from_the_model_and_leave_other_rejections_alone', async () => {
  const { c } = client([verdicts([{ id: 1, verdict: 'kept', reason: 'incomplete_audience', audience: 'consumer' }, reject(2, 'wrong_price'), reject(3, 'not_a_fee')])]);
  const r = await checkDocument(input(c, [nsf, od, nsf]));
  assert.deepEqual(r.verdicts.map((v) => [v.verdict, v.reason]), [['kept', 'incomplete_audience'], ['rejected', 'wrong_price'], ['rejected', 'not_a_fee']]);
  for (const flag of ['incomplete_product', 'incomplete_audience', 'disputed_type', 'is a fee at no charge', 'A field left empty is not wrong']) assert.ok(SYSTEM_PROMPT.includes(flag), flag);
});
