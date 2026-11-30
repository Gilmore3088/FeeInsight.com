// Darwin on formula prices: it sees a rate's minimum and maximum, plain code rejects one the quote
// does not print as such, and the prompt tells the model how to judge them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storedTextSource } from '../rosetta/stored-text.ts';
import type { FeeRecord } from '../fees/record.ts';
import { view, type FeeToCheck } from './check.ts';
import { plainCheck } from './tools.ts';
import { SYSTEM_PROMPT } from './prompt.ts';

const QUOTE = 'Check Cashing (non-customer) 2% of check amount, $5.00 minimum';
const source = storedTextSource(900000006, `Teller services\n${QUOTE}`, null);
const T0 = new Date('2026-11-30T00:00:00Z');
const rec = (over: Partial<FeeRecord>): FeeRecord => ({
  institutionId: 900000006, sourceDocumentId: 900000006, page: null, quote: QUOTE, feeName: 'Check Cashing', category: null,
  priceKind: 'rate', amountUsd: null, amountMaxUsd: null, ratePct: 2, rateMinUsd: 5, rateMaxUsd: null, unit: 'per_item',
  conditions: null, product: null, audience: 'consumer', documentDate: null, readAt: T0.toISOString(), runId: 'knox-r',
  status: 'checked', withdrawalReason: null, quoteCheckedAt: T0.toISOString(), quoteCheckVersion: 'quote-check-3', ...over,
});

test('should_show_darwin_a_rates_minimum_and_maximum', () => {
  const fee: FeeToCheck = { family: 'check_cashing', record: rec({ rateMaxUsd: 20 }) };
  const v = view(1, fee);
  assert.deepEqual([v.rateMinUsd, v.rateMaxUsd], [5, 20]);
  assert.deepEqual([view(1, { family: 'wire', record: { ...rec({}), rateMinUsd: undefined, rateMaxUsd: undefined } }).rateMinUsd], [null]);
});

test('should_pass_a_printed_minimum_and_reject_a_minimum_read_as_a_maximum_in_plain_code', () => {
  assert.equal(plainCheck(rec({}), source).reason, null);
  const swapped = plainCheck(rec({ rateMinUsd: null, rateMaxUsd: 5 }), source);
  assert.equal(swapped.reason, 'amount_not_in_quote');
  assert.match(swapped.problems.join(' '), /not as a maximum/);
  assert.equal(plainCheck(rec({ rateMinUsd: 7 }), source).reason, 'amount_not_in_quote');
  assert.equal(plainCheck(rec({ priceKind: 'flat', amountUsd: 5, ratePct: null }), source).reason, 'bad_record', 'a dollar fee holds no minimum charge');
});

test('should_tell_darwin_a_wrong_minimum_or_maximum_is_a_wrong_price_and_an_empty_one_is_not', () => {
  assert.match(SYSTEM_PROMPT, /a minimum recorded as a maximum, or the other way round, or a figure\s+that belongs to another fee, tier or account, is wrong_price/);
  assert.match(SYSTEM_PROMPT, /A minimum or maximum the line\s+prints but the record leaves empty is not wrong/);
  assert.match(SYSTEM_PROMPT, /or a rate's minimum or maximum charge is wrong \(rule 2\)/);
});
