// Knox on every fee family: each family's definition is in the prompt, the line picker finds each
// family's lines, and a fee of each family passes the quote check and keeps its family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelClient, InMemoryLedger, type Transport } from '../model/wrapper.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { FAMILIES, FAMILY_DEFS, type Family } from '../fees/families.ts';
import { readDocument } from './read.ts';
import { excerpt, familiesIn, FAMILY_WORDS } from './tools.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
const ADD_NONE = JSON.stringify({ action: 'add', fees: [] });

/** One generic line per family, with the fee as Knox would hand it in. No bank's own words. */
const SAMPLES: Record<Family, { line: string; feeName: string; priceKind: string; amountUsd?: number; ratePct?: number }> = {
  overdraft: { line: 'Overdraft Fee (per item paid) $35.00', feeName: 'Overdraft Fee', priceKind: 'flat', amountUsd: 35 },
  nsf: { line: 'Returned Item Fee - NSF $34.00', feeName: 'Returned Item Fee - NSF', priceKind: 'flat', amountUsd: 34 },
  od_transfer: { line: 'Overdraft Transfer from Savings $10.00', feeName: 'Overdraft Transfer from Savings', priceKind: 'flat', amountUsd: 10 },
  monthly_maintenance: { line: 'Monthly Maintenance Fee $12.00', feeName: 'Monthly Maintenance Fee', priceKind: 'flat', amountUsd: 12 },
  minimum_balance: { line: 'Below Minimum Balance Fee $6.00', feeName: 'Below Minimum Balance Fee', priceKind: 'flat', amountUsd: 6 },
  dormant: { line: 'Inactive Account Fee $5.00 per month', feeName: 'Inactive Account Fee', priceKind: 'flat', amountUsd: 5 },
  early_closure: { line: 'Account Closed within 90 Days of Opening $25.00', feeName: 'Account Closed within 90 Days of Opening', priceKind: 'flat', amountUsd: 25 },
  paper_statement: { line: 'Paper Statement Fee $2.00 per month', feeName: 'Paper Statement Fee', priceKind: 'flat', amountUsd: 2 },
  stop_payment: { line: 'Stop Payment Order $30.00', feeName: 'Stop Payment Order', priceKind: 'flat', amountUsd: 30 },
  atm: { line: 'Non-Network ATM Withdrawal $2.50', feeName: 'Non-Network ATM Withdrawal', priceKind: 'flat', amountUsd: 2.5 },
  wire: { line: 'Outgoing Domestic Wire $28.00', feeName: 'Outgoing Domestic Wire', priceKind: 'flat', amountUsd: 28 },
  official_check: { line: "Cashier's Check $8.00 each", feeName: "Cashier's Check", priceKind: 'flat', amountUsd: 8 },
  counter_check: { line: 'Counter Checks (sheet of 4) $3.00', feeName: 'Counter Checks', priceKind: 'flat', amountUsd: 3 },
  card_replacement: { line: 'Debit Card Replacement $11.00', feeName: 'Debit Card Replacement', priceKind: 'flat', amountUsd: 11 },
  foreign_transaction: { line: 'Foreign Transaction Fee 1% of the transaction', feeName: 'Foreign Transaction Fee', priceKind: 'rate', ratePct: 1 },
  deposited_item_return: { line: 'Deposited Item Returned $12.00', feeName: 'Deposited Item Returned', priceKind: 'flat', amountUsd: 12 },
  research_copy: { line: 'Account Research $25.00 per hour', feeName: 'Account Research', priceKind: 'flat', amountUsd: 25 },
  safe_deposit_box: { line: '3 x 5 $40.00', feeName: '3 x 5', priceKind: 'flat', amountUsd: 40 },
  check_cashing: { line: 'Check Cashing (non-customer) $7.00', feeName: 'Check Cashing', priceKind: 'flat', amountUsd: 7 },
  legal_process: { line: 'Levy or Garnishment $100.00', feeName: 'Levy or Garnishment', priceKind: 'flat', amountUsd: 100 },
  notary: { line: 'Notary Service Free', feeName: 'Notary Service', priceKind: 'free' },
  bill_pay: { line: 'Bill Pay Service $4.95 per month', feeName: 'Bill Pay Service', priceKind: 'flat', amountUsd: 4.95 },
  coin_counting: { line: 'Coin Counting 5% of the total', feeName: 'Coin Counting', priceKind: 'rate', ratePct: 5 },
  ira: { line: 'IRA Transfer to Another Institution $25.00', feeName: 'IRA Transfer to Another Institution', priceKind: 'flat', amountUsd: 25 },
  ach: { line: 'ACH Origination (per item) $0.25', feeName: 'ACH Origination', priceKind: 'flat', amountUsd: 0.25 },
  night_deposit: { line: 'Night Depository Locking Bag $30.00', feeName: 'Night Depository Locking Bag', priceKind: 'flat', amountUsd: 30 },
  gift_card: { line: 'Visa Gift Card Purchase $3.95 per card', feeName: 'Visa Gift Card Purchase', priceKind: 'flat', amountUsd: 3.95 },
  courier: { line: 'Overnight Courier Delivery $30.00', feeName: 'Overnight Courier Delivery', priceKind: 'flat', amountUsd: 30 },
  mobile_deposit: { line: 'Mobile Deposit (per item) Free', feeName: 'Mobile Deposit', priceKind: 'free' },
};
const FILLER = ['Welcome to our branches', 'Lobby hours are posted', 'Thank you for banking with us', 'Equal Housing Lender',
  'We are closed on holidays', 'Your card is accepted worldwide', 'Bus stop nearby', 'Identity protection tips', 'Statements are read with care'];

