import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StandardPage, StandardSource } from '../rosetta/convert.ts';
import { score } from '../deming/score.ts';
import { validateFee, toFeeLine, PRICE_KINDS, UNITS, AUDIENCES, STATUSES, type FeeRecord } from './record.ts';
import { checkFee, figuresIn, QUOTE_CHECK_VERSION } from './quote-check.ts';
import { nextStatus, canGoLive, applyCheck, withdraw } from './publish.ts';
import { accountFeeKey, sameAudience, twinsOf } from './twins.ts';

// Small made-up fixtures only. No real institution, document or fee.
const page = (n: number | null, text: string, more: Partial<StandardPage> = {}): StandardPage =>
  ({ page: n, method: n == null ? 'html_visible' : 'pdf_text', text, needsImageReading: false, ...more });
const source = (pages: StandardPage[], id = 7): StandardSource => ({
  sourceDocumentId: id, format: pages[0]?.page == null ? 'web_page' : 'text_pdf', fileSha256: 'x',
  converterVersion: 'test', pages, needsImageReading: pages.some((p) => p.needsImageReading), textChars: 0,
});
const fee = (over: Partial<FeeRecord> = {}): FeeRecord => ({
  institutionId: 1, sourceDocumentId: 7, page: 1, quote: 'Stop payment order $30.00 each', feeName: 'Stop payment order',
  category: null, priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null, unit: 'per_item',
  conditions: null, product: null, audience: 'consumer', documentDate: null, readAt: '2026-11-12T10:00:00Z',
  runId: 'run-1', status: 'read', withdrawalReason: null, quoteCheckedAt: null, quoteCheckVersion: null, ...over,
});
/** One fee whose quote is the only line on page 1 of its document. */
const check = (over: Partial<FeeRecord>, text?: string) => {
  const r = fee(over);
  return checkFee(r, source([page(1, text ?? r.quote)]));
};
const says = (problems: string[], part: string) => problems.some((p) => p.includes(part));

// ---------- the record ----------

test('validateFee: a complete record has no problems', () => {
  assert.deepEqual(validateFee(fee()), []);
});

test('validateFee: institution, document, quote, fee name, read time and run are required', () => {
  const p = validateFee(fee({ institutionId: 0, sourceDocumentId: null as any, quote: '  ', feeName: '', readAt: 'soon', runId: '' }));
  assert.equal(p.length, 6);
  assert.ok(says(p, 'no document, no fee'));
});

test('validateFee: price kind, unit, audience and status come from their lists', () => {
  const p = validateFee(fee({ priceKind: 'tiered' as any, unit: 'per_week' as any, audience: 'student' as any, status: 'draft' as any }));
  assert.equal(p.length, 4);
});

test('validateFee: each price kind needs its own numbers', () => {
  assert.ok(says(validateFee(fee({ amountUsd: null })), 'a flat fee needs an amount'));
  assert.ok(says(validateFee(fee({ priceKind: 'range', amountUsd: 5, amountMaxUsd: null })), 'a range needs'));
  assert.ok(says(validateFee(fee({ priceKind: 'range', amountUsd: 20, amountMaxUsd: 5 })), 'below the lowest'));
  assert.ok(says(validateFee(fee({ priceKind: 'rate', amountUsd: null })), 'a rate needs a percent'));
  assert.ok(says(validateFee(fee({ priceKind: 'free', amountUsd: 5 })), 'free fee cannot'));
  assert.deepEqual(validateFee(fee({ priceKind: 'free', amountUsd: 0 })), []);
  assert.deepEqual(validateFee(fee({ priceKind: 'free', amountUsd: null })), []);
  assert.deepEqual(validateFee(fee({ priceKind: 'varies', amountUsd: null })), []);
  assert.ok(says(validateFee(fee({ amountUsd: -1 })), 'zero or more'));
});

