// A percent fee's dollar minimum and maximum ("1.5%, $3 minimum", "greater of 2% or $15"):
// carried on the record, refused on any other kind, and checked in the quote (quote-check-3).
// Small made-up fixtures only. No real institution, document or fee.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StandardSource } from '../rosetta/convert.ts';
import { priceKey, validateFee, type FeeRecord } from './record.ts';
import { checkFee, QUOTE_CHECK_VERSION } from './quote-check.ts';

const source = (text: string): StandardSource => ({
  sourceDocumentId: 7, format: 'text_pdf', fileSha256: 'x', converterVersion: 'test',
  pages: [{ page: 1, method: 'pdf_text', text, needsImageReading: false }], needsImageReading: false, textChars: 0,
});
const fee = (over: Partial<FeeRecord> = {}): FeeRecord => ({
  institutionId: 1, sourceDocumentId: 7, page: 1, quote: 'Stop payment order $30.00 each', feeName: 'Stop payment order',
  category: null, priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null, unit: 'per_item',
  conditions: null, product: null, audience: 'consumer', documentDate: null, readAt: '2026-11-12T10:00:00Z',
  runId: 'run-1', status: 'read', withdrawalReason: null, quoteCheckedAt: null, quoteCheckVersion: null, ...over,
});
const rate = (quote: string, over: Partial<FeeRecord> = {}) => {
  const r = fee({ quote, feeName: 'Check cashing', priceKind: 'rate', amountUsd: null, ratePct: 1.5, ...over });
  return checkFee(r, source(quote));
};
const says = (problems: string[], part: string) => problems.some((p) => p.includes(part));

test('should_accept_a_rate_with_its_minimum_and_maximum_and_refuse_them_on_any_other_kind', () => {
  assert.deepEqual(validateFee(fee({ priceKind: 'rate', amountUsd: null, ratePct: 10, rateMinUsd: 50, rateMaxUsd: 100 })), []);
  assert.ok(says(validateFee(fee({ rateMinUsd: 5 })), 'only a rate can hold a minimum or maximum charge'));
  assert.ok(says(validateFee(fee({ priceKind: 'free', amountUsd: null, rateMaxUsd: 5 })), 'only a rate can hold a minimum or maximum charge'));
  assert.ok(says(validateFee(fee({ priceKind: 'rate', amountUsd: null, ratePct: 2, rateMinUsd: 20, rateMaxUsd: 10 })), 'maximum charge of a rate is below its minimum'));
  assert.ok(says(validateFee(fee({ priceKind: 'rate', amountUsd: null, ratePct: 2, rateMinUsd: -1 })), 'minimum charge must be a number'));
  assert.ok(says(validateFee(fee({ priceKind: 'rate', amountUsd: 5, ratePct: 2 })), 'goes in rateMinUsd or rateMaxUsd'));
});

test('should_pass_a_minimum_printed_in_the_quote_in_every_way_a_schedule_says_it', () => {
  assert.equal(rate('Check cashing (non-customer) 1.5%, $3 minimum', { rateMinUsd: 3 }).ok, true);
  assert.equal(rate('Check cashing fee $5 or 1.5% whichever is greater', { rateMinUsd: 5 }).ok, true);
  assert.equal(rate('Check cashing ........ Greater of 1.5% or $15.00', { rateMinUsd: 15 }).ok, true);
  assert.equal(rate('Check cashing 1.5% ($1.00 min)', { rateMinUsd: 1 }).ok, true);
  assert.equal(rate('Check cashing 1.5% of the amount').ok, true, 'no minimum printed, none stored');
});

test('should_pass_a_maximum_and_both_limits_together', () => {
  assert.equal(rate('Check cashing 1.5%, $25 maximum', { rateMaxUsd: 25 }).ok, true);
  assert.equal(rate('Check cashing: lesser of 1.5% or $10.00', { rateMaxUsd: 10 }).ok, true);
  const both = 'Check cashing (Minimum charge of $50.00, maximum charge of $100.00) 1.5% of amount';
  assert.equal(rate(both, { rateMinUsd: 50, rateMaxUsd: 100 }).ok, true);
});

