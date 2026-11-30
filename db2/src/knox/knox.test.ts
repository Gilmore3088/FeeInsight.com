import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelClient, InMemoryLedger, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { dedupe, institutionFeeLines, MAX_TURNS, parseReply, readDocument, toRecord } from './read.ts';
import { check, excerpt, search } from './tools.ts';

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
  assert.equal(new FileLedger(path).total(), 0.5);
});