test('validateFee: a percent fee is never mixed with dollar fees', () => {
  assert.ok(says(validateFee(fee({ priceKind: 'rate', ratePct: 3, amountUsd: 10 })), 'cannot also hold a dollar amount'));
  assert.ok(says(validateFee(fee({ priceKind: 'flat', amountUsd: 10, ratePct: 3 })), 'only a rate can hold a percent'));
  assert.deepEqual(validateFee(fee({ priceKind: 'rate', ratePct: 3, amountUsd: null })), []);
});

test('validateFee: category may be empty (not yet sorted) but not blank text', () => {
  assert.deepEqual(validateFee(fee({ category: null })), []);
  assert.equal(validateFee(fee({ category: ' ' })).length, 1);
});

test('validateFee: withdrawn without a reason is refused', () => {
  assert.ok(says(validateFee(fee({ status: 'withdrawn' })), 'needs a reason'));
  assert.ok(says(validateFee(fee({ status: 'withdrawn', withdrawalReason: '   ' })), 'needs a reason'));
  assert.deepEqual(validateFee(fee({ status: 'withdrawn', withdrawalReason: 'the bank removed the fee' })), []);
});

test('validateFee: checked and live need a passed quote check, with time and version together', () => {
  assert.ok(says(validateFee(fee({ status: 'checked' })), 'before it has passed the quote check'));
  assert.ok(says(validateFee(fee({ status: 'live' })), 'before it has passed the quote check'));
  assert.ok(says(validateFee(fee({ quoteCheckedAt: '2026-11-12T10:00:00Z' })), 'set together'));
});

test('toFeeLine gives the scorer the same fields, and a fee scores against itself', () => {
  const r = fee({ product: 'Basic checking' });
  assert.deepEqual(toFeeLine(r), {
    institutionId: 1, feeName: 'Stop payment order', quote: 'Stop payment order $30.00 each', priceKind: 'flat',
    amountUsd: 30, amountMaxUsd: null, ratePct: null, unit: 'per_item', product: 'Basic checking', audience: 'consumer',
  });
  const s = score([toFeeLine(r)], [toFeeLine(r)]).total;
  assert.deepEqual([s.matched, s.unitMismatches, s.audienceMixUps], [1, 0, 0]);
});

// ---------- reading figures ----------

test('figuresIn: what counts as a dollar figure', () => {
  assert.deepEqual(figuresIn('$30 or $30.00 or 30.00 or $1,500 or $1,500.00 or 1,500.00').money, [30, 30, 30, 1500, 1500, 1500]);
  assert.deepEqual(figuresIn('$ 12 and $.50 and 25¢ and 75 cents').money, [12, 0.5, 0.25, 0.75]);
  assert.deepEqual(figuresIn('Fee is $30.00. Then $20, then done.').money, [30, 20]);
});

test('figuresIn: a bare whole number, a percent and a broken number are not dollars', () => {
  assert.deepEqual(figuresIn('30 days, 300 items, 1,500 pages, 30%, 30.5, form A4.00').money, []);
  assert.deepEqual(figuresIn('$1,50 and $10,20,30 and 1.500.00').money, []);
  assert.deepEqual(figuresIn('$1.500').money, [1.5]);
});

test('figuresIn: percents', () => {
  assert.deepEqual(figuresIn('1.5% or 1.50 % or 1.5 percent or 3 Percent').percents, [1.5, 1.5, 1.5, 3]);
  assert.deepEqual(figuresIn('$3.00 and 3 items').percents, []);
});

// ---------- the quote check ----------

test('checkFee passes a plain flat fee and reports the page', () => {
  const r = checkFee(fee({ page: 2 }), source([page(1, 'Schedule of fees'), page(2, 'Fee            Amount\nStop payment order     $30.00 each')]));
  assert.deepEqual(r, { ok: true, problems: [], page: 2 });
});

test('checkFee: an invalid record fails even when the quote is right', () => {
  const r = check({ runId: '' });
  assert.equal(r.ok, false);
  assert.ok(says(r.problems, 'the run that read the fee is missing'));
});

test('checkFee: a quote that is not in the text fails', () => {
  const r = check({}, 'Stop payment order $35.00 each');
  assert.equal(r.ok, false);
  assert.equal(r.page, null);
  assert.ok(says(r.problems, 'not in the stored text'));
});

