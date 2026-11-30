import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelClient, InMemoryLedger, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { dedupe, institutionFeeLines, MAX_TURNS, parseReply, readDocument, splitSlashPrices, toRecord } from './read.ts';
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
  assert.match(ex.text, /\[page 2\]/);
  assert.match(ex.text, /NSF Fee \$32\.00/);
  assert.doesNotMatch(ex.text, /\[page 1\]/);
  assert.ok(ex.shownChars < ex.totalChars);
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

test('fees that pass the quote check are kept, checked, after one model call', async () => {
  const { c, requests } = client([submit([fee(), fee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee $32.00 per item' })])]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, 1);
  assert.equal(r.fees.length, 2);
  assert.ok(r.fees.every((f) => f.status === 'checked' && f.quoteCheckVersion));
  assert.deepEqual(r.families, ['nsf', 'overdraft']);
});

test('a rejected fee goes back to the model with the reasons; a fee never fixed is dropped, not kept', async () => {
  const bad = fee({ quote: 'NSF Fee $35.00 per item', amountUsd: 35 });
  const { c, requests } = client([submit([bad]), submit([fee()])]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages.at(-1)!.content, /not in the stored text/);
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
  const r = await readDocument({ ...input(c), source: storedTextSource(7, 'Wire transfer $25.00', null) });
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
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, product: 'Other' }, family: 'nsf' }]).length, 1);
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, product: 'Other', quote: 'Other $32.00' }, family: 'nsf' }]).length, 2);
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, feeName: 'Overdraft' }, family: 'overdraft' }]).length, 2);
  assert.equal(dedupe([{ record: f, family: 'nsf' }, { record: { ...f, amountUsd: 35 }, family: 'nsf' }]).length, 2);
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
  const { c, requests } = client([submit([slashFee])]);
  const r = await readDocument(cellInput(c));
  assert.equal(requests.length, 1);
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
  const { c, requests } = client([submit([tail]), submit([fee()])]);
  const r = await readDocument(input(c));
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages.at(-1)!.content, /less than half of the fee name/);
  assert.equal(r.fees.length, 1);
});

test('should_keep_one_accounts_monthly_fee_once_when_its_page_and_the_fee_table_both_print_it', async () => {
  const { c } = client([submit([fee()])]);
  const f = (await readDocument(input(c))).fees[0];
  const monthly = (over: object) => ({ record: { ...f, amountUsd: 10, unit: 'per_month' as const, ...over }, family: 'monthly_maintenance' as const });
  const onPage = monthly({ quote: '$10.00 Monthly Maintenance Fee', feeName: 'Monthly Maintenance Fee', product: 'Easy Checking' });
  const inTable = monthly({ quote: 'Easy Checking Maintenance | $10.00 per month', feeName: 'Easy Checking Maintenance', product: 'Easy Checking' });
  assert.deepEqual(dedupe([onPage, inTable]), [onPage]);
  assert.equal(dedupe([onPage, { ...inTable, record: { ...inTable.record, product: 'Gold Checking' } }]).length, 2, 'two accounts, two fees');
  assert.equal(dedupe([{ ...onPage, record: { ...onPage.record, product: null } }, inTable]).length, 2, 'a row with no account is not joined');
  assert.equal(dedupe([{ ...onPage, family: 'nsf' as const }, { ...inTable, family: 'nsf' as const }]).length, 2, 'only monthly maintenance');
});

test('should_tell_knox_a_monthly_card_fee_is_not_monthly_maintenance', async () => {
  const { SYSTEM_PROMPT, KNOX_PROMPT_VERSION } = await import('./prompt.ts');
  assert.match(SYSTEM_PROMPT, /monthly\s+fee on a card \(a prepaid, gift or debit card\)/);
  assert.equal(KNOX_PROMPT_VERSION, 'knox-prompt-5');
});
