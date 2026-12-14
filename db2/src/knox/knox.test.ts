import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelClient, InMemoryLedger, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { dedupe, institutionFeeLines, institutionRecords, MAX_TURNS, parseReply, readDocument, splitSlashPrices, toRecord } from './read.ts';
import { check, excerpt, namePart, search } from './tools.ts';

const PAGE1 = 'Schedule of Fees\nWire transfer $25.00\nStop payment $30.00';
const PAGE2 = 'Account Services\nNSF Fee $32.00 per item\nOverdraft Fee $32.00 per item\nRegular Checking monthly service fee $8.00\nSafe deposit box $40.00';
const TEXT = `${PAGE1}\n${PAGE2}`;
const source = storedTextSource(7, TEXT, [0, PAGE1.length + 1]);
const T0 = new Date('2026-11-29T00:00:00Z');

function client(replies: string[]) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (r) => {
    requests.push(r);
    return { text: replies[Math.min(requests.length - 1, replies.length - 1)], usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  const ledger = new InMemoryLedger();
  const c = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger, now: () => T0 });
  return { c, requests, ledger };
}

const input = (c: ReturnType<typeof client>['c']) => ({ client: c, model: 'm', runId: 'r', institutionId: 100, sourceDocumentId: 7, source, now: () => T0 });
const fee = (over: object = {}) => ({ family: 'nsf', feeName: 'NSF Fee', quote: 'NSF Fee $32.00 per item', page: 2, priceKind: 'flat', amountUsd: 32, unit: 'per_item', audience: 'consumer', ...over });
const submit = (fees: object[]) => JSON.stringify({ action: 'submit', fees });

test('the excerpt keeps family lines under their page label and leaves the rest out', () => {
  const ex = excerpt(source);
  assert.match(ex.text, /\[page 1\]\n[^]*Stop payment \$30\.00/);
  assert.match(ex.text, /\[page 2\]/);
  assert.match(ex.text, /NSF Fee \$32\.00/);
  const p1 = 'Welcome\nOur story\nOur people\nOur branches\nOur hours\nOur history';
  const loose = storedTextSource(8, `${p1}\nLoan payoff $25.00`, [0, p1.length + 1]);
  const lx = excerpt(loose);
  assert.doesNotMatch(lx.text, /\[page 1\]/, 'a page with no family word is left out');
  assert.equal(lx.text, '');
});

test('search finds lines in any case and says when there are none', () => {
  assert.match(search(source, 'stop PAYMENT'), /\[page 1\] Stop payment \$30\.00/);
  assert.match(search(source, 'zzz'), /No line holds/);
});

test('a reply is read as one JSON object, even with words around it', () => {
  assert.deepEqual(parseReply('Here: {"action":"search","query":"nsf"} done'), { action: 'search', query: 'nsf' });
  assert.equal(parseReply('no json'), null);
  assert.equal(parseReply('{"action":"other"}'), null);
});

test('a percent fee stays a rate and holds no dollar amount', () => {
  const { record } = toRecord(fee({ priceKind: 'rate', ratePct: 1.5, amountUsd: 10 }), input(client([]).c));
  assert.equal(record.priceKind, 'rate');
  assert.equal(record.ratePct, 1.5);
  assert.equal(record.amountUsd, null);
});

test('a fee on the wrong page is placed on the page that holds its quote', () => {
  const { record } = toRecord(fee({ page: 1 }), input(client([]).c));
  const { record: placed, result } = check(record, source);
  assert.ok(result.ok, result.problems.join('; '));
  assert.equal(placed.page, 2);
});

const ADD_NONE = JSON.stringify({ action: 'add', fees: [] });
const add = (fees: object[]) => JSON.stringify({ action: 'add', fees });

