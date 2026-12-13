import { test } from 'node:test';
import assert from 'node:assert/strict';
import { institutionReconciliation, institutionRecords, type ReadResult } from './read.ts';
import { reconcileReprints, REPRINT_LESSON } from './reprints.ts';
import type { FeeRecord } from '../fees/record.ts';
import type { Family } from './prompt.ts';

const base: FeeRecord = {
  institutionId: 1, sourceDocumentId: 10, page: 1, quote: 'Wire Transfer $25.00', feeName: 'Wire Transfer',
  category: null, priceKind: 'flat', amountUsd: 25, amountMaxUsd: null, ratePct: null, unit: 'per_item',
  conditions: null, product: null, audience: 'consumer', documentDate: null, readAt: '2026-12-12T00:00:00Z',
  runId: 'r', status: 'checked', withdrawalReason: null, quoteCheckedAt: '2026-12-12T00:00:00Z', quoteCheckVersion: 'test',
};
const row = (r: Partial<FeeRecord> = {}, family: Family = 'wire') => ({ family, record: { ...base, ...r } });
const reconcile = (rows: ReturnType<typeof row>[], pub = new Set<number>()) => reconcileReprints(rows, pub);
const read = (rows: ReturnType<typeof row>[]): ReadResult => ({ fees: rows.map((r) => r.record), families: rows.map((r) => r.family),
  dropped: [], turns: 1, costUsd: 0, note: '', searches: [], secondLook: null, selection: null, notReadNoPrices: false });

