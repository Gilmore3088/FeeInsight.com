import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narrowKey, KNOX_FAMILY_NAMES } from './narrow.ts';
import { validateKey, type KeyFile, type KeyLine } from './key-file.ts';

const line = (feeName: string, quote: string, amountUsd: number): KeyLine => ({
  institutionId: 1, textId: 9, page: null, quote, feeName, priceKind: 'flat', amountUsd, amountMaxUsd: null, ratePct: null,
  unit: 'per_item', conditions: null, product: null, audience: 'unknown', recordedBy: 'person',
});
const key: KeyFile = {
  name: 'k', kind: 'dev', status: 'sealed', drawSeed: null, drawRule: 'test.',
  institutions: [
    { institutionId: 1, name: 'A', charter: 'bank', drawRank: null, documents: [{ textId: 9, sourceDocumentId: null, url: 'u', textSha: null, fetchedAt: null }], notes: null },
    { institutionId: 2, name: 'B', charter: 'bank', drawRank: null, documents: [], notes: null },
  ],
  lines: [line('wire out', 'Wire $25.00', 25), line('nsf', 'NSF $30.00', 30), line('od daily cap', 'Max $150.00 per day', 150), line('Monthly Maintenance', 'Monthly $5.00', 5)],
  confirmations: [{ institutionId: 1, lineIndex: 3, verdict: 'agree', note: null, confirmedBy: 'James' }],
};

test('narrowing keeps only the family lines, every institution, and re-points confirmations', () => {
  const n = narrowKey(key, KNOX_FAMILY_NAMES, 'fam');
  assert.deepEqual(n.lines.map((l) => l.feeName), ['nsf', 'Monthly Maintenance']);
  assert.equal(n.institutions.length, 2);
  assert.equal(n.confirmations[0].lineIndex, 1);
  assert.equal(n.name, 'k-fam');
  assert.deepEqual(validateKey(n), []);
});