test('should_fail_a_minimum_or_maximum_that_is_not_in_the_quote_as_dollars', () => {
  const r = rate('Check cashing 1.5% of check amount, $3 minimum', { rateMinUsd: 4 });
  assert.equal(r.ok, false);
  assert.ok(says(r.problems, 'the minimum charge $4.00 is not in the quote as a dollar figure'));
  assert.equal(rate('Check cashing 1.5% of check amount, 3 minimum', { rateMinUsd: 3 }).ok, false, 'a bare 3 is not dollars');
  assert.equal(rate('Check cashing 1.5%, maximum 25%', { rateMaxUsd: 25 }).ok, false, 'a percent is not dollars');
});

test('should_fail_a_dollar_figure_the_quote_does_not_call_a_minimum_or_maximum', () => {
  const over = rate('Check cashing 1.5% on amounts over $100.00', { rateMinUsd: 100 });
  assert.equal(over.ok, false, 'the amount the percent applies to is not a minimum');
  assert.ok(says(over.problems, 'is in the quote but not as a minimum'));
  assert.equal(rate('Check cashing 1.5%, $25 maximum', { rateMinUsd: 25 }).ok, false, 'a maximum read as a minimum');
  assert.equal(rate('Check cashing 1.5% of check amount, $3 minimum', { rateMaxUsd: 3 }).ok, false, 'a minimum read as a maximum');
});

test('should_accept_a_limit_word_tied_to_its_own_figure_in_every_valid_form', () => {
  const ok: [string, Partial<FeeRecord>][] = [
    ['Check cashing 1.5%, $3 minimum', { rateMinUsd: 3 }],
    ['Check cashing 1.5%, minimum $3', { rateMinUsd: 3 }],
    ['Check cashing 1.5%, min $3', { rateMinUsd: 3 }],
    ['Check cashing 1.5% (minimum charge of $3.00)', { rateMinUsd: 3 }],
    ['Check cashing greater of 1.5% or $15', { rateMinUsd: 15 }],
    ['Check cashing: the greater of $15.00 or 1.5% of the check', { rateMinUsd: 15 }],
    ['Check cashing $5 or 1.5% of the check amount, whichever is greater', { rateMinUsd: 5 }],
    ['Check cashing $10.00 or 1.5% (which ever is less)', { rateMaxUsd: 10 }],
    ['Check cashing 1.5%, capped at $25', { rateMaxUsd: 25 }],
    ['Check cashing 1.5%, $3 minimum, $25 maximum', { rateMinUsd: 3, rateMaxUsd: 25 }],
    ['Check cashing 1.5% $3 minimum $25 maximum', { rateMinUsd: 3, rateMaxUsd: 25 }],
    ['Check cashing 1.5%, $3 min. Max check $5,000', { rateMinUsd: 3 }],
    ['Check cashing 1.5% minimum $3 maximum $25', { rateMinUsd: 3, rateMaxUsd: 25 }],
    ['Check cashing 1.5%; Min. $3', { rateMinUsd: 3 }],
    ['Check cashing (Minimum charge of $50.00, maximum charge of $100.00) 1.5% of amount', { rateMinUsd: 50, rateMaxUsd: 100 }],
    ['Check cashing 1.5% with $3.00 minimum', { rateMinUsd: 3 }],
    ['Check cashing 1.5% ($1.00 min)', { rateMinUsd: 1 }],
    ['Check cashing 1.5%, $3 minimum charge', { rateMinUsd: 3 }],
    ['Check cashing 1.5% (min $3); wire transfer 2% (min $25)', { rateMinUsd: 3 }],
    ['Check cashing | 1.5% | $5 minimum', { rateMinUsd: 5 }],
    ['Check cashing 1.5%\nminimum $5', { rateMinUsd: 5 }],
  ];
  for (const [q, over] of ok) assert.equal(rate(q, over).ok, true, `${q} ${JSON.stringify(over)}: ${rate(q, over).problems}`);
});

