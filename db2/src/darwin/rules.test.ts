import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FeeRecord } from '../fees/record.ts';
import { reprintsOf } from '../fees/twins.ts';
import { checkDocument, keptFeeLines, markTwins, reportLists, type FeeToCheck, type Verdict } from './check.ts';
import { thresholdPrice } from './rules.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { createModelClient, InMemoryLedger, type Transport } from '../model/wrapper.ts';

const T0 = new Date('2026-11-30T00:00:00Z');
function rec(over: Partial<FeeRecord> = {}): FeeRecord {
  return {
    institutionId: 100, sourceDocumentId: 7, page: null, quote: 'Stop payment $30.00', feeName: 'Stop payment', category: null,
    priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null, product: null,
    audience: 'consumer', documentDate: null, readAt: T0.toISOString(), runId: 'knox-r', status: 'checked',
    withdrawalReason: null, quoteCheckedAt: T0.toISOString(), quoteCheckVersion: 'quote-check-5', ...over,
  };
}
const flat = (quote: string, amountUsd: number) => rec({ quote, amountUsd });

test('should_call_a_figure_printed_only_as_a_threshold_not_a_price', () => {
  assert.match(thresholdPrice(flat('Cash deposits over $5,000 | $0.15 fee per $100 deposited', 5000))!, /only as a threshold/);
  assert.ok(thresholdPrice(flat('A maintenance fee will be imposed if the balance falls below $600.00 any day', 600)));
  assert.ok(thresholdPrice(flat('Inactive account fee if your balance is $500 or less', 500)));
  assert.ok(thresholdPrice(flat('Deposit check limit per day $2,000.00 daily limit', 2000)));
  assert.ok(thresholdPrice(flat('Monthly fee waived with a $1,500 minimum balance', 1500)));
});

test('should_keep_a_price_that_is_printed_as_a_price_at_least_once', () => {
  assert.equal(thresholdPrice(flat('Overdraft Privilege (Transactions less than $5) ..$5.00', 5)), null, 'the "$5.00" stands as the price');
  assert.equal(thresholdPrice(flat('Cash deposits over $5,000 | $0.15 fee per $100 deposited', 0.15)), null);
  assert.equal(thresholdPrice(flat('Checks greater than $5,000: $7.00 each', 7)), null);
  assert.equal(thresholdPrice(flat('$4.95/Month if the minimum average daily balance is not met', 4.95)), null);
  assert.equal(thresholdPrice(flat('For item submitted twice for payment | up to $20.00', 20)), null, '"up to" prints the highest price');
  assert.equal(thresholdPrice(flat('Non-network ATM $2.00 balance inquiry', 2)), null, 'a balance inquiry is a fee');
  assert.equal(thresholdPrice(flat('Statement retention fee ..$5.00 per statement per month', 5)), null);
  assert.equal(thresholdPrice(rec({ priceKind: 'free', amountUsd: null, quote: 'Balances over $500: free' })), null, 'only a flat price is judged');
});

test('should_keep_prices_that_sit_next_to_threshold_words_and_leave_them_to_the_model', () => {
  assert.equal(thresholdPrice(flat('A $15 minimum balance fee will be charged', 15)), null);
  assert.equal(thresholdPrice(flat('$12 monthly balance fee', 12)), null);
  assert.equal(thresholdPrice(flat('$2 daily balance fee', 2)), null);
  assert.equal(thresholdPrice(flat('Research $25 per hour, minimum of $10', 10)), null, 'a minimum charge is a price');
  assert.equal(thresholdPrice(flat('Coin counting: minimum of $5 charge', 5)), null);
  assert.equal(thresholdPrice(flat('Notary $10 or more pages', 10)), null, '"or more" alone counts anything');
  assert.ok(thresholdPrice(flat('Rebate on balances of $500 or more in deposits', 500)), 'still a threshold with balance words');
});

function client() {
  let calls = 0;
  const transport: Transport = async () => { calls++; return { text: JSON.stringify({ action: 'verdicts', verdicts: [{ id: 1, verdict: 'kept', reason: 'confirmed', note: 'ok' }] }), usage: { inputTokens: 1, outputTokens: 1 } }; };
  const c = createModelClient({ transport, prices: { m: { inputPerMillion: 1, outputPerMillion: 1 } }, capUsd: 400, pauseAtUsd: 200, ledger: new InMemoryLedger(), now: () => T0 });
  return { c, calls: () => calls };
}

test('should_reject_a_threshold_price_in_plain_code_with_no_model_call_and_still_check_the_rest', async () => {
  const text = 'Business Account Fees\nCash deposits over $5,000 | $0.15 fee per $100 deposited\nStop payment $30.00';
  const source = storedTextSource(7, text, null);
  const fees: FeeToCheck[] = [
    { family: 'coin_counting', record: rec({ quote: 'Cash deposits over $5,000 | $0.15 fee per $100 deposited', feeName: 'Cash deposits', amountUsd: 5000 }) },
    { family: 'stop_payment', record: rec() },
  ];
  const { c, calls } = client();
  const r = await checkDocument({ client: c, model: 'm', runId: 'darwin-r', source, fees });
  assert.deepEqual(r.verdicts.map((v) => [v.verdict, v.reason]), [['rejected', 'wrong_price'], ['kept', 'confirmed']]);
  assert.match(r.verdicts[0].note, /threshold/);
  assert.equal(calls(), 1, 'one call, for the stop payment fee only');
});