test('should_define_every_family_in_knoxs_prompt', () => {
  assert.equal(FAMILIES.length, 29);
  for (const d of FAMILY_DEFS) {
    assert.ok(SYSTEM_PROMPT.includes(`- ${d.id}: ${d.meaning}.`), d.id);
    assert.ok(d.meaning.length > 20, `${d.id} has a real definition`);
  }
  assert.deepEqual(Object.keys(SAMPLES).sort(), [...FAMILIES].sort(), 'every family has a sample line here');
  assert.match(SYSTEM_PROMPT, /foreign_transaction: [^\n]*Not an ATM withdrawal abroad \(that is atm\)/);
  assert.match(SYSTEM_PROMPT, /"varies" or "at cost" with no figure is priceKind "varies"/);
  assert.doesNotMatch(SYSTEM_PROMPT, /at cost" with no figure is left out/);
});

test('should_pick_fee_lines_the_broad_words_used_to_catch_by_their_fee_context', () => {
  const lines: [string, Family][] = [
    ['Visa CHECKCARD Replacement | $20.00', 'card_replacement'], ['Rush Card Delivery $60.00', 'card_replacement'],
    ['Stop Payment Request $30.00', 'stop_payment'], ['ACH Stop $25.00 per item', 'stop_payment'],
    ['Account Closed within 90 Days of Opening $25.00', 'early_closure'], ['Cancel Membership < 180 days | $20.00', 'early_closure'],
    ['Mailed Statement Fee $2.00', 'paper_statement'], ['Online bank statements $0', 'paper_statement'],
    ['Overdraft Protection Transfer $10.00', 'od_transfer'], ['$10.01 - $20.00:  $10.00 fee', 'overdraft'],
    ['Incorrect Address | $5.00/Month', 'research_copy'], ['Returned mail $5.00', 'research_copy'],
  ];
  for (const [l, f] of lines) assert.ok(familiesIn(l).includes(f), `${f}: "${l}"`);
});

test('should_have_line_picking_words_for_every_family_that_find_its_sample_line', () => {
  assert.deepEqual(Object.keys(FAMILY_WORDS).sort(), [...FAMILIES].sort());
  for (const f of FAMILIES) assert.ok(familiesIn(SAMPLES[f].line).includes(f), `${f}: "${SAMPLES[f].line}"`);
  for (const l of FILLER) assert.deepEqual(familiesIn(l), [], l);
});

test('should_pick_every_familys_line_into_the_excerpt_and_leave_far_filler_out', () => {
  const page1 = [...FILLER, ...FILLER].join('\n');
  const page2 = FAMILIES.map((f) => SAMPLES[f].line).join('\n');
  const ex = excerpt(storedTextSource(5, `${page1}\n${page2}`, [0, page1.length + 1]));
  for (const f of FAMILIES) assert.ok(ex.text.includes(SAMPLES[f].line), f);
  assert.doesNotMatch(ex.text, /\[page 1\]/);
});

const T0 = new Date('2026-11-30T00:00:00Z');
function client(replies: string[]) {
  let n = 0;
  const transport: Transport = async () => ({ text: replies[Math.min(n++, replies.length - 1)], usage: { inputTokens: 1000, outputTokens: 100 } });
  return createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger: new InMemoryLedger(), now: () => T0 });
}
const TEXT = FAMILIES.map((f) => SAMPLES[f].line).join('\n');
const readInput = (c: ReturnType<typeof client>) => ({ client: c, model: 'm', runId: 'r', institutionId: 900000001, sourceDocumentId: 900000001, source: storedTextSource(900000001, TEXT, null), now: () => T0 });
const handIn = (f: Family) => {
  const s = SAMPLES[f];
  return { family: f, feeName: s.feeName, quote: s.line, page: null, priceKind: s.priceKind, amountUsd: s.amountUsd, ratePct: s.ratePct, unit: 'per_item', audience: 'consumer' };
};

