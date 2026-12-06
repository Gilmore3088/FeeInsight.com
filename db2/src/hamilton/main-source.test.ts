import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markTwins, type Verdict } from '../darwin/check.ts';
import { QUOTE_CHECK_VERSION } from '../fees/quote-check.ts';
import { canGoLive } from '../fees/publish.ts';
import { chooseMainSources, MAIN_SOURCE_VERSION } from './main-source.ts';
import type { DocumentInfo } from './rule.ts';

const NOW = new Date('2026-12-06T12:00:00Z');
const FRESH = '2026-12-01T00:00:00Z';
let n = 0;

/** A kept (or rejected) fee that passes today's quote check, so only the rule under test holds it. */
function v(
  institutionId: number, sourceDocumentId: number, family: string,
  o: { verdict?: 'kept' | 'rejected'; reason?: Verdict['reason']; name?: string; amount?: number; page?: number } = {},
): Verdict {
  const feeName = o.name ?? `Fee number ${++n}`;
  const amountUsd = o.amount ?? 5 + (n % 50);
  const quote = `${feeName} $${amountUsd.toFixed(2)}`;
  const record = {
    institutionId, sourceDocumentId, page: o.page ?? null, quote, feeName, category: null,
    priceKind: 'flat', amountUsd, amountMaxUsd: null, ratePct: null, rateMinUsd: null, rateMaxUsd: null,
    unit: 'per_item', conditions: null, product: null, audience: 'consumer', documentDate: null,
    readAt: FRESH, runId: 'test', status: 'checked', withdrawalReason: null,
    quoteCheckedAt: FRESH, quoteCheckVersion: QUOTE_CHECK_VERSION,
  } as unknown as Verdict['record'];
  const verdict = o.verdict ?? 'kept';
  const reason = o.reason ?? (verdict === 'kept' ? 'confirmed' : 'wrong_price');
  return { family, verdict, reason, note: '', correction: null, record };
}
const doc = (institutionId: number, extra: Partial<DocumentInfo> = {}): DocumentInfo =>
  ({ institutionId, fetchedAt: FRESH, origin: 'stored_file', ...extra });
const docsFor = (vs: Verdict[], extra: Record<number, Partial<DocumentInfo>> = {}) => Object.fromEntries(
  vs.map((x) => [String(x.record.sourceDocumentId), doc(x.record.institutionId, extra[x.record.sourceDocumentId])]),
);
const choose = (vs: Verdict[], extra: Record<number, Partial<DocumentInfo>> = {}) =>
  chooseMainSources(vs, docsFor(vs, extra), { now: NOW });
const docIds = (vs: Verdict[]) => vs.map((x) => x.record.sourceDocumentId);
const mainOf = (r: ReturnType<typeof choose>, inst: number) => r.main.find((m) => m.institutionId === inst)!;

test('should_build_fees_that_pass_todays_quote_check', () => {
  assert.equal(canGoLive(v(1, 10, 'nsf').record), true);
});

test('should_publish_only_the_document_that_would_publish_the_most_fees_and_set_the_rest_aside', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 10, 'nsf'), v(1, 20, 'overdraft'), v(2, 30, 'atm')];
  const r = choose(verdicts);
  assert.deepEqual(docIds(r.published), [10, 10, 30]);
  assert.deepEqual(docIds(r.setAside.map((s) => s.verdict)), [20]);
  assert.equal(r.setAside[0].reason, 'not_main_source');
  assert.equal(r.setAside[0].mainSourceDocumentId, 10);
  const one = mainOf(r, 1);
  assert.deepEqual([one.sourceDocumentId, one.publishable, one.kept, one.candidates], [10, 2, 2, 2]);
  assert.match(one.why, /most fees publishable/);
  assert.equal(MAIN_SOURCE_VERSION, 'main-source-2');
});

test('should_rank_by_fees_hamilton_would_publish_so_an_all_held_source_never_wins', () => {
  // Document 10 has more kept fees, but all are held (a flag waiting on James, or a scanned page);
  // document 20 would publish.
  const held = [
    v(1, 10, 'nsf', { reason: 'incomplete_audience' }), v(1, 10, 'atm', { reason: 'incomplete_audience' }),
    v(1, 10, 'overdraft', { reason: 'incomplete_audience' }),
  ];
  const r = choose([...held, v(1, 20, 'nsf')]);
  assert.equal(mainOf(r, 1).sourceDocumentId, 20);
  assert.match(mainOf(r, 1).why, /most fees publishable \(1, next 0\)/);
  const scanned = [v(2, 30, 'nsf', { page: 1 }), v(2, 30, 'atm', { page: 1 })];
  const r2 = choose([...scanned, v(2, 40, 'nsf', { page: 1 })], { 30: { ocrPages: [1] } });
  assert.equal(mainOf(r2, 2).sourceDocumentId, 40);
});

