import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopeKey } from './scope.ts';
import type { KeyFile, KeyLine } from './key-file.ts';

const line = (institutionId: number, textId: number, feeName: string): KeyLine => ({
  institutionId, textId, page: null, quote: `${feeName} $5.00`, feeName, priceKind: 'flat', amountUsd: 5,
  amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null, product: null, audience: 'consumer', recordedBy: 'test',
});
const keyDoc = (textId: number, url: string) => ({ textId, sourceDocumentId: textId, url, textSha: null, fetchedAt: null });
const KEY: KeyFile = {
  name: 'k', kind: 'dev', status: 'drafting', drawSeed: null, drawRule: 'test',
  institutions: [
    { institutionId: 1, name: 'A', charter: 'bank', drawRank: null, notes: null,
      documents: [keyDoc(10, 'https://a.test/consumer-fees.pdf'), keyDoc(11, 'https://a.test/business-fees.pdf'), keyDoc(12, 'https://a.test/checking')] },
    { institutionId: 2, name: 'B', charter: 'credit_union', drawRank: null, notes: null, documents: [keyDoc(20, 'https://b.test/fees')] },
  ],
  lines: [line(1, 10, 'overdraft'), line(1, 12, 'monthly'), line(1, 11, 'wire'), line(2, 20, 'nsf')],
  confirmations: [
    { institutionId: 1, lineIndex: 1, verdict: 'agree', note: null, confirmedBy: 'p' },
    { institutionId: 1, lineIndex: 2, verdict: 'agree', note: null, confirmedBy: 'p' },
  ],
};

const run = (publishing: number[], setAside: number[], url: (id: number) => string | null = () => null) =>
  ({ publishing: publishing.map((textId) => ({ textId, url: url(textId) })), setAside: setAside.map((textId) => ({ textId, url: url(textId) })) });
const F = 1_000_000_000_000; // FILE_ID_BASE: key documents built from the run's stored files use the file's id
const FILE_KEY: KeyFile = {
  ...KEY,
  institutions: KEY.institutions.map((i) => ({ ...i, documents: i.documents.map((d) => ({ ...d, textId: F + d.textId, sourceDocumentId: F + d.textId })) })),
  lines: KEY.lines.map((l) => ({ ...l, textId: F + l.textId })),
};

test('should_cut_only_key_documents_the_run_fetched_and_set_aside', () => {
  const s = scopeKey(FILE_KEY, new Map([[1, run([F + 10, F + 11], [F + 12])]]));
  assert.deepEqual(s.key.lines.map((l) => l.feeName), ['overdraft', 'wire', 'nsf']);
  assert.deepEqual(s.key.institutions[0].documents.map((d) => d.textId), [F + 10, F + 11]);
  assert.equal(s.key.institutions.length, 2, 'an institution is never dropped');
  assert.deepEqual([s.linesLeftOut, s.documentsLeftOut], [1, 1]);
  // The confirmation of the left-out line goes; the other follows its line to its new place.
  assert.deepEqual(s.key.confirmations.map((c) => c.lineIndex), [1]);
});

test('should_keep_a_key_schedule_the_run_never_fetched_so_its_lines_stay_misses', () => {
  // The run has only the consumer schedule (10) and the page (12, set aside); the business schedule (11) was missed.
  const s = scopeKey(FILE_KEY, new Map([[1, run([F + 10], [F + 12])]]));
  assert.deepEqual(s.key.lines.map((l) => l.feeName), ['overdraft', 'wire', 'nsf']);
});

test('should_match_by_address_and_never_by_a_db1_id_below_the_file_range', () => {
  const byAddr = scopeKey(KEY, new Map([[1, run([999], [998], (id) => (id === 998 ? 'https://www.a.test/checking/' : null))]]));
  assert.deepEqual(byAddr.key.lines.map((l) => l.feeName), ['overdraft', 'wire', 'nsf']);
  // A DB1 key's ids (12) share no id space with a run's texts: an equal number does not match.
  const sameNumber = scopeKey(KEY, new Map([[1, run([10], [12])]]));
  assert.equal(sameNumber.linesLeftOut, 0);
});
