// Two known limits of the #3041 rule, refined (docs/scoring.md, "Same printed line"):
// a generic fee name proved by its quote, and reader fees against key lines with no scorable price.
// Each rule has the cases it must not match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeInstitution, pairUp, quotedSameLine, score, type FeeLine } from './score.ts';
import { lineWords, quoteWithin } from './same-line.ts';
import { db1LiveFees } from '../copy/db1.ts';

const keyLine = (o: Partial<FeeLine>): FeeLine => ({
  institutionId: 1, feeName: 'nsf', priceKind: 'flat', amountUsd: 30, unit: 'other', audience: 'unknown',
  quote: 'NSF Fee | $30.00 per item, charged when an item is returned unpaid | Stop Payment | $25', ...o,
});
const readerFee = (o: Partial<FeeLine>): FeeLine => ({
  institutionId: 1, feeName: 'NSF Fee', quote: 'NSF Fee | $30.00', family: 'nsf',
  priceKind: 'flat', amountUsd: 30, unit: 'per_item', audience: 'unknown', ...o,
});
const counts = (key: FeeLine[], reader: FeeLine[]) => {
  const t = score(key, reader).total;
  return { matched: t.matched, wrongPrice: t.wrongPrice, extra: t.extra, missed: t.missed, againstUnscored: t.againstUnscored };
};

// Same printed line, the text test.

test('should_read_two_copies_of_one_line_as_the_same_words', () => {
  assert.deepEqual(lineWords('Cashier’s Checks......... $5.50'), lineWords("Cashier's Checks | $5.50"));
  assert.equal(quoteWithin('Money Order (per money order) ...... $1.50', 'E-Statements ...... FREE | Money Order (per money order) .. $1.50 | Overdraft'), true);
});

test('should_not_find_a_quote_that_starts_inside_another_fees_name', () => {
  assert.equal(quoteWithin('Overdraft Fee $30', 'Extended Overdraft Fee $30 after five days'), false);
  assert.equal(quoteWithin('', 'NSF Fee | $30'), false);
});

// 1. A generic name, proved by its quote.

test('should_match_a_generic_name_whose_quote_sits_in_the_key_quote', () => {
  // Before: "NSF Fee" names only its family, and the quotes are under 40% alike, so no pair.
  assert.deepEqual(counts([keyLine({})], [readerFee({})]), { matched: 1, wrongPrice: 0, extra: 0, missed: 0, againstUnscored: 0 });
});

test('should_match_a_generic_name_when_the_key_quote_sits_in_the_reader_quote', () => {
  const key = keyLine({ feeName: 'monthly maintenance', quote: 'Maintenance Fee: $5.00', amountUsd: 5 });
  const reader = readerFee({ family: 'monthly_maintenance', feeName: 'Maintenance Fee', amountUsd: 5, unit: 'per_month',
    quote: 'Maintenance Fee: $5.00 per month, waived with a $500 balance or a direct deposit of any amount each cycle' });
  assert.equal(counts([key], [reader]).matched, 1);
});

test('should_not_match_a_generic_name_at_a_different_price_family_or_unit', () => {
  assert.equal(counts([keyLine({})], [readerFee({ amountUsd: 25, quote: 'NSF Fee | $25' })]).matched, 0);
  assert.equal(counts([keyLine({})], [readerFee({ family: 'overdraft' })]).matched, 0);
  assert.equal(counts([keyLine({ unit: 'per_day' })], [readerFee({})]).matched, 0);
  assert.equal(counts([keyLine({})], [readerFee({ institutionId: 2 })]).matched, 0);
});

test('should_not_match_a_generic_name_that_starts_inside_another_fees_name', () => {
  const key = keyLine({ feeName: 'overdraft', quote: 'Extended Overdraft Fee $30 charged after five days negative', unit: 'per_item' });
  const reader = readerFee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee $30' });
  assert.equal(counts([key], [reader]).matched, 0);
});

test('should_not_match_on_a_key_quote_that_holds_only_the_price', () => {
  // "$30.00" sits in the reader's quote, but it does not hold the fee's name, so it proves no line.
  const key = keyLine({ quote: '$30.00' });
  assert.equal(quotedSameLine(readerFee({}), key), false);
  assert.equal(counts([key], [readerFee({})]).matched, 0);
});

test('should_keep_closest_first_pairing_for_generic_names', () => {
  // The identical line pairs first; the run-on line it also sits in stays a miss.
  const key = [keyLine({}), keyLine({ quote: 'NSF Fee | $30.00' })];
  assert.deepEqual(pairUp(key, [readerFee({})]), [{ k: 1, r: 0 }]);
});

