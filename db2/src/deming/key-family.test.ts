import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyFeeLines, validateKey, type KeyFile, type KeyLine } from './key-file.ts';
import { keyLineFamily, linesByFamily, narrowKey } from './narrow.ts';
import { score } from './score.ts';

const line = (o: Partial<KeyLine>): KeyLine => ({
  institutionId: 1, textId: 1, page: null, quote: 'Courtesy Pay $30.00', feeName: 'Courtesy Pay', family: 'overdraft',
  priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null,
  product: null, audience: 'consumer', recordedBy: 'test', ...o,
});
const key = (lines: KeyLine[]): KeyFile => ({
  name: 'k', kind: 'dev', status: 'drafting', drawSeed: null, drawRule: 'test', confirmations: [], lines,
  institutions: [{ institutionId: 1, name: 'one', charter: 'bank', drawRank: null, notes: null,
    documents: [{ textId: 1, sourceDocumentId: null, url: 'x', textSha: null, fetchedAt: null }] }],
});

test('should_take_a_key_lines_family_from_its_family_field_when_it_is_named_as_printed', () => {
  assert.equal(keyLineFamily(line({})), 'overdraft');
  assert.equal(keyLineFamily(line({ family: null, feeName: 'overdraft' })), 'overdraft');
  assert.equal(keyLineFamily(line({ family: null })), null);
  assert.deepEqual(linesByFamily(key([line({})])), { overdraft: 1 });
});

test('should_score_a_printed_name_key_line_by_its_family_field', () => {
  const k = keyFeeLines(key([line({})]));
  assert.equal(k[0].family, 'overdraft');
  const reader = [{ ...k[0], family: 'overdraft' }];
  assert.equal(score(k, reader).total.matched, 1);
  assert.equal(score(k, [{ ...reader[0], family: 'nsf' }]).total.matched, 0);
});

test('should_refuse_a_family_field_that_is_not_a_family', () => {
  assert.deepEqual(validateKey(key([line({})])), []);
  assert.ok(validateKey(key([line({ family: 'courtesy' })])).some((p) => /not a fee family/.test(p)));
});

test('should_keep_a_printed_name_line_when_narrowing_to_its_family', () => {
  const k = key([line({}), line({ feeName: 'Stop Payment', quote: 'Stop Payment $30.00', family: 'stop_payment' })]);
  assert.deepEqual(narrowKey(k, ['overdraft'], 'od').lines.map((l) => l.feeName), ['Courtesy Pay']);
});