test('fees that pass the quote check are kept, checked, then the second look asks about the rest', async () => {
  const { c, requests } = client([submit([fee(), fee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee $32.00 per item' })]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, MAX_TURNS, 'an unacknowledged source batch remains pending at the cap');
  assert.equal(r.fees.length, 2);
  assert.ok(r.fees.every((f) => f.status === 'checked' && f.quoteCheckVersion));
  assert.deepEqual(r.families, ['nsf', 'overdraft']);
  const look = requests[1].messages.at(-1)!.content;
  assert.match(look, /Second look/);
  assert.match(look, /Stop payment \$30\.00/);
  assert.match(look, /NSF Fee \$32\.00/, 'a known quote is context, not proof that all prices on its row were read');
  assert.equal(r.secondLook!.added, 0);
  assert.ok(r.completion!.remainingLineIds.length > 0);
});

test('should_keep_a_fee_added_in_the_second_look_once_it_passes_the_quote_check', async () => {
  const stop = fee({ family: 'stop_payment', feeName: 'Stop payment', quote: 'Stop payment $30.00', page: 1, amountUsd: 30 });
  const wrong = fee({ family: 'wire', feeName: 'Wire transfer', quote: 'Wire transfer $35.00', page: 1, amountUsd: 35 });
  const { c, requests } = client([submit([fee()]), add([stop, wrong]), add([stop])]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, MAX_TURNS, 'missing line decisions remain pending');
  assert.match(requests[2].messages.at(-1)!.content, /rejected 1/);
  assert.deepEqual(r.families, ['nsf', 'stop_payment']);
  assert.equal(r.secondLook!.added, 1);
});

test('a quoted line is still reviewed; no second look starts when no turn remains', async () => {
  const one = storedTextSource(7, 'Account Services\nNSF Fee $32.00 per item', null);
  const { c, requests } = client([submit([fee({ page: null })])]);
  const r = await readDocument({ ...input(c), source: one });
  assert.equal(requests.length, MAX_TURNS);
  assert.equal(r.completion!.remainingLineIds.length, 1, 'a quote alone is not a completeness decision');
  const bad = fee({ quote: 'NSF Fee $35.00 per item', amountUsd: 35 });
  const late = client([submit([bad]), submit([bad]), submit([bad]), submit([bad]), submit([fee()])]);
  const s = await readDocument(input(late.c));
  assert.equal(late.requests.length, MAX_TURNS);
  assert.equal(s.secondLook, null, 'the list passed on the last turn, so there was none left');
  assert.equal(s.fees.length, 1);
});

test('should_list_a_fee_knox_left_off_after_the_quote_check_rejected_it', async () => {
  const wire = fee({ family: 'wire', feeName: 'Wire transfer', quote: 'Wire transfer $45.00', page: 1, amountUsd: 45 });
  const { c } = client([submit([fee(), wire]), submit([fee()]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.deepEqual(r.fees.map((f) => f.feeName), ['NSF Fee']);
  assert.equal(r.dropped.length, 1);
  assert.equal(r.dropped[0].feeName, 'Wire transfer');
  assert.match(r.dropped[0].problems.join('; '), /left off the list after the quote check rejected it/);
  const fixed = client([submit([fee({ quote: 'NSF Fee: $32.00 per item' })]), submit([fee()]), ADD_NONE]);
  assert.equal((await readDocument(input(fixed.c))).dropped.length, 0, 'a quote fixed at the same name and price is not dropped');
});

test('should_refuse_an_add_before_the_second_look_is_shown', async () => {
  const { c, requests } = client([add([fee()]), submit([fee()]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.match(requests[1].messages.at(-1)!.content, /only for the second look, which has not been shown/);
  assert.equal(requests.length, MAX_TURNS, 'refused, then the list, then bounded source reviews');
  assert.deepEqual(r.fees.map((f) => f.feeName), ['NSF Fee']);
  const only = client([add([fee()])]);
  const s = await readDocument(input(only.c));
  assert.equal(s.fees.length, 0, 'an add alone never becomes a list');
  assert.equal(only.requests.length, MAX_TURNS);
});

test('should_log_a_dropped_fee_by_quote_and_price_not_by_name', async () => {
  const wire25 = fee({ family: 'wire', feeName: 'Wire transfer', quote: 'Wire transfer $25.00', page: 1, amountUsd: 25 });
  const wire45 = fee({ family: 'wire', feeName: 'Wire transfer', quote: 'Wire transfer $45.00', page: 1, amountUsd: 45 });
  const { c } = client([submit([wire25, wire45]), submit([wire25]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.equal(r.dropped.length, 1, 'a kept fee of the same name at another price does not hide the dropped one');
  assert.equal(r.dropped[0].quote, 'Wire transfer $45.00');
});

test('should_record_every_search_knox_makes', async () => {
  const { c } = client(['{"action":"search","query":"wire"}', submit([fee()]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.deepEqual(r.searches, ['wire']);
});

test('a rejected fee goes back to the model with the reasons; a fee never fixed is dropped, not kept', async () => {
  const bad = fee({ quote: 'NSF Fee $35.00 per item', amountUsd: 35 });
  const { c, requests } = client([submit([bad]), submit([fee()]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, MAX_TURNS);
  assert.match(requests[1].messages.at(-1)!.content, /not in the stored text/);
  assert.equal(requests[2].messages.length, 1, 'the changed step sends source lines and the passed list, without rejected conversation turns');
  assert.doesNotMatch(JSON.stringify(requests[2].messages), /NSF Fee \$35\.00/, 'not the rejected list');
  assert.equal(r.fees.length, 1);
  assert.equal(r.fees[0].amountUsd, 32);

  const stubborn = client([submit([bad])]);
  const s = await readDocument(input(stubborn.c));
  assert.equal(stubborn.requests.length, MAX_TURNS);
  assert.equal(s.fees.length, 0);
  assert.equal(s.dropped.length, 1);
  assert.match(s.note, /turn budget/);
});

test('a search turn answers from the text and the model can then submit', async () => {
  const { c, requests } = client(['{"action":"search","query":"monthly service"}', submit([fee({ family: 'monthly_maintenance', feeName: 'monthly service fee', quote: 'Regular Checking monthly service fee $8.00', amountUsd: 8, unit: 'per_month', product: 'Regular Checking' })])]);
  const r = await readDocument(input(c));
  assert.match(requests[1].messages.at(-1)!.content, /Regular Checking monthly service fee \$8\.00/);
  assert.equal(r.fees[0].product, 'Regular Checking');
});

test('a document with no family words costs nothing', async () => {
  const { c, requests } = client([submit([])]);
  const r = await readDocument({ ...input(c), source: storedTextSource(7, 'Loan origination $25.00', null) });
  assert.equal(requests.length, 0);
  assert.equal(r.fees.length, 0);
});

test('the same fee read twice is kept once, and institution lines are in the scorer shape', async () => {
  const { c } = client([submit([fee(), fee()])]);
  const r = await readDocument(input(c));
  assert.equal(r.fees.length, 1);
  const lines = institutionFeeLines([r, r]);
  assert.equal(lines.length, 1);
  assert.deepEqual(Object.keys(lines[0]).sort(), ['amountMaxUsd', 'amountUsd', 'audience', 'feeName', 'institutionId', 'priceKind', 'product', 'quote', 'ratePct', 'unit']);
  const f = r.fees[0];
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, product: 'Other' }, family: 'nsf' }]).length, 2, 'a different recorded product is a different scope');
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, product: 'Other', quote: 'Other $32.00' }, family: 'nsf' }]).length, 2);
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, feeName: 'Overdraft' }, family: 'overdraft' }]).length, 2);
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, amountUsd: 35 }, family: 'nsf' }]).length, 2);
});