test('should_apply_the_generic_name_rule_to_DB1_live_fees_but_not_to_a_name_made_from_the_fee_key', () => {
  const [printed] = db1LiveFees([[1, 'NSF Fee', 30, 'per_item', 'consumer', null, 'nsf']]);
  assert.equal(counts([keyLine({})], [printed]).matched, 1);
  const [made] = db1LiveFees([[1, null, 30, 'per_item', 'consumer', null, 'nsf']]);
  assert.equal(counts([keyLine({ quote: 'nsf | $30.00 per item, charged when returned unpaid' })], [made]).matched, 0);
});

// 2. Reader fees against key lines with no scorable price.

const varies = (o: Partial<FeeLine>) => keyLine({ priceKind: 'varies', amountUsd: null, ...o });
const coinKey = varies({ feeName: 'coin counting', quote: 'Coin Counting, loose coin......... 5% of total if over $100' });
const coinFee = readerFee({ family: 'coin_counting', feeName: 'Coin Counting, loose coin', priceKind: 'rate', amountUsd: null,
  ratePct: 5, quote: 'Coin Counting, loose coin........................ 5% of total if over $100' });

test('should_leave_out_of_precision_a_fee_on_a_key_line_with_no_scorable_price', () => {
  const stop = keyLine({ feeName: 'stop payment', quote: 'Stop Payment | $25', amountUsd: 25 });
  const stopFee = readerFee({ family: 'stop_payment', feeName: 'Stop Payment', quote: 'Stop Payment | $25', amountUsd: 25 });
  const t = score([coinKey, stop], [coinFee, stopFee]).total;
  assert.deepEqual({ matched: t.matched, extra: t.extra, againstUnscored: t.againstUnscored, keyLines: t.keyLines },
    { matched: 1, extra: 0, againstUnscored: 1, keyLines: 1 });
  assert.equal(t.precision, 1);
  assert.deepEqual(judgeInstitution([coinKey, stop], [coinFee, stopFee]).unscored, [{ k: 0, r: 0 }]);
});

test('should_never_count_a_fee_on_an_unscored_key_line_as_a_match', () => {
  const t = score([coinKey], [coinFee]).total;
  assert.equal(t.matched, 0);
  assert.equal(t.recall, null);
  assert.equal(t.precision, null);
});

test('should_count_as_extra_a_fee_of_another_family_or_another_line_beside_an_unscored_key_line', () => {
  assert.equal(counts([coinKey], [{ ...coinFee, family: 'check_cashing' }]).extra, 1);
  const other = readerFee({ family: 'coin_counting', feeName: 'Coin Machine', priceKind: 'rate', amountUsd: null, ratePct: 5, quote: 'Coin Machine | 5%' });
  assert.equal(counts([coinKey], [other]).extra, 1);
  assert.equal(counts([{ ...coinKey, unit: 'per_item' }], [{ ...coinFee, unit: 'per_day' }]).extra, 1);
  const known = keyLine({ feeName: 'coin counting', quote: 'Coin Machine | 5%', priceKind: 'varies' });
  assert.equal(counts([known], [{ ...other, family: null }]).extra, 1);
});

test('should_count_a_second_copy_of_the_same_fee_as_extra', () => {
  assert.deepEqual(counts([coinKey], [coinFee, { ...coinFee }]), { matched: 0, wrongPrice: 0, extra: 1, missed: 0, againstUnscored: 1 });
});

test('should_not_take_a_fee_that_pairs_with_a_scored_key_line', () => {
  const priced = keyLine({ feeName: 'coin counting', quote: 'Coin Counting, loose coin | $5', amountUsd: 5 });
  const fee = readerFee({ family: 'coin_counting', feeName: 'Coin Counting, loose coin', quote: 'Coin Counting, loose coin | $5', amountUsd: 5 });
  assert.deepEqual(counts([coinKey, priced], [fee]), { matched: 1, wrongPrice: 0, extra: 0, missed: 0, againstUnscored: 0 });
});

test('should_keep_a_DB1_live_fee_beside_a_varies_key_line_an_extra', () => {
  // DB1's live fees are always flat or free, a price the key cannot confirm, so rule 2 never
  // leaves one out: the same code, applied to DB1, can only leave its precision where it was.
  const key = varies({ feeName: 'check printing', quote: 'Check Printing.........(Fee depends on style of check ordered)' });
  const [printed] = db1LiveFees([[1, 'Check Printing Fee', 20, 'per_item', 'consumer', null, 'check_printing']]);
  assert.deepEqual(counts([key], [printed]), { matched: 0, wrongPrice: 0, extra: 1, missed: 0, againstUnscored: 0 });
  const [made] = db1LiveFees([[1, null, 20, 'per_item', 'consumer', null, 'check_printing']]);
  assert.equal(counts([key], [made]).extra, 1);
});

