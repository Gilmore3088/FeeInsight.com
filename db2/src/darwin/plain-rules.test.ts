import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FeeRecord } from '../fees/record.ts';
import { markTwins, type Verdict } from './check.ts';
import { allowanceWords, notAFeeName } from './plain-rules.ts';
import { HELD_FLAGS } from '../hamilton/rule.ts';

const T0 = '2026-11-30T00:00:00Z';
const v = (over: Partial<FeeRecord>, family = 'counter_check'): Verdict => ({
  family, verdict: 'kept', reason: 'confirmed', note: '', correction: null,
  record: {
    institutionId: 100, sourceDocumentId: 7, page: null, quote: 'Temporary Checks $4 per sheet', feeName: 'Temporary Checks',
    category: null, priceKind: 'flat', amountUsd: 4, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null,
    product: null, audience: 'consumer', documentDate: null, readAt: T0, runId: 'k', status: 'checked', withdrawalReason: null,
    quoteCheckedAt: T0, quoteCheckVersion: 'quote-check-5', ...over,
  },
});
const free = (feeName: string, quote: string) => v({ feeName, quote, priceKind: 'free', amountUsd: null });

test('should_call_a_price_a_percentage_or_a_sentence_tail_not_a_fee_name', () => {
  for (const n of ['$10.01 - $20.00', '$0 - $10.00', '2% of the transaction amount in US dollars', 'withdrawal, or other electronic means)']) {
    assert.equal(notAFeeName(n), true, n);
  }
  for (const n of ['Stop Payment', 'Wire Transfers Outgoing', 'Overdraft Fee (per item)', 'ATM (non-network)', '3 x 5 Safe Deposit Box']) {
    assert.equal(notAFeeName(n), false, n);
  }
});

test('should_flag_a_kept_fee_named_by_a_price_as_not_a_fee_name_so_hamilton_holds_it', () => {
  const marked = markTwins([v({ feeName: '$10.01 - $20.00', quote: '$10.01 - $20.00: $10.00 fee', amountUsd: 10 }, 'overdraft'), v({})]);
  assert.deepEqual(marked.map((x) => [x.verdict, x.reason]), [['kept', 'not_a_fee_name'], ['kept', 'confirmed']]);
  assert.ok(HELD_FLAGS.includes('not_a_fee_name'), 'Hamilton holds it: kept, never published until a person names it');
  assert.equal(marked.length, 2, 'fees in equal fees out');
});

test('should_reject_a_free_allowance_of_a_fee_the_same_document_prices', () => {
  const marked = markTwins([v({}), free('Temporary Checks Starter set', 'Temporary Checks $4 per sheet, Starter set free')]);
  assert.deepEqual(marked.map((x) => [x.verdict, x.reason]), [['kept', 'confirmed'], ['rejected', 'free_allowance']]);
  assert.match(marked[1].note, /free uses of "Temporary Checks"/);
});

test('should_keep_a_free_allowance_when_no_priced_fee_of_its_family_is_in_the_same_document', () => {
  const otherDoc = markTwins([v({ sourceDocumentId: 9 }), free('First set of temporary checks', 'First set of temporary checks Free')]);
  assert.equal(otherDoc[1].verdict, 'kept');
  const otherFamily = markTwins([v({}, 'stop_payment'), free('First set of temporary checks', 'First set of temporary checks Free')]);
  assert.equal(otherFamily[1].verdict, 'kept');
});

test('should_keep_a_free_service_that_is_not_worded_as_an_allowance', () => {
  assert.equal(allowanceWords('Counter checks', 'Counter checks Free'), false);
  assert.equal(allowanceWords('ACH transfer', 'Free ACH transfers up to $20,000 a day'), false, 'a limit, not an allowance');
  assert.equal(allowanceWords('Cashier\'s Checks', 'Cashier\'s Checks, two per month ($500 minimum)Free'), true);
  assert.equal(allowanceWords('Coin Counter Fee', 'Coin Counter Fee per use – Up to $100 in coin $0.00'), true);
  const marked = markTwins([v({}), free('Counter checks', 'Counter checks Free')]);
  assert.equal(marked[1].verdict, 'kept');
});

test('should_keep_a_free_allowance_when_the_priced_fee_is_for_another_product', () => {
  const marked = markTwins([v({ product: 'Premier Checking' }, 'monthly_maintenance'),
    v({ feeName: 'Monthly fee', quote: 'Basic Checking: monthly fee waived the first year', priceKind: 'free', amountUsd: null, product: 'Basic Checking' }, 'monthly_maintenance')]);
  assert.equal(marked[1].verdict, 'kept');
});