test('a fee read on two documents keeps the copy on a publishing document, whatever the read order', async () => {
  const { c } = client([submit([fee()])]);
  const r = await readDocument(input(c));
  const onDoc = (id: number) => ({ ...r, fees: r.fees.map((f) => ({ ...f, sourceDocumentId: id })) });
  const copyOf = (out: ReturnType<typeof institutionRecords>) => out.map((x) => x.record.sourceDocumentId);
  const publishing = new Set([20]);
  // Read in either order, the copy on the publishing document 20 is the one kept.
  assert.deepEqual(copyOf(institutionRecords([onDoc(10), onDoc(20)], publishing)), [20]);
  assert.deepEqual(copyOf(institutionRecords([onDoc(20), onDoc(10)], publishing)), [20]);
  // With no publishing documents named, the lowest document id wins, so a run is repeatable.
  assert.deepEqual(copyOf(institutionRecords([onDoc(30), onDoc(10)])), [10]);
  assert.deepEqual(copyOf(institutionRecords([onDoc(10), onDoc(30)])), [10]);
  // Two publishing documents (a consumer and a business schedule): the lower id among them wins.
  assert.deepEqual(copyOf(institutionRecords([onDoc(40), onDoc(10), onDoc(30)], new Set([30, 40]))), [30]);
});