// Only a price the key cannot score is left out.

const printingKey = varies({ feeName: 'check printing', quote: 'Check Printing.........(Fee depends on style of check ordered)' });
const printing = (o: Partial<FeeLine>) => readerFee({ family: 'counter_check', feeName: 'Check Printing',
  quote: 'Check Printing.........(Fee depends on style of check ordered)', ...o });

test('should_leave_out_a_varies_fee_on_a_varies_key_line', () => {
  assert.equal(counts([printingKey], [printing({ priceKind: 'varies', amountUsd: null })]).againstUnscored, 1);
});

test('should_keep_a_flat_free_or_range_price_beside_a_varies_key_line_an_extra', () => {
  // A wrong $25 read beside a varies line is an answer the key cannot confirm: an extra.
  assert.equal(counts([printingKey], [printing({ amountUsd: 25, quote: 'Check Printing $25' })]).extra, 1);
  assert.equal(counts([printingKey], [printing({ priceKind: 'free', amountUsd: null })]).extra, 1);
  assert.equal(counts([printingKey], [printing({ priceKind: 'range', amountUsd: 20, amountMaxUsd: 40 })]).extra, 1);
});

test('should_keep_a_late_payment_fee_in_a_run_on_varies_quote_an_extra', () => {
  const key = varies({ feeName: 'safe deposit box', quote: 'Safe Deposit Box | Varies by box size | Late payment $15' });
  const late = readerFee({ family: 'safe_deposit_box', feeName: 'Late payment', quote: 'Late payment $15', amountUsd: 15 });
  assert.deepEqual(counts([key], [late]), { matched: 0, wrongPrice: 0, extra: 1, missed: 0, againstUnscored: 0 });
});

test('should_leave_out_a_percent_fee_only_when_the_key_quote_prints_that_percentage', () => {
  const fx = (quote: string) => [varies({ feeName: 'card foreign txn', quote })];
  const fee = (pct: number) => readerFee({ family: 'foreign_transaction', feeName: 'Currency Conversion Assessment',
    priceKind: 'rate', amountUsd: null, ratePct: pct, quote: 'Currency Conversion Assessment | .2% of the transaction amount' });
  assert.equal(counts(fx('| Currency Conversion Assessment | .2% of the transaction amount |'), [fee(0.2)]).againstUnscored, 1);
  // Another percentage, or a key quote that stops at the fee name, stays an extra.
  assert.equal(counts(fx('| Currency Conversion Assessment | .9% of the transaction amount |'), [fee(0.2)]).extra, 1);
  assert.equal(counts(fx('Currency Conversion Assessment'), [fee(0.2)]).extra, 1);
});

test('should_report_precision_with_every_left_out_fee_counted_as_an_error', () => {
  const t = score([printingKey, keyLine({})], [printing({ priceKind: 'varies', amountUsd: null }), readerFee({})]).total;
  assert.equal(t.precision, 1);
  assert.equal(t.precisionWorstCase, 0.5);
});

test('should_pin_the_limit_that_a_run_on_key_quote_can_take_the_fee_printed_before_it', () => {
  // Known limit (docs/scoring.md): the key line is for the Extended Overdraft Fee, but its quote
  // starts on the row before. "Overdraft Fee $30" sits at the start of it, so the generic name pairs.
  const key = keyLine({ feeName: 'overdraft', unit: 'per_item',
    quote: 'Overdraft Fee | $30 | Extended Overdraft Fee, charged after five days negative | $30' });
  const reader = readerFee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee $30' });
  assert.equal(counts([key], [reader]).matched, 1);
});

// 3. Any printed name on the same line, and rows of two columns read across (same-line-2).

test('should_find_a_row_that_starts_right_after_the_other_columns_price', () => {
  const outer = 'Box size Annual fee • Phone originated (each) (business accounts) ...... $100.00 4x2 $50.00';
  assert.equal(quoteWithin('4x2 $50.00', outer, true), true);
  assert.equal(quoteWithin('4x2 $50.00', outer), false);
  assert.equal(quoteWithin('Activity. $10.00Per Month', 'Inactive Fee – Accounts with No 24. Check Cashing Non-Member - $7.00 Activity. $10.00Per Month', true), true);
});

test('should_still_not_find_a_row_that_starts_after_a_word', () => {
  assert.equal(quoteWithin('Overdraft Fee $30', 'Stop Payment $25.00 Extended Overdraft Fee $30'), false);
  assert.equal(quoteWithin('Fee $30', 'Stop Payment $25.00 Extended Overdraft Fee $30'), false);
});