test('should_keep_a_reprinted_fee_on_the_main_source_even_when_darwin_kept_the_other_copy', () => {
  // The same fee printed on two documents. Darwin's reprint rule keeps the copy whose quote names
  // the fee, here on document 20; document 10 wins on count, so its copy must stay published.
  const onMain = v(1, 10, 'overdraft', { name: 'Overdraft Charge', amount: 30 });
  onMain.record.quote = 'Charge $30.00';
  const onOther = v(1, 20, 'overdraft', { name: 'Overdraft Charge', amount: 30 });
  const verdicts = [onMain, v(1, 10, 'nsf'), v(1, 10, 'atm'), onOther];
  const twinned = markTwins(verdicts);
  assert.equal(twinned[0].reason, 'twin', 'Darwin alone rejects the main source\'s copy');
  const r = choose(verdicts);
  assert.equal(mainOf(r, 1).sourceDocumentId, 10);
  const published = r.published.filter((x) => x.verdict === 'kept').map((x) => x.record.feeName);
  assert.ok(published.includes('Overdraft Charge'), 'the fee is published from the main source');
  assert.deepEqual(r.setAside.map((s) => s.verdict.record.sourceDocumentId), [20]);
});

test('should_break_a_tie_by_more_fee_families_then_magellans_primary_then_the_lower_id', () => {
  const r = choose([v(1, 10, 'overdraft'), v(1, 10, 'overdraft'), v(1, 20, 'overdraft'), v(1, 20, 'nsf')]);
  assert.equal(mainOf(r, 1).sourceDocumentId, 20);
  assert.match(mainOf(r, 1).why, /most fee families/);
  const r2 = choose([v(1, 10, 'overdraft'), v(1, 20, 'overdraft'), v(2, 40, 'atm'), v(2, 30, 'atm')], { 20: { role: 'primary' } });
  assert.equal(mainOf(r2, 1).sourceDocumentId, 20);
  assert.match(mainOf(r2, 1).why, /Magellan's primary/);
  assert.equal(mainOf(r2, 2).sourceDocumentId, 30);
  assert.match(mainOf(r2, 2).why, /lower document id/);
});

test('should_let_a_document_with_more_fees_beat_magellans_primary_of_the_same_format', () => {
  const verdicts = [v(1, 10, 'nsf'), v(1, 20, 'nsf'), v(1, 20, 'atm')];
  const r = choose(verdicts, { 10: { role: 'primary', format: 'text_pdf' }, 20: { format: 'text_pdf' } });
  assert.equal(mainOf(r, 1).sourceDocumentId, 20);
  assert.equal(mainOf(r, 1).primary, false);
});

test('should_treat_a_fee_web_page_like_any_other_source', () => {
  // A bank with no PDF schedule beating its PDF: its fee web page has the most fees.
  const verdicts = [v(1, 10, 'overdraft'), v(1, 20, 'overdraft'), v(1, 20, 'nsf')];
  const r = choose(verdicts, { 10: { role: 'primary', format: 'text_pdf' }, 20: { format: 'web_page' } });
  assert.equal(mainOf(r, 1).sourceDocumentId, 20);
});

test('should_never_choose_by_rejected_fees_and_keep_rejected_verdicts_out_of_the_set_aside_list', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 20, 'overdraft', { verdict: 'rejected' }), v(1, 20, 'nsf', { verdict: 'rejected' })];
  const r = choose(verdicts);
  assert.equal(mainOf(r, 1).sourceDocumentId, 10);
  assert.equal(r.setAside.length, 0);
  assert.equal(r.published.length, 3);
});

test('should_leave_case_texts_untouched_and_choose_nothing_for_an_institution_with_no_kept_fee', () => {
  const verdicts = [v(900000001, 900000001, 'atm'), v(900000001, 900000002, 'atm'), v(3, 50, 'nsf', { verdict: 'rejected' })];
  const r = choose(verdicts, { 900000001: { origin: 'casebook' }, 900000002: { origin: 'casebook' } });
  assert.equal(r.published.length, 3);
  assert.equal(r.setAside.length, 0);
  assert.deepEqual(r.main, []);
});

test('should_give_the_same_choice_whatever_order_the_verdicts_come_in', () => {
  const verdicts = [v(1, 30, 'atm'), v(1, 10, 'nsf'), v(1, 20, 'overdraft')];
  assert.equal(choose(verdicts).main[0].sourceDocumentId, 10);
  assert.equal(choose([...verdicts].reverse()).main[0].sourceDocumentId, 10);
});