test('the file ledger carries spending from one run to the next', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'knox-')), 'ledger.jsonl');
  const a = new FileLedger(path);
  a.record({ time: T0, agent: 'knox', runId: 'r', model: 'm', inputTokens: 1, outputTokens: 1, costUsd: 0.5, outcome: 'ok', note: '' });
  a.release();
  const b = new FileLedger(path);
  assert.equal(b.total(), 0.5);
  b.release();
});

test('a second run cannot open a ledger another run holds', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'knox-')), 'ledger.jsonl');
  const a = new FileLedger(path);
  assert.throws(() => new FileLedger(path), /in use by process/);
  a.release();
  assert.throws(() => a.record({ time: T0, agent: 'knox', runId: 'r', model: 'm', inputTokens: 1, outputTokens: 1, costUsd: 0.1, outcome: 'ok', note: '' }), /released/);
  new FileLedger(path).release();
});

test('a lock left by a run that died is taken over', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'knox-')), 'ledger.jsonl');
  const deadPid = 2 ** 22 + 12345;
  writeFileSync(`${path}.lock`, String(deadPid));
  const a = new FileLedger(path);
  assert.equal(readFileSync(`${path}.lock`, 'utf8'), String(process.pid));
  a.release();
  assert.equal(existsSync(`${path}.lock`), false);
});

const CELLS = 'Account Fees\nMonthly service charge | $0 | $0/$25\nOverdraft Transfer | $5 / $10\nNSF Fee | $10 to $30\nBusiness Checking NSF Fee | $35.00 per item';
const cellSource = storedTextSource(8, CELLS, null);
const cellInput = (c: ReturnType<typeof client>['c']) => ({ ...input(c), sourceDocumentId: 8, source: cellSource });
const slashFee = { family: 'monthly_maintenance', feeName: 'Monthly service charge', quote: 'Monthly service charge | $0 | $0/$25', page: null, priceKind: 'range', amountUsd: 0, amountMaxUsd: 25, unit: 'per_month', product: 'Premier Checking', audience: 'consumer' };

test('should_split_a_slash_cell_read_as_a_range_into_two_prices', () => {
  const rows = splitSlashPrices(slashFee) as any[];
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.priceKind, r.amountUsd, r.amountMaxUsd]), [['free', null, null], ['flat', 25, null]]);
  assert.ok(rows.every((r) => r.quote === slashFee.quote && r.product === 'Premier Checking'));
  const spaced = splitSlashPrices({ ...slashFee, quote: 'Overdraft Transfer | $5 / $10', amountUsd: 5, amountMaxUsd: 10 }) as any[];
  assert.deepEqual(spaced.map((r) => r.amountUsd), [5, 10]);
  const freeWord = splitSlashPrices({ ...slashFee, quote: 'Transfer Free/$3.00', amountUsd: 0, amountMaxUsd: 3 }) as any[];
  assert.deepEqual(freeWord.map((r) => r.priceKind), ['free', 'flat']);
});

test('should_leave_a_real_range_or_a_flat_fee_as_it_is', () => {
  const range = { ...slashFee, quote: 'NSF Fee | $10 to $30', amountUsd: 10, amountMaxUsd: 30 };
  assert.deepEqual(splitSlashPrices(range), [range]);
  const otherNumbers = { ...slashFee, amountUsd: 0, amountMaxUsd: 30 };
  assert.deepEqual(splitSlashPrices(otherNumbers), [otherNumbers]);
  const flat = { ...slashFee, priceKind: 'flat', amountUsd: 25, amountMaxUsd: null };
  assert.deepEqual(splitSlashPrices(flat), [flat]);
});

test('should_keep_both_prices_of_a_slash_cell_after_the_quote_check', async () => {
  const { c, requests } = client([submit([slashFee]), ADD_NONE]);
  const r = await readDocument(cellInput(c));
  assert.equal(requests.length, MAX_TURNS, 'the list, then bounded line decisions');
  assert.deepEqual(r.fees.map((f) => [f.priceKind, f.amountUsd]), [['free', null], ['flat', 25]]);
  assert.deepEqual(r.families, ['monthly_maintenance', 'monthly_maintenance']);
});

