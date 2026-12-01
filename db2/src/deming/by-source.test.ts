import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FeeRecord } from '../fees/record.ts';
import type { KeyFile, KeyLine } from './key-file.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { matchDocuments, sameAddress, scoreBySource } from './by-source.ts';
import { summarize } from '../atlas/stages.ts';
import { checkGates } from '../atlas/gates.ts';
import { familyFeeLines } from '../fees/record.ts';

// Small made-up fixtures only. No real institution, document or fee.
const line = (quote: string, feeName: string, amountUsd: number): KeyLine => ({
  institutionId: 1, textId: 10, page: null, quote, feeName, priceKind: 'flat', amountUsd, amountMaxUsd: null,
  ratePct: null, unit: 'per_item', conditions: null, product: null, audience: 'consumer', recordedBy: 'test',
});
const key: KeyFile = {
  name: 'k', kind: 'dev', status: 'drafting', drawSeed: null, drawRule: 'r',
  institutions: [{ institutionId: 1, name: 'A Bank', charter: 'bank', drawRank: null, notes: null,
    documents: [{ textId: 10, sourceDocumentId: null, url: 'https://www.example.test/fees.pdf?v=2', textSha: null, fetchedAt: null }] }],
  lines: [line('Stop payment $30.00 per item', 'stop payment', 30), line('Outgoing wire $25.00', 'wire', 25)],
  confirmations: [],
};
const SCHEDULE = 'Stop payment $30.00 per item\nOutgoing wire $25.00';
const doc = (textId: number, url: string | null, text: string) =>
  ({ textId, institutionId: 1, url, source: storedTextSource(textId, text, null) });
const fee = (sourceDocumentId: number, quote: string, feeName: string, amountUsd: number, family: string) => ({
  family, verdict: 'kept' as const,
  record: { institutionId: 1, sourceDocumentId, page: null, quote, feeName, priceKind: 'flat', amountUsd, amountMaxUsd: null,
    ratePct: null, unit: 'per_item', conditions: null, product: null, audience: 'consumer' } as unknown as FeeRecord,
});

test('should_read_one_address_with_scheme_www_cache_busters_and_end_slash_ignored', () => {
  assert.equal(sameAddress('https://www.Example.test/fees.pdf?v=2&utm_source=x'), sameAddress('http://example.test/fees.pdf/'));
  assert.notEqual(sameAddress('https://example.test/fees.pdf'), sameAddress('https://example.test/other.pdf'));
  // A query that names the page is kept: two documents behind one script are two documents.
  assert.notEqual(sameAddress('https://example.test/doc.aspx?id=1'), sameAddress('https://example.test/doc.aspx?id=2'));
  assert.equal(sameAddress('https://example.test/doc?b=2&a=1'), sameAddress('https://example.test/doc?a=1&b=2&cb=9'));
  assert.equal(sameAddress('https://example.test/f.pdf?sfvrsn=ab_5'), sameAddress('https://example.test/f.pdf?sfvrsn=ab_9'));
  // A version key whose value is a word names a page; query values keep their case.
  assert.notEqual(sameAddress('https://example.test/doc?t=feeschedule'), sameAddress('https://example.test/doc?t=rates'));
  assert.notEqual(sameAddress('https://example.test/doc?id=AbC'), sameAddress('https://example.test/doc?id=abc'));
  assert.equal(sameAddress('https://example.test/doc?t=1700000000'), sameAddress('https://example.test/doc'));
});

test('should_match_the_keys_own_document_by_address_and_a_reprint_by_content', () => {
  const m = matchDocuments(key, [
    doc(100, 'http://example.test/fees.pdf', 'a page'),                  // same address, any text
    doc(101, 'https://example.test/2027/fees.pdf', SCHEDULE),            // new address, same schedule
    doc(102, 'https://example.test/checking', 'Stop payment $30.00 per item'), // half the key quotes
    doc(103, 'https://example.test/savings', 'Paper statement $2.00'),   // none of them
    doc(10, null, 'the key\'s own stored text'),                         // the key's own text id
  ]);
  assert.deepEqual([100, 101, 102, 103, 10].map((id) => [m.get(id)!.url, m.get(id)!.content]),
    [[true, true], [false, true], [false, true], [false, false], [true, true]]);
  assert.equal(m.get(101)!.keyQuotesPrinted, 2);
});

test('should_split_precision_by_source_document_while_the_gates_read_only_the_headline', () => {
  const docs = [doc(100, 'https://example.test/fees.pdf', SCHEDULE), doc(103, 'https://example.test/savings', 'x')];
  const rows = [
    fee(100, 'Stop payment $30.00 per item', 'Stop payment', 30, 'stop_payment'),
    fee(100, 'Outgoing wire $25.00', 'Outgoing wire', 25, 'wire'),
    fee(103, 'Paper statement $2.00', 'Paper statement', 2, 'paper_statement'),
    fee(103, 'Overdraft $35.00', 'Overdraft', 35, 'overdraft'),
  ];
  const b = scoreBySource(key, rows, matchDocuments(key, docs));
  assert.deepEqual([b.url.own.fees, b.url.own.precision, b.url.own.recall], [2, 1, 1]);
  assert.deepEqual([b.url.other.fees, b.url.other.precision, b.url.other.extra], [2, 0, 2]);
  assert.equal(b.institutionsWithOwnUrl, 1);
  // The gates read the headline score only: own-document precision of 100% does not pass a
  // run whose headline precision is 50%.
  const summary = { ...summarize(key, familyFeeLines(rows)), bySource: b };
  assert.equal(summary.precision, 0.5);
  assert.equal(checkGates(summary).find((g) => g.metric === 'precision')!.pass, false);
});