const v = (over: Partial<FeeRecord>, family = 'stop_payment'): Verdict => ({ family, record: rec(over), verdict: 'kept', reason: 'confirmed', note: '', correction: null });

test('should_reject_a_fee_printed_again_in_another_document_as_a_twin_of_the_first', () => {
  const schedule = v({ sourceDocumentId: 7, quote: 'Stop payment $30.00' });
  const disclosure = v({ sourceDocumentId: 9, quote: 'Stop Payment Fee: $30 per request', feeName: 'Stop Payment Fee' });
  const marked = markTwins([disclosure, schedule]);
  assert.deepEqual(marked.map((x) => [x.verdict, x.reason]), [['rejected', 'twin'], ['kept', 'confirmed']], 'the first document is kept');
  assert.match(marked[0].note, /the same fee as "Stop payment".*another document \(9\)/);
  assert.equal(marked.length, 2, 'nothing is dropped: the reprint keeps a verdict');
  assert.deepEqual(reportLists(marked).byReason, { twin: 1, confirmed: 1 });
});

test('should_never_join_fees_that_may_be_two_fees', () => {
  const first = v({ sourceDocumentId: 7 });
  const two = (other: Verdict) => keptFeeLines(markTwins([first, other])).length;
  assert.equal(two(v({ sourceDocumentId: 7, quote: 'Stop payment, each $30.00' })), 2, 'two rows of one document are never joined');
  assert.equal(two(v({ sourceDocumentId: 9, audience: 'business' })), 2, 'a consumer and a business fee are two fees');
  assert.equal(two(v({ sourceDocumentId: 9, amountUsd: 35, quote: 'Stop payment $35.00' })), 2, 'another price');
  assert.equal(two(v({ sourceDocumentId: 9 }, 'nsf')), 2, 'another type');
  assert.equal(two(v({ sourceDocumentId: 9, feeName: 'Stop payment recurring debit' })), 2, 'another name');
  assert.equal(keptFeeLines(markTwins([v({ product: 'Savings' }), v({ sourceDocumentId: 9, product: 'Checking' })])).length, 2, 'products that clash');
  assert.equal(two(v({ sourceDocumentId: 9, product: 'Reward' })), 2, 'a product named on one row only: a perk of one account');
  const box = (doc: number, name: string) => v({ sourceDocumentId: doc, feeName: name, quote: `${name} | $30.00` }, 'safe_deposit_box');
  assert.equal(keptFeeLines(markTwins([box(7, 'Box 3 x 5'), box(9, 'Box 5 x 10')])).length, 2, 'box sizes keep their numbers');
  assert.equal(keptFeeLines(markTwins([box(7, 'Box 3 x 5'), box(9, 'Box 3 x 5')])).length, 1);
  assert.equal(two({ ...v({ sourceDocumentId: 9 }), verdict: 'rejected', reason: 'wrong_price' }), 1, 'a rejected fee is no reprint');
  assert.equal(two(v({ sourceDocumentId: 9, feeName: 'Fee' })), 2, 'a name with no word that says which fee joins nothing');
  const maintenance = (doc: number) => v({ sourceDocumentId: doc, feeName: 'Maintenance Fee', quote: 'Maintenance Fee $15.00', amountUsd: 15 }, 'monthly_maintenance');
  assert.equal(keptFeeLines(markTwins([maintenance(7), maintenance(9)])).length, 2, 'every account prints its own maintenance fee: only a recorded account joins those');
});

test('should_keep_the_same_reprint_whatever_order_documents_finished_in', () => {
  const a = v({ sourceDocumentId: 3 }), b = v({ sourceDocumentId: 5 }), c = v({ sourceDocumentId: 4, audience: 'unknown' });
  assert.deepEqual(reprintsOf([b, a, c], (x) => x), [1, null, 1]);
  assert.deepEqual(reprintsOf([c, b, a], (x) => x), [2, 2, null]);
});

test('should_keep_the_row_that_prints_the_fee_name_and_price_over_a_sentence_about_it', () => {
  const sentence = v({ sourceDocumentId: 3, feeName: 'Overdraft Transfer', quote: 'Fee of only $30.00 for each transfer (free with one account)' }, 'od_transfer');
  const row = v({ sourceDocumentId: 9, feeName: 'Overdraft Transfer Fee', quote: 'Overdraft Transfer Fee | $30.00' }, 'od_transfer');
  assert.deepEqual(markTwins([sentence, row]).map((x) => x.reason), ['twin', 'confirmed'], 'the fee table row is kept, not the lowest document');
  assert.deepEqual(markTwins([row, sentence]).map((x) => x.reason), ['confirmed', 'twin']);
});