test('should_keep_a_business_fee_labelled_business_since_the_key_records_every_line', async () => {
  const biz = { family: 'nsf', feeName: 'Business Checking NSF Fee', quote: 'Business Checking NSF Fee | $35.00 per item', page: null, priceKind: 'flat', amountUsd: 35, unit: 'per_item', product: 'Business Checking', audience: 'business' };
  const { c } = client([submit([biz])]);
  const r = await readDocument(cellInput(c));
  assert.equal(r.fees.length, 1);
  assert.equal(r.fees[0].audience, 'business');
  assert.equal(institutionFeeLines([r])[0].audience, 'business');
});

test('should_send_back_a_quote_that_holds_only_the_tail_of_a_row', async () => {
  assert.match(namePart('Returned Check Item Fee', '$30.00/Item (each') ?? '', /less than half of the fee name/);
  assert.equal(namePart('Returned Item', '$30.00/Item (each'), null);
  assert.equal(namePart('NSF Fee', 'NSF Fee $32.00 per item'), null);
  assert.equal(namePart('Fee', '$5.00'), null);
  const tail = fee({ feeName: 'Overdraft Protection Transfer', quote: '$32.00 per item' });
  const { c, requests } = client([submit([tail]), submit([fee()]), ADD_NONE]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, MAX_TURNS);
  assert.match(requests[1].messages.at(-1)!.content, /less than half of the fee name/);
  assert.equal(r.fees.length, 1);
});

test('should_leave_one_accounts_monthly_fee_on_two_lines_to_darwin_so_no_row_drops_silently', async () => {
  const { c } = client([submit([fee()])]);
  const f = (await readDocument(input(c))).fees[0];
  const monthly = (over: object) => ({ record: { ...f, amountUsd: 10, unit: 'per_month' as const, ...over }, family: 'monthly_maintenance' as const });
  const onPage = monthly({ quote: '$10.00 Monthly Maintenance Fee', feeName: 'Monthly Maintenance Fee', product: 'Easy Checking' });
  const inTable = monthly({ quote: 'Easy Checking Maintenance | $10.00 per month', feeName: 'Easy Checking Maintenance', product: 'Easy Checking' });
  assert.equal(dedupe([onPage, inTable]).length, 2, 'Knox drops only exact reprints; Darwin reports twins');
});

test('should_tell_knox_a_monthly_card_fee_is_not_monthly_maintenance', async () => {
  const { SYSTEM_PROMPT, KNOX_PROMPT_VERSION } = await import('./prompt.ts');
  assert.match(SYSTEM_PROMPT, /a monthly or inactivity fee on a gift, prepaid or travel card \(a card is not a\s+deposit account\)/);
  assert.equal(KNOX_PROMPT_VERSION, 'knox-prompt-15');
});

test('should_tell_knox_the_knox_prompt_14_rules', async () => {
  const { SYSTEM_PROMPT } = await import('./prompt.ts');
  assert.match(SYSTEM_PROMPT, /is that account's\s+monthly_maintenance row, with the balance in "conditions"/);
  assert.match(SYSTEM_PROMPT, /minimum_balance is only a fee printed\s+under its own name/);
  assert.match(SYSTEM_PROMPT, /a waiver printed on its own line/);
  assert.match(SYSTEM_PROMPT, /is a\s+condition of the fee it waives/);
  assert.match(SYSTEM_PROMPT, /buying or\s+ordering rolled coin or currency straps/);
});

test('should_tell_knox_to_name_a_near_tier_row_by_heading_and_label_and_fall_back_to_the_label', async () => {
  const { SYSTEM_PROMPT, KNOX_PROMPT_VERSION } = await import('./prompt.ts');
  assert.match(SYSTEM_PROMPT, /When the heading is on the same page\s+and at most a few lines above the row/);
  assert.match(SYSTEM_PROMPT, /"feeName" is the heading's fee name with the row's own\s+label after it/);
  assert.match(SYSTEM_PROMPT, /Otherwise "feeName" is the row's own label as printed, which must be\s+in the quote, and the heading goes in "conditions"/);
  assert.match(SYSTEM_PROMPT, /In any other table of sizes or tiers/);
  assert.equal(KNOX_PROMPT_VERSION, 'knox-prompt-15');
});