test('checkFee: text from another document fails', () => {
  const r = checkFee(fee(), source([page(1, fee().quote)], 8));
  assert.ok(says(r.problems, 'not the text of the fee\'s source document'));
});

test('checkFee: a quote found only on a different page than claimed fails, and says where it is', () => {
  const r = checkFee(fee({ page: 1 }), source([page(1, 'Cover page of the schedule'), page(2, 'x'), page(3, fee().quote)]));
  assert.equal(r.ok, false);
  assert.equal(r.page, 3);
  assert.ok(says(r.problems, 'not on page 1; it was found on page 3'));
});

test('checkFee: a quote on two pages passes for either claimed page', () => {
  const src = source([page(1, fee().quote), page(2, fee().quote)]);
  assert.equal(checkFee(fee({ page: 2 }), src).page, 2);
  assert.equal(checkFee(fee({ page: 2 }), src).ok, true);
});

test('checkFee: a quote is never matched across two pages', () => {
  const r = checkFee(fee(), source([page(1, 'Stop payment order'), page(2, '$30.00 each')]));
  assert.equal(r.ok, false);
});

test('checkFee: a web page has no page, so the fee must claim none', () => {
  const web = source([page(null, fee().quote)]);
  assert.deepEqual(checkFee(fee({ page: null }), web), { ok: true, problems: [], page: null });
  assert.equal(checkFee(fee({ page: 1 }), web).ok, false);
  assert.equal(checkFee(fee({ page: null }), source([page(1, fee().quote)])).ok, false);
});

test('checkFee: the quote may be found in the second reading of a PDF page', () => {
  const r = checkFee(fee(), source([page(1, 'Stop payment order      Wire      $30.00 each', { altText: 'Stop payment order $30.00 each\nWire' })]));
  assert.equal(r.ok, true);
});

test('checkFee: text on a page marked for image reading is not trusted', () => {
  for (const method of ['pdf_text', 'none'] as const) {
    const r = checkFee(fee(), source([page(1, fee().quote, { needsImageReading: true, method })]));
    assert.equal(r.ok, false);
    assert.ok(says(r.problems, 'marked for image reading'));
  }
  const later = checkFee(fee(), source([page(1, fee().quote, { needsImageReading: true, method: 'image_read' as any })]));
  assert.equal(later.ok, true);
});

test('checkFee: a marked page elsewhere in the document does not fail a fee on a good page', () => {
  const r = checkFee(fee({ page: 2 }), source([page(1, '', { needsImageReading: true, method: 'none' }), page(2, fee().quote)]));
  assert.equal(r.ok, true);
});

test('checkFee: the amount must be a dollar figure in the quote, not part of another number', () => {
  for (const quote of ['Stop payment order $300', 'Stop payment order $130.00', 'Stop payment order 30% of item', 'Stop payment order $30.50',
    'Stop payment order $3,000', 'Stop payment order 1300.00']) {
    const r = check({ quote });
    assert.equal(r.ok, false, quote);
    assert.ok(says(r.problems, '$30.00 is not in the quote'), quote);
  }
});

test('checkFee: "30 days" is not a price of $30', () => {
  const r = check({ quote: 'Stop payment order, valid for 30 days', feeName: 'Stop payment order' });
  assert.equal(r.ok, false);
  assert.equal(check({ quote: 'Stop payment order, valid for 30 days: $30' }).ok, true);
});

test('checkFee: every accepted way of writing the amount', () => {
  for (const quote of ['Stop payment order $30', 'Stop payment order $30.00', 'Stop payment order 30.00', 'Stop payment order: $30.']) {
    assert.equal(check({ quote }).ok, true, quote);
  }
  for (const quote of ['Wire, outgoing $1,500', 'Wire, outgoing $1,500.00', 'Wire, outgoing 1,500.00', 'Wire, outgoing $1500']) {
    assert.equal(check({ quote, feeName: 'Outgoing wire', amountUsd: 1500 }).ok, true, quote);
  }
  assert.equal(check({ quote: 'Photocopies 25¢ per page', feeName: 'Photocopies', amountUsd: 0.25 }).ok, true);
});