test('should_refuse_a_limit_word_that_belongs_to_another_figure_or_a_threshold', () => {
  const refused: [string, Partial<FeeRecord>][] = [
    ['Check cashing 1.5%, $3 minimum, $25 maximum', { rateMinUsd: 25 }],
    ['Check cashing 1.5%, $3 minimum, $25 maximum', { rateMaxUsd: 3 }],
    ['Check cashing 1.5% on amounts greater than $100.00', { rateMinUsd: 100 }],
    ['Check cashing 1.5% for checks up to $500.00', { rateMaxUsd: 500 }],
    ['Check cashing 1.5% (min $3); wire $25', { rateMinUsd: 25 }],
    ['Check cashing 1.5% at least $1,000 balance', { rateMinUsd: 1000 }],
    ['Check cashing 1.5%, $3 min. Max check $5,000', { rateMaxUsd: 5000 }],
    ['Check cashing 1.5% $3 minimum $25 maximum', { rateMinUsd: 25 }],
    ['Check cashing greater of 1.5% or $15', { rateMaxUsd: 15 }],
    ['Check cashing $5 or 1.5%, whichever is greater', { rateMaxUsd: 5 }],
    // The second review: thresholds written with a limit word, and another fee's limit.
    ['Check cashing 1.5%, minimum $100 balance required', { rateMinUsd: 100 }],
    ['Check cashing 1.5%, maximum amount $5,000 per day', { rateMaxUsd: 5000 }],
    ['Check cashing 1.5%, minimum amount of $1,000 per check', { rateMinUsd: 1000 }],
    ['Check cashing 1.5% on checks up to a maximum of $2,500', { rateMaxUsd: 2500 }],
    ['Check cashing 1.5% (min $3); wire transfer 2% (min $25)', { rateMinUsd: 25 }],
    ['Wire transfer 2% (min $25); check cashing 1.5%', { rateMinUsd: 25 }],
    ['Check cashing 1.5%, a maximum of $2,500 per day', { rateMaxUsd: 2500 }],
    ['Check cashing 1.5%, $5 minimum deposit', { rateMinUsd: 5 }],
    ['Check cashing 1.5%, $500 maximum per month', { rateMaxUsd: 500 }],
    // The third review: a limit across a statement end, or one that belongs to another fee's percent.
    ['Check cashing | 1.5% | Coin counting | $5 minimum', { rateMinUsd: 5 }],
    ['Check cashing 1.5% | Coin bags | $5 min', { rateMinUsd: 5 }],
    ['Check cashing 1.5%; coin counting: minimum $5', { rateMinUsd: 5 }],
    ['Check cashing 1.5%\nCoin counting (min $5)', { rateMinUsd: 5 }],
    ['Coin counting 2% of the deposited amount, min $5, check cashing 1.5%', { rateMinUsd: 5 }],
    // Words other than limit words across a comma: strict, so the limit stays in the conditions.
    ['Check cashing (non-customer) 1.5% of check amount, $3 minimum', { rateMinUsd: 3 }],
  ];
  for (const [q, over] of refused) {
    const r = rate(q, over);
    assert.equal(r.ok, false, `${q} ${JSON.stringify(over)}`);
    assert.ok(says(r.problems, 'is in the quote but not as a'), r.problems.join('; '));
  }
});

test('should_give_two_rates_that_differ_only_in_their_minimum_different_price_keys', () => {
  const a = fee({ priceKind: 'rate', amountUsd: null, ratePct: 2, rateMinUsd: 5 });
  assert.notEqual(priceKey(a), priceKey({ ...a, rateMinUsd: 10 }));
  assert.equal(priceKey(fee()), priceKey({ ...fee(), rateMinUsd: null, rateMaxUsd: null }), 'absent and null are the same');
  assert.equal(QUOTE_CHECK_VERSION, 'quote-check-5');
});

test('should_add_the_two_limits_in_0005_with_the_same_rules_as_the_code', () => {
  const sql = readFileSync(join(import.meta.dirname, '..', '..', 'supabase', 'migrations', '0005_rate_limits.sql'), 'utf8');
  for (const c of ['rate_min_usd', 'rate_max_usd']) {
    assert.match(sql, new RegExp(`add column ${c} numeric\\(12, 2\\) check \\(${c} >= 0\\)`));
    assert.ok(sql.includes(`comment on column public.fees.${c} is`), c);
  }
  assert.match(sql, /price_kind = 'rate'\s+or \(rate_min_usd is null and rate_max_usd is null\)/);
  assert.match(sql, /rate_max_usd >= rate_min_usd/);
});