test('should_keep_a_fee_of_every_family_with_its_family_and_percent_fees_as_rates', async () => {
  const r = await readDocument(readInput(client([JSON.stringify({ action: 'submit', fees: FAMILIES.map(handIn) })])));
  assert.equal(r.dropped.length, 0, JSON.stringify(r.dropped));
  assert.deepEqual(r.families, [...FAMILIES]);
  const coin = r.fees[FAMILIES.indexOf('coin_counting')];
  assert.deepEqual([coin.priceKind, coin.ratePct, coin.amountUsd], ['rate', 5, null]);
  assert.equal(r.turns, 5, 'a passing whole list alone does not settle the explicit second-read queue');
});

test('should_send_back_a_fee_whose_family_is_not_on_the_list_instead_of_filing_it_anywhere', async () => {
  const stray = { ...handIn('wire'), family: 'wires' };
  const r = await readDocument(readInput(client([JSON.stringify({ action: 'submit', fees: [stray] }), JSON.stringify({ action: 'submit', fees: [handIn('wire')] }), ADD_NONE])));
  assert.equal(r.turns, 5, 'the stray family was sent back, then source lines remained unacknowledged');
  assert.deepEqual(r.families, ['wire']);
});

test('should_record_a_drilled_box_read_as_one_time_as_per_item', async () => {
  const box = { ...handIn('safe_deposit_box'), unit: 'one_time' };
  const r = await readDocument(readInput(client([JSON.stringify({ action: 'submit', fees: [box] })])));
  assert.equal(r.fees[0].unit, 'per_item');
});

test('should_keep_a_price_that_sits_past_blank_lines_in_the_excerpt', () => {
  const text = ['Welcome', '', 'Fee Description', '', 'Copy of Check', '', 'Fee Amount', '', '$2.00', '', 'Thank you for banking with us'].join('\n');
  const ex = excerpt(storedTextSource(9, text, null));
  assert.match(ex.text, /Copy of Check\n\nFee Amount\n\n\$2\.00/);
});

test('should_show_the_priced_fee_table_first_when_a_long_document_passes_the_limit', () => {
  const prose = Array.from({ length: 400 }, (_, i) => `Overdraft rules paragraph ${i} explains how items are presented.`).join('\n');
  const table = ['FEE SCHEDULE', 'Stop Payment | $30.00', 'Wire Transfer (Outgoing) | $25.00', 'Notary Service | Free'].join('\n');
  const text = `${prose}\n${'Filler line\n'.repeat(10)}${table}`;
  const ex = excerpt(storedTextSource(10, text, null), 2_000);
  assert.ok(ex.shownChars <= 2_000);
  assert.match(ex.text, /Stop Payment \| \$30\.00/);
  assert.match(ex.text, /Notary Service \| Free/);
});

test('should_cut_one_part_bigger_than_the_limit_to_fit_instead_of_leaving_it_out', () => {
  const page = Array.from({ length: 1600 }, (_, i) => `Overdraft item ${i} paid at $35.00 under the courtesy program`).join('\n');
  const ex = excerpt(storedTextSource(11, page, null));
  assert.ok(ex.shownChars <= 60_000, String(ex.shownChars));
  assert.ok(ex.shownChars > 59_000, String(ex.shownChars));
  assert.match(ex.text, /^Overdraft item 0 paid/);
});