test('checkFee: "$1.500" is 1.5, not 1,500', () => {
  assert.equal(check({ quote: 'Wire, outgoing $1.500', feeName: 'Outgoing wire', amountUsd: 1500 }).ok, false);
  assert.equal(check({ quote: 'Wire, outgoing $1.500', feeName: 'Outgoing wire', amountUsd: 1.5 }).ok, true);
  assert.equal(check({ quote: 'Wire, outgoing $1,50', feeName: 'Outgoing wire', amountUsd: 150 }).ok, false);
});

test('checkFee: a range needs both ends in the quote', () => {
  const range = { priceKind: 'range' as const, feeName: 'Safe deposit box', unit: 'per_year' as const };
  assert.equal(check({ ...range, quote: 'Safe deposit box $25 to $150 a year', amountUsd: 25, amountMaxUsd: 150 }).ok, true);
  const r = check({ ...range, quote: 'Safe deposit box from $150 a year', amountUsd: 25, amountMaxUsd: 150 });
  assert.ok(says(r.problems, 'the lowest amount $25.00'));
  assert.ok(says(check({ ...range, quote: 'Safe deposit box from $25 a year', amountUsd: 25, amountMaxUsd: 150 }).problems, 'the highest amount $150.00'));
});

test('checkFee: "up to $20" is a range from 0, and the 0 need not be printed', () => {
  const upTo = { priceKind: 'range' as const, feeName: 'Research', amountUsd: 0, amountMaxUsd: 20 };
  assert.equal(check({ ...upTo, quote: 'Research: up to $20 per request' }).ok, true);
  assert.equal(check({ ...upTo, quote: 'Research: $20 per request', conditions: 'Up to the amount shown' }).ok, true);
  assert.equal(check({ ...upTo, quote: 'Research: $20 per request' }).ok, false); // nothing says "up to"
  assert.equal(check({ ...upTo, quote: 'Research: up to 20 requests' }).ok, false); // the 20 must still be dollars
  assert.equal(check({ ...upTo, amountUsd: 5, quote: 'Research: up to $20 per request' }).ok, false); // a stated low end must be found
});

test('checkFee: a rate needs its percent in the quote, however it is written', () => {
  const rate = { priceKind: 'rate' as const, feeName: 'Foreign transaction', amountUsd: null, ratePct: 1.5 };
  for (const quote of ['Foreign transaction 1.5%', 'Foreign transaction 1.50 % of amount', 'Foreign transaction: 1.5 percent']) {
    assert.equal(check({ ...rate, quote }).ok, true, quote);
  }
  for (const quote of ['Foreign transaction 11.5%', 'Foreign transaction 1.55%', 'Foreign transaction 0.5%']) {
    assert.equal(check({ ...rate, quote }).ok, false, quote);
  }
});

test('checkFee: a percent and a dollar amount do not stand in for each other', () => {
  const dollars = check({ priceKind: 'rate', feeName: 'Foreign transaction', amountUsd: null, ratePct: 3, quote: 'Foreign transaction $3.00' });
  assert.ok(says(dollars.problems, 'not in the quote as a percent figure'));
  const percent = check({ feeName: 'Foreign transaction', amountUsd: 3, quote: 'Foreign transaction 3% of the amount' });
  assert.ok(says(percent.problems, 'not in the quote as a dollar figure'));
  assert.equal(check({ priceKind: 'rate', feeName: 'Cash advance', amountUsd: null, ratePct: 3, quote: 'Cash advance 3% of the advance, $10 minimum', conditions: '$10 minimum' }).ok, true);
});

