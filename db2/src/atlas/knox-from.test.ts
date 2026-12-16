import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNOX_READ_VERSIONS, reuseKnox, savedKnoxProblems, type SavedKnox } from './knox-from.ts';
import { FILE_ID_BASE } from './record.ts';
import type { Doc } from './stages.ts';
import type { DocumentInfo } from '../hamilton/rule.ts';

const F = FILE_ID_BASE;
const doc = (textId: number, sha = 's') => ({ textId, institutionId: 1, fetchedAt: null, source: { fileSha256: sha } }) as unknown as Doc;
const info = (role = 'primary', origin = 'stored_file'): DocumentInfo => ({ institutionId: 1, fetchedAt: null, origin, role } as DocumentInfo);
const sources = (ids: number[], role = 'primary') => Object.fromEntries(ids.map((id) => [id, info(role)]));
function saved(ids: number[], o: Partial<SavedKnox> = {}): SavedKnox {
  return {
    runId: 'r1', model: 'm', knoxStatus: 'ok', versions: { ...KNOX_READ_VERSIONS },
    documents: ids.map((textId) => ({ textId, kept: 1, sourceSha: 's' })), sources: sources(ids),
    records: [{ family: 'nsf', record: { institutionId: 1, sourceDocumentId: ids[0], page: null, quote: 'NSF $30', feeName: 'NSF',
      category: null, priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null } as never }],
    ...o,
  };
}

test('should_return_the_saved_reads_when_everything_matches', () => {
  const k = reuseKnox(saved([F + 1, F + 2]), [doc(F + 1), doc(F + 2)], sources([F + 1, F + 2]), 'm');
  assert.equal(k.records.length, 1);
  assert.equal(k.counts.read, 2);
  assert.equal(k.counts.callsMade, 0);
});

test('should_refuse_a_run_whose_knox_did_not_read_every_document', () => {
  const s = saved([F + 1, F + 2], { documents: [{ textId: F + 1, kept: 1 }, { textId: F + 2, note: 'not read: the cycle stopped before this document' }] });
  assert.match(savedKnoxProblems(s, 'm').join(), /1 document\(s\) were not read: 1000000000002/);
  assert.throws(() => reuseKnox(s, [doc(F + 1), doc(F + 2)], sources([F + 1, F + 2]), 'm'), /not read/);
});

test('should_refuse_a_run_whose_knox_stage_stopped', () => {
  assert.match(savedKnoxProblems(saved([F + 1], { knoxStatus: 'stopped' }), 'm').join(), /Knox stage was stopped/);
});

test('should_refuse_another_model_or_version', () => {
  assert.match(savedKnoxProblems(saved([F + 1]), 'other').join(), /model m, this cycle uses other/);
  const old = saved([F + 1], { versions: { ...KNOX_READ_VERSIONS, converter: 'rosetta-convert-1' } });
  assert.match(savedKnoxProblems(old, 'm').join(), /converter was rosetta-convert-1/);
});

test('should_refuse_when_the_documents_differ_either_way', () => {
  assert.throws(() => reuseKnox(saved([F + 1]), [doc(F + 1), doc(F + 3)], sources([F + 1, F + 3]), 'm'), /not read in it: 1000000000003/);
  assert.throws(() => reuseKnox(saved([F + 1, F + 4]), [doc(F + 1)], sources([F + 1]), 'm'), /not in this cycle: 1000000000004/);
});

test('should_refuse_fees_from_a_document_not_in_this_cycle', () => {
  const s = saved([F + 1]);
  s.records[0].record.sourceDocumentId = F + 9;
  assert.throws(() => reuseKnox(s, [doc(F + 1)], sources([F + 1]), 'm'), /1 document\(s\) it has fees from/);
});

test('should_refuse_a_stored_text_whose_hash_changed_or_was_not_kept', () => {
  assert.throws(() => reuseKnox(saved([5]), [doc(5, 'other')], { 5: info('primary', 'stored_text') }, 'm'), /other text now: 5/);
  const noSha = saved([5], { documents: [{ textId: 5, kept: 1 }] });
  assert.throws(() => reuseKnox(noSha, [doc(5)], { 5: info('primary', 'stored_text') }, 'm'), /other text now/);
  const casebook = saved([5], { documents: [{ textId: 5, kept: 1 }], sources: { 5: info('primary', 'casebook') } });
  assert.equal(reuseKnox(casebook, [doc(5)], { 5: info('primary', 'casebook') }, 'm').counts.read, 1);
});

test('should_refuse_when_a_document_changed_whether_it_is_published_from', () => {
  const s = saved([F + 1, F + 2], { sources: { [F + 1]: info('primary'), [F + 2]: info('supporting') } });
  assert.throws(() => reuseKnox(s, [doc(F + 1), doc(F + 2)], sources([F + 1, F + 2]), 'm'), /changed whether they are published from: 1000000000002/);
});