test('should_match_a_short_printed_name_on_the_same_line_at_the_same_price_and_family', () => {
  const key = keyLine({ feeName: 'Safe Deposit Box size 4x2 Annual fee', family: 'safe_deposit_box', amountUsd: 50, unit: 'per_year',
    quote: 'Box size Annual fee • Phone originated (each) (business accounts) ...... $100.00 4x2 $50.00' });
  const reader = readerFee({ feeName: '4x2', family: 'safe_deposit_box', amountUsd: 50, unit: 'per_year', quote: '4x2 $50.00' });
  assert.equal(counts([key], [reader]).matched, 1);
  assert.equal(counts([key], [{ ...reader, amountUsd: 60, quote: '4x2 $60.00' }]).matched, 0);
  assert.equal(counts([key], [{ ...reader, family: 'atm' }]).matched, 0);
});

test('should_not_match_a_fragment_of_a_different_fee_at_the_same_price', () => {
  const cases: [Partial<FeeLine>, Partial<FeeLine>][] = [
    [{ feeName: 'Overdraft Item Paid Fee', family: 'overdraft', quote: 'Overdraft Item Paid Fee, charged for each item we pay into overdraft $30.00 Returned $30.00' },
      { feeName: 'Returned', family: 'overdraft', quote: 'Returned $30.00' }],
    [{ feeName: 'Incoming Domestic Wire', family: 'wire', amountUsd: 15, quote: 'Incoming Domestic Wire transfer received to your account $15.00 Outgoing $15.00' },
      { feeName: 'Outgoing', family: 'wire', amountUsd: 15, quote: 'Outgoing $15.00' }],
    [{ feeName: 'Overdraft Fee Consumer', family: 'overdraft', quote: 'Overdraft Fee charged per item paid, Consumer accounts $30.00 Business $30.00' },
      { feeName: 'Business', family: 'overdraft', quote: 'Business $30.00' }],
    [{ feeName: 'Overdraft Paid Item', family: 'overdraft', quote: 'Overdraft Paid Item, each item paid into a negative balance $30.00 Extended $30.00' },
      { feeName: 'Extended', family: 'overdraft', quote: 'Extended $30.00' }],
    [{ feeName: 'Foreign ATM Withdrawal', family: 'atm', amountUsd: 2, quote: 'Foreign ATM Withdrawal International Purchase 1% Balance Inquiry $2.00' },
      { feeName: 'Balance Inquiry', family: 'atm', amountUsd: 2, quote: 'Balance Inquiry $2.00' }],
    [{ feeName: 'Domestic Incoming Wire', family: 'wire', amountUsd: 15, quote: 'Domestic Incoming Wire transfer received into your checking or savings account from another bank $15.00 Domestic Outgoing $15.00' },
      { feeName: 'Domestic Outgoing', family: 'wire', amountUsd: 15, quote: 'Domestic Outgoing $15.00' }],
    [{ feeName: 'Safe Deposit Box 3x5', family: 'safe_deposit_box', amountUsd: 40, unit: 'per_year', quote: 'Box sizes and annual rent, paid in advance: 3x5 $40.00 5x5 $40.00' },
      { feeName: 'Box 5x5', family: 'safe_deposit_box', amountUsd: 40, unit: 'per_year', quote: '5x5 $40.00' }],
  ];
  for (const [k, r] of cases) assert.equal(counts([keyLine({ unit: 'per_item', ...k })], [readerFee(r)]).matched, 0, String(r.feeName));
});

test('should_not_let_a_duplicate_fragment_take_another_key_line', () => {
  const key = [
    keyLine({ feeName: 'Incoming Domestic Wire', family: 'wire', amountUsd: 15, unit: 'per_item', quote: 'Incoming Domestic Wire transfer received to your account $15.00 Outgoing $15.00' }),
    keyLine({ feeName: 'Outgoing Domestic Wire', family: 'wire', amountUsd: 15, unit: 'per_item', quote: 'Outgoing Domestic Wire $15.00' }),
  ];
  const reader = [readerFee({ feeName: 'Outgoing Domestic Wire', family: 'wire', amountUsd: 15, quote: 'Outgoing Domestic Wire $15.00' }),
    readerFee({ feeName: 'Outgoing', family: 'wire', amountUsd: 15, quote: 'Outgoing $15.00' })];
  assert.deepEqual({ m: counts(key, reader).matched, e: counts(key, reader).extra }, { m: 1, e: 1 });
});