test('checkFee: a free fee needs words that say free', () => {
  const free = { priceKind: 'free' as const, feeName: 'Online statements', amountUsd: 0 };
  for (const said of ['Free', 'no charge', 'No Fee', 'N/C', 'waived', 'Included', 'complimentary', '$0', '$0.00', 'None']) {
    assert.equal(check({ ...free, quote: `Online statements ${said}` }).ok, true, said);
  }
  for (const said of ['$0.50', '$5.00', 'freedom plan', 'nonetheless charged', '$05']) {
    assert.equal(check({ ...free, quote: `Online statements ${said}` }).ok, false, said);
  }
  assert.equal(check({ ...free, amountUsd: null, quote: 'Online statements free' }).ok, true);
});

test('should_accept_a_no_named_fee_line_or_cell_as_a_free_price (quote-check-5)', () => {
  const free = (feeName: string, quote: string) => check({ priceKind: 'free', amountUsd: 0, feeName, quote }).ok;
  assert.equal(free('Monthly maintenance fee', 'No Maintenance Fee'), true);
  assert.equal(free('Monthly service charge', 'NO MONTHLY SERVICE CHARGE'), true);
  assert.equal(free('Maintenance Fee', 'Maintenance Fee: No maintenance fee'), true);
  assert.equal(free('Monthly fees', 'no monthly fees'), true);
  assert.equal(free('Monthly fees', 'Monthly fees\nno monthly fees.'), true);
  assert.equal(free('Monthly maintenance fee', 'Monthly maintenance | No maintenance fee'), true);
  assert.equal(free('Monthly Maintenance Fee', 'Monthly Maintenance Fee | No maintenance fee.'), true);
  assert.equal(free('Foreign ATM fee', 'No foreign ATM fee'), true);
  assert.equal(QUOTE_CHECK_VERSION, 'quote-check-5');
});

test('should_not_accept_conditions_prices_or_other_fees_as_a_no_named_fee_free_price', () => {
  const free = (feeName: string, quote: string) => check({ priceKind: 'free', amountUsd: 0, feeName, quote }).ok;
  // Each was accepted by the first draft of this rule (review of #3065).
  const cases: [string, string][] = [
    ['Overdraft fee', 'No Overdraft Fee under $5'],
    ['ATM fee', 'No ATM fee at our ATMs; $2.00 at others'],
    ['Monthly service charge', 'No monthly service charge for students'],
    ['ATM fee', 'No ATM fee refunds'],
    ['Monthly Maintenance Fee', 'Monthly Maintenance Fee $10 - No hidden fees'],
    ['Overdraft fee', 'No monthly fee. Overdraft fee $35'],
    ['Overdraft fee', 'No overdraft fee on items of $5 or less'],
    ['ATM fee', 'No ATM fee for first 4 transactions'],
    ['Monthly fee', 'No monthly fee for 12 months'],
    ['Monthly fee', 'No monthly fee; $5 thereafter'],
    ['Monthly fee', 'No monthly fee; otherwise $10'],
    ['Monthly fee', 'No monthly fee - otherwise $10'],
    ['Monthly fee', 'No monthly fee, then $5'],
    ['Paper statement fee', 'No paper statement fee for members 65 and older'],
    ['Monthly fee', 'No monthly fee via eStatements'],
    ['Monthly fee', 'No monthly fee (with direct deposit)'],
    ['Transfer fee', 'No transfer fee between your accounts'],
    ['Foreign transaction fee', 'No foreign transaction fee outside the US'],
    ['Overdraft fee', 'No overdraft fees on ACH'],
    ['Monthly fee', 'No monthly fee*'],
    ['ATM fee', 'No ATM fee reimbursement'],
    ['Monthly fee', 'No monthly fee waiver is available'],
    ['Overdraft', 'No overdraft fee. Returned item fee $30'],
    ['Monthly maintenance fee', 'No monthly maintenance fee if you maintain $500'],
    ['Monthly maintenance charge', 'No monthly maintenance charge with a $100 minimum balance'],
    ['Monthly maintenance fee', 'We no longer charge a monthly maintenance fee'],
    ['Monthly Maintenance Fee', 'Monthly Maintenance Fee NOPE'],
    ['Monthly Maintenance Fee', 'Monthly Maintenance Fee NEVER'],
    ['Wire fee', 'Wire transfer\nNo monthly fee'], // a "no ... fee" cell for another fee
    // Accepted by the second draft: a condition in the next cell or line (re-review of #3065).
    ['Monthly fee', 'No monthly fee: first 12 months'],
    ['Monthly fee', 'No monthly fee\nfor students'],
    ['Monthly fee', 'No monthly fee\nwith eStatements'],
    ['ATM fee', 'No ATM fee\nat CU-owned ATMs'],
    ['Monthly fee', 'No monthly fee | Students only'],
    ['Monthly fee', 'No monthly fee\nfor the first year'],
    ['Monthly fee', 'No monthly fee\nwhen you enroll in eStatements'],
    ['Monthly fee', 'No Monthly Fee:\nwith direct deposit of 500 or more'],
    ['Monthly fee', 'No monthly fee\nexcept for business accounts'],
    ['Foreign ATM fee', 'No ATM fee'], // names only part of the fee
    ['ATM fee', 'No foreign ATM fee'], // names another fee
    ['Maintenance fee', 'Maintenance fee | Checking | No maintenance fee'], // two label cells
    ['Monthly fees', 'Basic Checking\nno monthly fees.'], // a product name is not a label of the fee
  ];
  for (const [feeName, quote] of cases) assert.equal(free(feeName, quote), false, quote);
});

