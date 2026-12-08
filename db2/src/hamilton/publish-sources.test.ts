import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markTwins, type Verdict } from '../darwin/check.ts';
import { QUOTE_CHECK_VERSION } from '../fees/quote-check.ts';
import { canGoLive } from '../fees/publish.ts';
import { choosePublishSources, publishingDocuments } from './publish-sources.ts';
import type { DocumentInfo } from './rule.ts';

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
/** Documents for the verdicts' ids, each an unlabelled stored file unless `extra` says otherwise. */
const docsFor = (vs: Verdict[], extra: Record<number, Partial<DocumentInfo>> = {}) => {
  const ids = new Map(vs.map((x) => [x.record.sourceDocumentId, x.record.institutionId]));
  for (const [id, e] of Object.entries(extra)) if (!ids.has(Number(id))) ids.set(Number(id), e.institutionId ?? 1);
  return Object.fromEntries([...ids].map(([id, inst]) => [String(id), doc(inst, extra[id])]));
};
const choose = (vs: Verdict[], extra: Record<number, Partial<DocumentInfo>> = {}) => choosePublishSources(vs, docsFor(vs, extra));
const docIds = (vs: Verdict[]) => vs.map((x) => x.record.sourceDocumentId);
const instOf = (r: ReturnType<typeof choose>, inst: number) => r.institutions.find((m) => m.institutionId === inst)!;
const SCHEDULE: Partial<DocumentInfo> = { role: 'primary' };

test('should_build_fees_that_pass_todays_quote_check', () => {
  assert.equal(canGoLive(v(1, 10, 'nsf').record), true);
});

test('should_publish_from_the_consumer_and_the_business_schedule_and_set_the_pages_aside', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 20, 'wire'), v(1, 30, 'monthly'), v(1, 40, 'atm')];
  const r = choose(verdicts, { 10: SCHEDULE, 20: SCHEDULE, 30: { role: 'supporting' } });
  assert.deepEqual(docIds(r.published), [10, 20]);
  assert.deepEqual(docIds(r.setAside.map((s) => s.verdict)), [30, 40]);
  assert.equal(r.setAside[0].reason, 'not_a_schedule');
  assert.deepEqual(instOf(r, 1), { institutionId: 1, basis: 'schedules', documents: [10, 20], setAside: [30, 40] });
});

test('should_publish_from_every_page_when_the_institution_has_no_schedule', () => {
  const verdicts = [v(2, 50, 'monthly'), v(2, 60, 'overdraft'), v(2, 70, 'nsf')];
  const r = choose(verdicts, { 50: { role: 'supporting' }, 60: { role: 'supporting', format: 'js_page' } });
  assert.deepEqual(docIds(r.published), [50, 60, 70]);
  assert.deepEqual(r.setAside, []);
  assert.equal(instOf(r, 2).basis, 'pages');
});

test('should_never_publish_out_of_scope_or_superseded_documents_as_pages', () => {
  const r = choose([v(2, 50, 'monthly'), v(2, 60, 'nsf'), v(2, 70, 'atm')], { 60: { role: 'out_of_scope' }, 70: { role: 'superseded' } });
  assert.deepEqual(instOf(r, 2).documents, [50]);
  assert.deepEqual(docIds(r.setAside.map((x) => x.verdict)), [60, 70]);
});

test('should_set_aside_a_fee_on_a_document_the_rule_never_saw_for_a_known_institution', () => {
  const vs = [v(1, 10, 'nsf'), v(1, 99, 'atm')];
  const r = choosePublishSources(vs, { 10: doc(1, SCHEDULE) });
  assert.deepEqual(docIds(r.setAside.map((x) => x.verdict)), [99]);
});

test('should_choose_from_labels_alone_so_a_schedule_with_no_kept_fee_still_sets_the_pages_aside', () => {
  // The reader found nothing on the schedule: that is a miss on the schedule, not a reason to publish pages.
  const verdicts = [v(1, 20, 'monthly'), v(1, 10, 'overdraft', { verdict: 'rejected' })];
  const r = choose(verdicts, { 10: SCHEDULE });
  assert.equal(instOf(r, 1).basis, 'schedules');
  assert.deepEqual(instOf(r, 1).documents, [10]);
  assert.deepEqual(docIds(r.setAside.map((s) => s.verdict)), [20]);
  assert.deepEqual(publishingDocuments(docsFor([], { 10: { institutionId: 1, ...SCHEDULE }, 20: { institutionId: 1 } }))[0].documents, [10]);
});

test('should_publish_a_fee_printed_on_both_schedules_once', () => {
  const a = v(1, 10, 'overdraft', { name: 'Overdraft Charge', amount: 30 });
  const b = v(1, 20, 'overdraft', { name: 'Overdraft Charge', amount: 30 });
  const r = choose([a, b], { 10: SCHEDULE, 20: SCHEDULE });
  assert.equal(r.published.filter((x) => x.verdict === 'kept').length, 1);
});

test('should_keep_a_reprinted_fee_on_the_schedule_even_when_darwin_kept_the_pages_copy', () => {
  // Darwin's reprint rule alone keeps the copy whose quote names the fee, here on the page (20).
  const onSchedule = v(1, 10, 'overdraft', { name: 'Overdraft Charge', amount: 30 });
  onSchedule.record.quote = 'Charge $30.00';
  const onPage = v(1, 20, 'overdraft', { name: 'Overdraft Charge', amount: 30 });
  const verdicts = [onSchedule, onPage];
  assert.equal(markTwins(verdicts)[0].reason, 'twin', 'Darwin alone rejects the schedule\'s copy');
  const r = choose(verdicts, { 10: SCHEDULE });
  assert.deepEqual(r.published.filter((x) => x.verdict === 'kept').map((x) => x.record.sourceDocumentId), [10]);
  assert.deepEqual(docIds(r.setAside.map((s) => s.verdict)), [20]);
});

test('should_keep_rejected_verdicts_out_of_the_set_aside_list', () => {
  const r = choose([v(1, 10, 'nsf'), v(1, 20, 'atm', { verdict: 'rejected' })], { 10: SCHEDULE });
  assert.deepEqual(r.setAside, []);
  assert.equal(r.published.length, 2);
});

test('should_leave_case_texts_untouched_and_choose_nothing_for_them', () => {
  const r = choose([v(9, 90, 'nsf'), v(9, 91, 'atm')], { 90: { origin: 'casebook', role: 'primary' }, 91: { origin: 'casebook' } });
  assert.deepEqual(r.institutions, []);
  assert.equal(r.published.length, 2);
});

test('should_leave_case_text_fees_alone_when_their_institution_is_in_the_run', () => {
  const r = choosePublishSources([v(1, 10, 'nsf'), v(1, 90, 'atm')], { 10: doc(1, SCHEDULE), 90: doc(1, { origin: 'casebook' }) });
  assert.deepEqual(r.setAside, []);
  assert.equal(r.published.length, 2);
});

test('should_give_the_same_choice_whatever_order_the_verdicts_come_in', () => {
  const vs = [v(1, 10, 'overdraft'), v(1, 20, 'nsf'), v(2, 30, 'atm'), v(1, 30 + 1, 'wire')];
  const extra = { 20: SCHEDULE };
  const a = choose(vs, extra);
  const b = choose([...vs].reverse(), extra);
  assert.deepEqual(a.institutions, b.institutions);
  assert.deepEqual(docIds(a.setAside.map((s) => s.verdict)).sort(), docIds(b.setAside.map((s) => s.verdict)).sort());
});
