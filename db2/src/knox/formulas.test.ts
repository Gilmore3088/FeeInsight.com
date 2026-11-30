// Knox on formula prices ("1.5%, $3 minimum", "greater of 2% or $15"): the percent stays a rate
// fee, and its dollar minimum or maximum is carried on the record and checked in the quote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelClient, InMemoryLedger, type Transport } from '../model/wrapper.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { dedupe, readDocument, toRecord } from './read.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
const ADD_NONE = JSON.stringify({ action: 'add', fees: [] });

const TEXT = 'Check Cashing (non-customer) 2%, $5.00 minimum\nCoin Counting: greater of 5% or $3.00\nLevy (Minimum charge of $50.00, maximum charge of $100.00) 10% of amount';
const T0 = new Date('2026-11-30T00:00:00Z');
function client(replies: string[]) {
  let n = 0;
  const transport: Transport = async () => ({ text: replies[Math.min(n++, replies.length - 1)], usage: { inputTokens: 1000, outputTokens: 100 } });
  return createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger: new InMemoryLedger(), now: () => T0 });
}
const input = (c: ReturnType<typeof client>) => ({ client: c, model: 'm', runId: 'r', institutionId: 900000005, sourceDocumentId: 900000005, source: storedTextSource(900000005, TEXT, null), now: () => T0 });
const cashing = { family: 'check_cashing', feeName: 'Check Cashing', quote: 'Check Cashing (non-customer) 2%, $5.00 minimum', page: null, priceKind: 'rate', ratePct: 2, rateMinUsd: 5, unit: 'per_item', audience: 'consumer' };
const submit = (fees: object[]) => JSON.stringify({ action: 'submit', fees });

test('should_tell_knox_that_a_minimum_or_maximum_with_a_percent_is_part_of_the_price', () => {
  assert.match(SYSTEM_PROMPT, /the minimum goes in "rateMinUsd"/);
  assert.match(SYSTEM_PROMPT, /the maximum in\s+"rateMaxUsd"/);
  assert.match(SYSTEM_PROMPT, /An amount the percent applies to is a condition, not a minimum or\s+maximum: "5% over \$100", "greater than \$100", "up to \$500", "minimum \$100 balance"/);
  assert.match(SYSTEM_PROMPT, /ratePct, rateMinUsd, rateMaxUsd, conditions and product/);
});

test('should_carry_a_rates_minimum_and_maximum_and_drop_them_on_a_dollar_fee', () => {
  const ctx = input(client(['{}']));
  const r = toRecord({ ...cashing, rateMaxUsd: 20 }, ctx).record;
  assert.deepEqual([r.priceKind, r.ratePct, r.rateMinUsd, r.rateMaxUsd, r.amountUsd], ['rate', 2, 5, 20, null]);
  const flat = toRecord({ ...cashing, priceKind: 'flat', amountUsd: 5 }, ctx).record;
  assert.deepEqual([flat.rateMinUsd, flat.rateMaxUsd, flat.ratePct], [null, null, null]);
});

test('should_keep_formula_prices_that_the_quote_holds', async () => {
  const coin = { ...cashing, family: 'coin_counting', feeName: 'Coin Counting', quote: 'Coin Counting: greater of 5% or $3.00', ratePct: 5, rateMinUsd: 3 };
  const levy = { ...cashing, family: 'legal_process', feeName: 'Levy', quote: TEXT.split('\n')[2], ratePct: 10, rateMinUsd: 50, rateMaxUsd: 100 };
  const r = await readDocument(input(client([submit([cashing, coin, levy])])));
  assert.equal(r.dropped.length, 0, JSON.stringify(r.dropped));
  assert.deepEqual(r.fees.map((f) => [f.ratePct, f.rateMinUsd, f.rateMaxUsd]), [[2, 5, null], [5, 3, null], [10, 50, 100]]);
});

test('should_send_back_a_minimum_the_quote_does_not_print_as_a_minimum', async () => {
  const wrong = { ...cashing, rateMaxUsd: 5, rateMinUsd: undefined };
  const r = await readDocument(input(client([submit([wrong]), submit([cashing]), ADD_NONE])));
  assert.equal(r.turns, 3, 'the maximum that is really a minimum was sent back, then the second look');
  assert.deepEqual([r.fees[0].rateMinUsd, r.fees[0].rateMaxUsd], [5, null]);
});

test('should_keep_two_rates_that_differ_only_in_their_minimum_as_two_fees', () => {
  const ctx = input(client(['{}']));
  const a = toRecord(cashing, ctx).record;
  const b = { ...a, rateMinUsd: 10, product: null };
  assert.equal(dedupe([{ record: a }, { record: b }]).length, 2);
  assert.equal(dedupe([{ record: a }, { record: { ...a } }]).length, 1);
});