test('checkFee: a fee that varies needs no amount but a real quote', () => {
  const varies = { priceKind: 'varies' as const, amountUsd: null, feeName: 'Collections' };
  assert.equal(check({ ...varies, quote: 'Collections: at cost' }).ok, true);
  assert.ok(says(check({ ...varies, quote: 'Collections' }).problems, 'at least two words'));
  assert.equal(check({ ...varies, amountUsd: 12, quote: 'Collections: at cost' }).ok, false); // a stored number must be in the quote
});

test('checkFee: the quote must name the fee, not just hold its number', () => {
  const r = check({ feeName: 'Stop payment order', quote: 'Cashier\'s check $30.00 each' });
  assert.deepEqual(r.problems, ['no word of the fee name is in the quote']);
  assert.equal(check({ feeName: 'STOP PAYMENT', quote: 'stop payments $30.00' }).ok, true); // case does not matter
  assert.equal(check({ feeName: 'Overdraft fee', quote: 'Returned item fee $30.00' }).ok, false); // "fee" alone names nothing
  assert.equal(check({ feeName: 'Fee', quote: 'Fee $30.00' }).ok, true); // nothing else to go on
  assert.equal(check({ feeName: 'PO', quote: 'PO $30.00' }).ok, true);
  assert.equal(check({ feeName: 'PO', quote: 'Box rental $30.00' }).ok, false);
});

// ---------- the publish rule ----------

const pass = { ok: true, problems: [], page: 1 };
const fail = { ok: false, problems: ['the quote is not in the stored text of the document'], page: null };
const checked = () => applyCheck(fee(), pass, new Date('2026-11-12T12:00:00Z'));

test('nextStatus: read becomes checked only when the check passes', () => {
  assert.equal(nextStatus(fee(), pass).status, 'checked');
  assert.equal(nextStatus(fee(), fail).status, 'read');
});

test('applyCheck stamps the time and version of a passed check', () => {
  const r = checked();
  assert.deepEqual([r.status, r.quoteCheckedAt, r.quoteCheckVersion], ['checked', '2026-11-12T12:00:00.000Z', QUOTE_CHECK_VERSION]);
  assert.deepEqual(validateFee(r), []);
  assert.equal(applyCheck(fee(), fail, new Date()).quoteCheckedAt, null);
});

test('canGoLive: only a checked fee whose passed check is the current version', () => {
  assert.equal(canGoLive(checked()), true);
  assert.equal(canGoLive(fee()), false);
  assert.equal(canGoLive({ ...checked(), quoteCheckVersion: 'quote-check-0' }), false);
  assert.equal(canGoLive({ ...checked(), quoteCheckedAt: null, quoteCheckVersion: null }), false);
  assert.equal(canGoLive({ ...checked(), feeName: '' }), false);
});

