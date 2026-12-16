import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reuseKnox, type SavedKnox } from './knox-from.ts';
import type { Doc } from './stages.ts';

const doc = (textId: number) => ({ textId, institutionId: 1, fetchedAt: null }) as unknown as Doc;
const saved = (ids: number[], feeDoc = ids[0]): SavedKnox => ({
  runId: 'r1', prompt: 'p', feePages: 'f', documents: ids.map((textId) => ({ textId })),
  records: [{ family: 'nsf', record: { institutionId: 1, sourceDocumentId: feeDoc, page: null, quote: 'NSF $30', feeName: 'NSF',
    category: null, priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null } as never }],
});

test('should_return_the_saved_reads_when_documents_prompt_and_picker_match', () => {
  const k = reuseKnox(saved([1, 2]), [doc(1), doc(2)], 'p', 'f');
  assert.equal(k.records.length, 1);
  assert.equal(k.counts.callsMade, 0);
  assert.deepEqual(k.failures, []);
});

test('should_refuse_when_this_cycle_has_a_document_the_earlier_run_did_not_read', () => {
  assert.throws(() => reuseKnox(saved([1]), [doc(1), doc(3)], 'p', 'f'), /1 document\(s\) of this cycle were not read in run r1: 3/);
});

test('should_refuse_when_the_earlier_run_read_a_document_this_cycle_does_not_have', () => {
  assert.throws(() => reuseKnox(saved([1, 4]), [doc(1)], 'p', 'f'), /not in this cycle: 4/);
});

test('should_refuse_reads_made_with_another_fee_page_picker', () => {
  assert.throws(() => reuseKnox(saved([1]), [doc(1)], 'p', 'f2'), /cannot be reused/);
});