test('should_never_hold_two_rows_of_one_document_in_a_group', () => {
  const rows = [v({ sourceDocumentId: 3 }), v({ sourceDocumentId: 5 }), v({ sourceDocumentId: 5, quote: 'Stop payment, each $30.00' })];
  assert.deepEqual(reprintsOf(rows, (x) => x), [null, 0, null], 'the second row of document 5 starts a group of its own');
});

test('should_tell_the_model_about_thresholds_neighbouring_cells_service_fees_and_correct_lookalikes', () => {
  assert.match(SYSTEM_PROMPT, /A figure the\s+fee depends on is not its price/);
  assert.match(SYSTEM_PROMPT, /each price belongs to the name just\s+before it/);
  assert.match(SYSTEM_PROMPT, /Never reject a fee for looking like\s+another fee/);
  assert.match(SYSTEM_PROMPT, /privately owned ATM\) is not a deposit account's monthly_maintenance/);
});

// Repeats in one document: a consumer row and a business row of one fee are one fee ("both").

test('should_join_a_consumer_and_a_business_row_of_one_fee_in_one_document', () => {
  const consumer = v({ feeName: 'Consumer Non-Sufficient Funds (NSF), return or paid', quote: 'Consumer Non-Sufficient Funds (NSF), return or paid $30.00' }, 'nsf');
  const business = v({ feeName: 'Business Non-Sufficient Funds (NSF), return or paid', quote: 'Business Non-Sufficient Funds (NSF), return or paid $30.00', audience: 'business' }, 'nsf');
  const marked = markTwins([consumer, business]);
  assert.deepEqual(marked.map((x) => x.reason), ['confirmed', 'twin']);
  assert.match(marked[1].note, /for consumers and again for business/);
  assert.deepEqual(markTwins([business, consumer]).map((x) => x.reason), ['twin', 'confirmed'], 'whatever order they came in');
  const box = (feeName: string, audience: string) => v({ feeName, quote: `${feeName} $25.00`, amountUsd: 25, audience }, 'safe_deposit_box');
  assert.equal(keptFeeLines(markTwins([box('Safe Deposit Box - Key Replacement', 'consumer'), box('Safe Deposit Box Key Replacement', 'business')])).length, 1);
});

test('should_never_join_rows_of_one_document_that_may_be_two_fees', () => {
  const two = (a: Partial<FeeRecord>, b: Partial<FeeRecord>, family = 'nsf') => keptFeeLines(markTwins([v(a, family), v(b, family)])).length;
  const c = { feeName: 'NSF Fee', quote: 'NSF Fee $30.00' }, b = { ...c, audience: 'business' };
  assert.equal(two(c, { ...c, quote: 'NSF Fee, each $30.00' }), 2, 'one audience: may be two headings');
  assert.equal(two(c, { ...b, sourceDocumentId: 9 }), 2, 'another document: the reprint rule decides');
  assert.equal(two(c, { ...b, amountUsd: 35, quote: 'NSF Fee $35.00' }), 2, 'another price');
  assert.equal(two(c, { ...b, unit: 'per_day' }), 2, 'another unit');
  assert.equal(two(c, { ...b, feeName: 'NSF Fee Returned', quote: 'NSF Fee Returned $30.00' }), 2, 'another word in the name');
  assert.equal(two(c, { ...b, product: 'Business Checking' }), 2, 'a product on one row only');
  assert.equal(two({ ...c, product: 'Checking' }, { ...b, product: 'Checking' }, 'monthly_maintenance'), 2, 'an account fee');
  const varies = { priceKind: 'varies' as const, amountUsd: null };
  assert.equal(two({ ...c, ...varies, feeName: 'Research', conditions: '$25 per hour' }, { ...b, ...varies, feeName: 'Business Research', conditions: '$40 per hour' }, 'research_copy'), 2, 'a price that varies');
  assert.equal(two(c, { ...b, conditions: 'per item over 20' }), 2, 'other conditions');
  assert.equal(two({ ...c, feeName: 'Box Size A', quote: 'Box Size A $30.00' }, { ...b, feeName: 'Business Box Size B', quote: 'Box Size B $30.00' }, 'safe_deposit_box'), 2, 'a letter names the box');
  assert.equal(two({ ...c, feeName: 'Personal Checks', quote: 'Personal Checks $30.00' }, { ...b, feeName: 'Business Checks', quote: 'Business Checks $30.00' }, 'counter_check'), 2, 'the audience word names the product');
  assert.equal(two({ ...c, feeName: 'Personal Debit Card Replacement', quote: 'Personal Debit Card Replacement $30.00' }, { ...b, feeName: 'Commercial Debit Card Replacement', quote: 'Commercial Debit Card Replacement $30.00' }, 'card_replacement'), 2);
});

test('should_not_join_a_business_row_that_has_its_own_tiers', () => {
  const od = (audience: string, amountUsd: number, conditions: string | null = null) =>
    v({ feeName: 'Overdraft Fee', quote: `Overdraft Fee $${amountUsd}.00`, amountUsd, audience, conditions }, 'overdraft');
  const out = markTwins([od('consumer', 30), od('business', 30), od('business', 36)]);
  assert.equal(keptFeeLines(out).length, 3);
});