test('nextStatus: a fee cannot jump from read to live', () => {
  assert.equal(nextStatus(fee(), pass).status, 'checked');
  assert.equal(nextStatus({ ...fee(), quoteCheckedAt: '2026-11-12T12:00:00Z', quoteCheckVersion: QUOTE_CHECK_VERSION }, pass).status, 'checked');
});

test('nextStatus: checked becomes live on a second pass, goes back to read on a fail', () => {
  assert.equal(nextStatus(checked(), pass).status, 'live');
  assert.equal(nextStatus(checked(), fail).status, 'read');
  const back = applyCheck(checked(), fail, new Date());
  assert.deepEqual([back.status, back.quoteCheckedAt, back.quoteCheckVersion], ['read', null, null]);
  assert.equal(nextStatus({ ...checked(), quoteCheckVersion: 'quote-check-0' }, pass).status, 'checked'); // old check: checked again first
});

test('nextStatus: a live fee that fails the check is withdrawn with the reason', () => {
  const live = applyCheck(checked(), pass, new Date());
  assert.equal(live.status, 'live');
  assert.equal(nextStatus(live, pass).status, 'live');
  const gone = applyCheck(live, fail, new Date());
  assert.equal(gone.status, 'withdrawn');
  assert.equal(gone.withdrawalReason, 'quote check failed: the quote is not in the stored text of the document');
  assert.deepEqual(validateFee(gone), []);
});

test('withdraw: from any status, always with a reason, and it is final', () => {
  assert.throws(() => withdraw(fee(), '  '), /needs a reason/);
  for (const r of [fee(), checked(), applyCheck(checked(), pass, new Date())]) {
    const gone = withdraw(r, 'the bank removed the fee');
    assert.equal(gone.status, 'withdrawn');
    assert.deepEqual(validateFee(gone), []);
    assert.deepEqual(nextStatus(gone, pass), { status: 'withdrawn', withdrawalReason: 'the bank removed the fee' });
    assert.equal(applyCheck(gone, pass, new Date()), gone);
  }
});

// ---------- the migration ----------

test('0004_fees.sql carries the same lists and rules as the code', () => {
  const sql = readFileSync(join(import.meta.dirname, '..', '..', 'supabase', 'migrations', '0004_fees.sql'), 'utf8');
  for (const list of [PRICE_KINDS, UNITS, AUDIENCES, STATUSES]) {
    for (const word of list) assert.ok(sql.includes(`'${word}'`), word);
  }
  assert.match(sql, /fees are withdrawn, never deleted/);
  assert.match(sql, /before delete on public\.fees/);
  assert.match(sql, /enable row level security/);
  assert.doesNotMatch(sql, /create policy/);
  const columns = [...sql.matchAll(/^  ([a-z_]+)\s+(?:bigint|int|text|numeric|timestamptz)/gm)].map((m) => m[1]);
  assert.equal(columns.length, 23);
  for (const c of columns) assert.ok(sql.includes(`comment on column public.fees.${c} is`), `no comment on ${c}`);
});

test('leader dots are a gap before a price, not part of the number (quote-check-2)', () => {
  assert.deepEqual(figuresIn('Coin counting, non-members........7%').percents, [7]);
  assert.deepEqual(figuresIn('Foreign transaction fee . . . . 1%').percents, [1]);
  assert.deepEqual(figuresIn('Stop payment.....30.00').money, [30]);
  assert.deepEqual(figuresIn('Cash-back fee.......1% ($1.00 minimum)'), { money: [1], percents: [1] });
  // A single point is still a decimal point, and "1.5%" is still one and a half percent.
  assert.deepEqual(figuresIn('Rate 1.5% per item').percents, [1.5]);
  assert.deepEqual(figuresIn('$.50 per page').money, [0.5]);
  // A doubled point between digits may be a mistyped decimal: it is never read as a gap, so no
  // wrong amount passes ("$1..50" is not $1, "1..5%" is not 5%).
  assert.deepEqual(figuresIn('$1..50 per item'), { money: [], percents: [] });
  assert.deepEqual(figuresIn('1..5% of the amount'), { money: [], percents: [] });
  assert.deepEqual(figuresIn('$2..00').money, []);
  // Three or more points after a digit too: the run may not be split partway.
  assert.deepEqual(figuresIn('1...5% of the amount'), { money: [], percents: [] });
  assert.deepEqual(figuresIn('$1...50 per item').money, []);
  assert.deepEqual(figuresIn('$2...00').money, []);
  assert.deepEqual(figuresIn('Item 2...30.00').money, []);
});