test('institution entry reconciles a source-identical fee with one missing product without changing records', () => {
  const a = row({ quote: '$5 monthly fee if balance falls below $2,500', feeName: 'Monthly fee', amountUsd: 5,
    unit: 'per_month', product: 'Investment Checking' }, 'monthly_maintenance');
  const b = row({ ...a.record, sourceDocumentId: 20, product: null }); b.family = a.family;
  const original = structuredClone([a, b]);
  for (const rows of [[a, b], [b, a]]) {
    const result = institutionReconciliation(rows.map((r) => read([r])));
    assert.deepEqual(result.records, [a]);
    assert.deepEqual(result.duplicates, [{ kept: a, dropped: b, rule: REPRINT_LESSON.rule }]);
    assert.deepEqual(result.lessons_applied, [REPRINT_LESSON.id]);
  }
  assert.deepEqual([a, b], original, 'no product, audience or source authority is synthesized');
});
test('publishing source wins even when it is the unscoped copy; normal API retains that exact lineage', () => {
  const a = row({ product: 'Checking' }), b = row({ sourceDocumentId: 20 });
  assert.deepEqual(institutionRecords([read([a]), read([b])], new Set([20])), [b]);
});
test('at equal publishing priority a named product wins without reordering unrelated survivors', () => {
  const generic = row(), named = row({ sourceDocumentId: 30, product: 'Checking' });
  const unrelated = row({ sourceDocumentId: 20, feeName: 'Legal Process', quote: 'Legal Process $25.00', audience: 'unknown' }, 'legal_process');
  assert.deepEqual(reconcile([named, generic, unrelated]).records, [unrelated, named]);
  assert.deepEqual(reconcile([row({ sourceDocumentId: 10, audience: 'unknown' }), row({ sourceDocumentId: 30, audience: 'business', quote: 'Unrelated Wire $25.00', feeName: 'Unrelated Wire' })]).records.map((r) => r.record.sourceDocumentId), [10, 30]);
});
test('multiple explicitly named accounts keep their rows and do not let an unscoped copy select one', () => {
  const rows = ['Alpine Savings', 'Peak Savings', 'Cascade Money Market'].map((product, i) => row({ product,
    sourceDocumentId: 10 + i, quote: 'Online statements included', feeName: 'Online statements', priceKind: 'free', amountUsd: null }));
  rows.push({ ...rows[0], record: { ...rows[0].record, product: null, sourceDocumentId: 20 } });
  assert.deepEqual(reconcile(rows).records, rows);
});
test('the same original and supplemental statement and separately stored identical printed rows count once', () => {
  const first = row(), sameDoc = row({ readAt: '2026-12-13T00:00:00Z', runId: 'second' });
  const anotherId = row({ sourceDocumentId: 20, quote: '• Wire Transfer .......... $25.00.' });
  const result = reconcile([first, sameDoc, anotherId]);
  assert.deepEqual(result.records, [first]); assert.equal(result.duplicates.length, 2);
  assert.deepEqual(reconcile(result.records).records, result.records, 'idempotent');
});
test('a shorter quote can be the same printed row, but a shared name and price alone cannot', () => {
  const a = row({ feeName: 'Incoming return items', quote: 'Incoming return items $5.00', amountUsd: 5, product: 'Account Analysis' }, 'deposited_item_return');
  const b = row({ ...a.record, sourceDocumentId: 20, product: null, quote: 'Incoming return items $5.00 + $2.00 for special handling' }, a.family);
  assert.equal(reconcile([a, b]).records.length, 1);
  const shipping = (tail: string, sourceDocumentId: number) => row({ feeName: 'Shipping fee', quote: `Shipping fee $7.00 when currency is ${tail}`, amountUsd: 7, sourceDocumentId });
  assert.equal(reconcile([shipping('bought', 10), shipping('ordered', 20)]).records.length, 2);
  assert.equal(reconcile([shipping('bought', 10), shipping('ordered', 20), row({ feeName: 'Shipping fee', quote: 'Shipping fee $7.00', amountUsd: 7, sourceDocumentId: 30 })]).records.length, 3, 'a generic short quote cannot bridge two printed cases');
});
test('same source preserves price kinds, complete rate limits, units, institutions and families', () => {
  const first = row();
  for (const other of [row({ unit: 'per_month' }), row({ amountUsd: 30 }), row({ institutionId: 2 }), row({}, 'nsf'),
    row({ priceKind: 'range', amountMaxUsd: 30 }), row({ priceKind: 'rate', amountUsd: null, ratePct: 2 }),
    row({ priceKind: 'rate', amountUsd: null, ratePct: 2, rateMinUsd: 5 })]) assert.equal(reconcile([first, other]).records.length, 2);
  assert.equal(reconcile([row({ priceKind: 'rate', amountUsd: null, ratePct: 2, rateMinUsd: 3 }), row({ priceKind: 'rate', amountUsd: null, ratePct: 2, rateMinUsd: 5 })]).records.length, 2);
});
test('distinct literal services, sizes and tier clauses on the same row survive', () => {
  for (const [quote, first, second] of [
    ['Incoming Wire $25.00 Outgoing Wire $25.00', 'Incoming Wire', 'Outgoing Wire'],
    ['Safe Deposit Box Gold $25.00 Silver $25.00', 'Safe Deposit Box Gold', 'Safe Deposit Box Silver'],
  ]) assert.equal(reconcile([row({ quote, feeName: first }), row({ quote, feeName: second, sourceDocumentId: 20 })]).records.length, 2);
  const quote = 'Wire Transfer before noon $25.00; after noon $25.00';
  assert.equal(reconcile([row({ quote, conditions: 'before noon' }), row({ quote, conditions: 'after noon', sourceDocumentId: 20 })]).records.length, 2);
  assert.equal(reconcile([row({ conditions: 'per transaction' }), row({ conditions: 'for each transaction' })]).records.length, 1, 'generated paraphrases are not evidence of different fees');
});
test('different explicit triggers outside a terse quoted fee row remain distinct', () => {
  const a = row({ feeName: 'Inactive Checking', quote: 'Inactive Checking $5.00 per month', amountUsd: 5, unit: 'per_month', conditions: 'After 180 days of inactivity' }, 'dormant');
  const b = row({ ...a.record, sourceDocumentId: 90, conditions: 'After 270 days of inactivity' }, 'dormant');
  assert.equal(reconcile([a, b]).records.length, 2);
  assert.equal(reconcile([row({ conditions: 'waived with direct deposit' }), row({ sourceDocumentId: 90, conditions: 'waived with minimum balance' })]).records.length, 2);
  assert.equal(reconcile([row({ conditions: 'under 18 or over 65' }), row({ sourceDocumentId: 90, conditions: 'under 65 or over 18' })]).records.length, 2, 'number-to-trigger relationships cannot be sorted away');
  assert.equal(reconcile([row({ audience: 'both' }), row({ sourceDocumentId: 90, conditions: 'after 180 days' })]).records.length, 2, 'broader audience alone cannot erase different or missing economic terms');
});
test('receipts resolve a local then cross-document suppression to the final surviving row', () => {
  const a = row(), b = row({ quote: 'Wire Transfer $25.00 per transfer' }), final = row({ sourceDocumentId: 90 });
  const result = reconcile([a, b, final], new Set([90]));
  assert.deepEqual(result.records, [final]);
  assert.ok(result.duplicates.every((d) => d.kept === final));
  assert.deepEqual(result.duplicates.find((d) => d.dropped === b)?.via, [a]);
});
test('a third document cannot join two original same-document occurrences that local dedupe keeps', () => {
  const original = [row(), row({ product: 'Checking' })], copy = row({ sourceDocumentId: 90, product: 'Checking' });
  assert.equal(reconcile(original).records.length, 2);
  for (const rows of [[...original, copy], [copy, ...original]]) {
    const r = reconcile(rows, new Set([90])); assert.equal(r.records.length, 2);
    const groups = new Map<unknown, number[]>();
    for (const d of r.duplicates) { const docs = groups.get(d.kept) ?? [d.kept.record.sourceDocumentId]; docs.push(d.dropped.record.sourceDocumentId); groups.set(d.kept, docs); }
    assert.ok([...groups.values()].every((ids) => new Set(ids).size === ids.length));
  }
});
test('a supported broader audience covers narrower copies; opposing named audiences cannot cover one another', () => {
  const consumer = row(), business = row({ sourceDocumentId: 20, audience: 'business' }), both = row({ sourceDocumentId: 30, audience: 'both' }), unknown = row({ sourceDocumentId: 5, audience: 'unknown' });
  assert.deepEqual(reconcile([consumer, business]).records, [consumer, business]);
  assert.deepEqual(reconcile([unknown, consumer]).records, [consumer]);
  for (const rows of [[consumer, business, both, unknown], [unknown, both, business, consumer]]) assert.deepEqual(reconcile(rows).records, [both]);
  assert.deepEqual(reconcile([both, consumer], new Set([10])).records, [consumer, both], 'a set-aside broad source cannot erase the publishing consumer witness');
  assert.deepEqual(reconcile([consumer, both], new Set([30])).records, [both]);
});
test('a deterministic lesson is recorded only on actual removals and never sent as a model instruction', () => {
  assert.deepEqual(reconcile([row()]).lessons_applied, []);
  assert.deepEqual(reconcile([row(), row()]).lessons_applied, [REPRINT_LESSON.id]);
});
