// Person-supplied files: the folder and manifest are checked in plain code, and Hamilton gives
// them no special trust. No network, no model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Verdict } from '../darwin/check.ts';
import { decide, type DocumentInfo } from '../hamilton/rule.ts';
import { sha256 } from '../magellan/store.ts';
import { fileIdOf } from './fetch.ts';
import { entryProblem, loadSuppliedFiles, withSupplied } from './supplied.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Font >> endobj\n(Overdraft fee $30)\n%%EOF');
const entry = (o: object = {}) => ({ institutionId: 80, file: 'fees.pdf', sourceUrl: 'https://bank.test/fees.pdf',
  obtainedAt: '2026-11-30', ...o });

function folder(manifest: unknown, files: Record<string, string | Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'supplied-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path.split('/')[0]), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  if (manifest !== undefined) writeFileSync(join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return dir;
}

test('should_read_a_listed_file_with_its_id_format_source_and_date', () => {
  const dir = folder([entry()], { '80/fees.pdf': PDF, '80/.DS_Store': 'x' });
  const s = loadSuppliedFiles(dir, NOW);
  assert.deepEqual(s.failures, []);
  assert.deepEqual(s.files, [{
    sourceDocumentId: fileIdOf(80, sha256(PDF)), institutionId: 80, filePath: join(dir, '80', 'fees.pdf'),
    format: 'text_pdf', fetchedAt: '2026-11-30T00:00:00.000Z', origin: 'person_supplied', sourceUrl: 'https://bank.test/fees.pdf',
  }]);
});

test('should_label_a_supplied_page_as_a_web_page', () => {
  const dir = folder([entry({ file: 'fees.html' })], { '80/fees.html': '<html><p>NSF fee $30. ' + 'Words. '.repeat(100) + '</p></html>' });
  assert.equal(loadSuppliedFiles(dir, NOW).files[0].format, 'web_page');
});

test('should_refuse_entries_without_a_source_address_or_date_and_name_each_one', () => {
  assert.match(entryProblem(entry({ sourceUrl: '' }), NOW)!, /sourceUrl/);
  assert.match(entryProblem(entry({ sourceUrl: 'ftp://x/y' }), NOW)!, /sourceUrl/);
  assert.match(entryProblem(entry({ obtainedAt: 'last week' }), NOW)!, /obtainedAt/);
  assert.match(entryProblem(entry({ obtainedAt: '2027-01-01' }), NOW)!, /future/);
  assert.match(entryProblem(entry({ file: '../80/fees.pdf' }), NOW)!, /plain file name/);
  assert.match(entryProblem(entry({ institutionId: '80' }), NOW)!, /institutionId/);
  assert.equal(entryProblem(entry(), NOW), null);
});

test('should_fail_a_missing_manifest_a_missing_file_an_unlisted_file_and_a_repeat', () => {
  assert.match(loadSuppliedFiles(folder(undefined), NOW).failures[0].detail, /no manifest\.json/);
  assert.match(loadSuppliedFiles(folder('{oops'), NOW).failures[0].detail, /not JSON/);
  const s = loadSuppliedFiles(folder([entry(), entry({ file: 'gone.pdf' }), entry({ file: 'copy.pdf' })],
    { '80/fees.pdf': PDF, '80/copy.pdf': PDF, '81/stray.pdf': PDF }), NOW);
  assert.equal(s.files.length, 1);
  assert.deepEqual(s.failures.map((f) => f.detail.replace(/ at .*/, '')), [
    'not read: no file',
    'not read: the same file is listed twice for this institution',
    'not read: not in manifest.json, so its source and date are unknown',
  ]);
});

test('should_read_a_supplied_file_once_when_magellan_already_stored_the_same_bytes', () => {
  const s = loadSuppliedFiles(folder([entry()], { '80/fees.pdf': PDF }), NOW);
  const fetched = [{ ...s.files[0], origin: undefined, filePath: 'magellan/files/x.pdf' }];
  const w = withSupplied(fetched, s);
  assert.deepEqual(w.files, []);
  assert.deepEqual(w.counts, { personSupplied: 0, suppliedAlreadyFetched: 1, suppliedNotRead: 0 });
  assert.deepEqual(withSupplied(fetched, undefined).counts, {});
});

test('should_give_a_person_supplied_document_no_special_trust_in_hamilton', () => {
  // A fee Hamilton's own fixture publishes: Darwin kept it and it passes today's quote check.
  const fixtures = join(import.meta.dirname, '..', 'hamilton', 'fixtures');
  const verdicts = JSON.parse(readFileSync(join(fixtures, 'verdicts.json'), 'utf8')) as Verdict[];
  const v = verdicts.find((x) => x.record.feeName === 'NSF Fee' && x.record.institutionId === 100)!;
  const doc = (origin: DocumentInfo['origin'], fetchedAt: string): DocumentInfo =>
    ({ institutionId: v.record.institutionId, fetchedAt, origin });
  const fresh = '2026-11-30T00:00:00.000Z', old = '2026-06-01T00:00:00.000Z';
  const asFetched = decide(v, doc('stored_file', fresh), NOW);
  const asSupplied = decide(v, doc('person_supplied', fresh), NOW);
  assert.equal(asFetched.kind, 'fee');
  assert.deepEqual(asSupplied, asFetched, 'the same decision as a fetched file');
  assert.equal(decide(v, doc('person_supplied', old), NOW).kind, 'held');
  assert.equal(decide(v, doc('person_supplied', old), NOW).kind, decide(v, doc('stored_file', old), NOW).kind,
    'the 90-day rule holds the same way');
  const rejected = { ...v, verdict: 'rejected', reason: 'wrong_price' } as unknown as Verdict;
  assert.equal(decide(rejected, doc('person_supplied', fresh), NOW).kind, 'rejected', 'Darwin still decides');
});