test('should_give_one_key_to_one_recorded_accounts_monthly_fee_at_one_price', () => {
  const onPage = fee({ quote: '$10.00 Monthly Maintenance Fee', feeName: 'Monthly Maintenance Fee', amountUsd: 10, product: 'Easy Checking' });
  const inTable = fee({ quote: 'Easy Checking Maintenance | $10.00 per month', feeName: 'Easy Checking Maintenance', amountUsd: 10, product: 'easy  checking' });
  const k = accountFeeKey('monthly_maintenance', onPage);
  assert.ok(k);
  assert.equal(accountFeeKey('monthly_maintenance', inTable), k, 'case and spacing of the account do not matter');
  assert.notEqual(accountFeeKey('monthly_maintenance', { ...inTable, amountUsd: 12 }), k, 'another price is another fee');
  assert.notEqual(accountFeeKey('monthly_maintenance', { ...inTable, product: 'Gold Checking' }), k, 'another account is another fee');
  assert.notEqual(accountFeeKey('monthly_maintenance', { ...inTable, institutionId: 2 }), k);
});

test('should_never_join_rows_with_no_recorded_account_or_outside_monthly_maintenance', () => {
  assert.equal(accountFeeKey('monthly_maintenance', fee({ product: null })), null);
  assert.equal(accountFeeKey('monthly_maintenance', fee({ product: '  ' })), null);
  assert.equal(accountFeeKey('nsf', fee({ product: 'Easy Checking' })), null, 'one account can carry two NSF or overdraft fees at one price');
  assert.equal(accountFeeKey(undefined, fee({ product: 'Easy Checking' })), null);
});

test('should_not_join_rows_that_name_different_audiences', () => {
  assert.equal(sameAudience(fee({ audience: 'consumer' }), fee({ audience: 'business' })), false);
  assert.equal(sameAudience(fee({ audience: 'consumer' }), fee({ audience: 'unknown' })), true);
  assert.equal(sameAudience(fee({ audience: 'business' }), fee({ audience: 'business' })), true);
});

test('should_keep_the_first_twin_in_document_order_whatever_order_rows_arrive_in', () => {
  const m = (doc: number, audience: any = 'consumer') => ({ family: 'monthly_maintenance', record: fee({ sourceDocumentId: doc, product: 'Easy Checking', audience }) });
  const rows = [m(9), m(3), m(5)];
  assert.deepEqual(twinsOf(rows, (r) => r), [1, null, 1], 'document 3 is kept');
  assert.deepEqual(twinsOf([rows[2], rows[0], rows[1]], (r) => r), [2, 2, null], 'the same row is kept in another order');
  assert.deepEqual(twinsOf([m(3, 'consumer'), m(4, 'business')], (r) => r), [null, null], 'a consumer and a business account fee are two fees');
  assert.deepEqual(twinsOf([m(3, 'unknown'), m(4, 'consumer'), m(5, 'business')], (r) => r), [null, 0, null],
    'unknown joins consumer; business clashes with the consumer row in that group, so it starts its own');
  assert.deepEqual(twinsOf([m(3, 'unknown'), m(4, 'consumer'), m(5, 'business'), m(6, 'business')], (r) => r), [null, 0, null, 2]);
  assert.deepEqual(twinsOf([m(3), null, m(4)], (r) => r), [null, null, 0], 'a row with no view is skipped');
});