test('should_count_page_labels_so_the_excerpt_never_passes_the_limit', () => {
  const pages = Array.from({ length: 60 }, (_, i) => `Stop Payment ${i} | $30.00\n${'Overdraft line $35.00\n'.repeat(20)}`);
  const text = pages.join('');
  const starts = pages.reduce<number[]>((a, p, i) => [...a, i ? a[i - 1] + pages[i - 1].length : 0], []);
  for (const limit of [500, 2_000, 9_999]) {
    const ex = excerpt(storedTextSource(12, text, starts), limit);
    assert.ok(ex.shownChars <= limit, `${ex.shownChars} > ${limit}`);
    assert.ok(ex.shownChars > limit * 0.8, `${ex.shownChars} of ${limit}`);
  }
});

test('should_pick_box_sizes_escheat_and_club_withdrawal_lines', () => {
  const lines: [string, Family][] = [
    ['Annual Rent Size 3×5 | $25.00', 'safe_deposit_box'], ['05″x10″x22″ | $60.00 per year', 'safe_deposit_box'],
    ['Escheatment Processing | $100', 'dormant'], ['Unclaimed property fee $25', 'dormant'],
    ['Holiday Club Withdrawal | $3', 'early_closure'],
  ];
  for (const [l, f] of lines) assert.ok(familiesIn(l).includes(f), `${f}: "${l}"`);
});

test('should_pick_lines_of_the_six_families_added_from_the_key', () => {
  const lines: [string, Family][] = [
    ['IRA Closing Fee | $25.00', 'ira'], ['Retirement account transfer out $50', 'ira'],
    ['ACH Return Items | $7.00', 'ach'], ['Same-Day ACH (per item) | $1.25', 'ach'], ['External account transfer $3', 'ach'],
    ['Zipper Bag | $5', 'night_deposit'], ['Night Drop Key Replacement $10', 'night_deposit'],
    ['Travel Card Reload $4.95 each', 'gift_card'], ['Visa Gift Card | $3.00/Card', 'gift_card'],
    ['FedEx Mail Fee | $40.00', 'courier'], ['Express mail or overnight request $15', 'courier'],
    ['Mobile Check Deposit | Free', 'mobile_deposit'], ['Remote Deposit Capture $25.00 per month', 'mobile_deposit'],
  ];
  for (const [l, f] of lines) assert.ok(familiesIn(l).includes(f), `${f}: "${l}"`);
  for (const l of ['Deposit accounts are insured', 'Online banking is free', 'Bags of coin', 'Upstairs office']) {
    assert.ok(!familiesIn(l).some((f) => ['ira', 'ach', 'gift_card', 'courier', 'mobile_deposit'].includes(f)), l);
  }
});

test('should_say_where_an_ira_closing_and_a_gift_card_go_so_no_two_families_overlap', () => {
  const meaning = Object.fromEntries(FAMILY_DEFS.map((d) => [d.id, d.meaning]));
  assert.match(meaning.early_closure, /Closing or transferring an IRA is ira/);
  assert.match(meaning.card_replacement, /Not buying or reloading a gift, prepaid or travel card \(gift_card\)/);
  assert.match(meaning.ach, /not the customer's own item returned unpaid for insufficient funds \(nsf\)/i);
  assert.match(meaning.ach, /not a transfer to cover an overdraft \(od_transfer\), not a loan payment/);
  assert.match(meaning.night_deposit, /Not a safe deposit box key \(safe_deposit_box\)/);
  assert.match(meaning.gift_card, /Not a monthly or inactivity fee on such a card/);
  assert.doesNotMatch(SYSTEM_PROMPT, /In no family:[^.]*IRA/);
  assert.doesNotMatch(SYSTEM_PROMPT, /In no family:[^.]*night deposit/);
});

test('should_define_paid_nsf_escheat_club_and_interim_statements_in_one_family_each', () => {
  const meaning = Object.fromEntries(FAMILY_DEFS.map((d) => [d.id, d.meaning]));
  assert.match(meaning.overdraft, /paid NSF/);
  assert.match(meaning.nsf, /Not an item the line says was paid \(overdraft\)/);
  assert.match(meaning.dormant, /escheat/);
  assert.match(meaning.early_closure, /club account/);
  assert.match(meaning.paper_statement, /interim, additional, special statement\), is research_copy/);
  assert.match(meaning.research_copy, /interim or extra statement/);
  assert.match(SYSTEM_PROMPT, /per_statement \(each statement cycle; a copy of a statement is per_item\)/);
});
