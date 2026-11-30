import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyOfKeyName, keyNames, linesByFamily, narrowKey, KEY_NAMES_BY_FAMILY, KNOX_FAMILY_NAMES } from './narrow.ts';
import { FAMILIES } from '../fees/families.ts';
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

test('should_map_every_family_to_key_names_with_no_name_in_two_families', () => {
  assert.deepEqual(Object.keys(KEY_NAMES_BY_FAMILY).sort(), [...FAMILIES].sort());
  const all = keyNames(FAMILIES);
  assert.equal(new Set(all).size, all.length, 'a key name is in one family only');
  for (const f of FAMILIES) assert.ok(KEY_NAMES_BY_FAMILY[f].length > 0, f);
  for (const n of ['od daily cap', 'nsf daily cap', 'other lending fee', 'late payment', 'cash advance', 'unmapped', 'zelle fee']) assert.equal(familyOfKeyName(n), null, n);
  for (const [n, f] of [['ira termination', 'ira'], ['ach return', 'ach'], ['night deposit', 'night_deposit'], ['gift card purchase', 'gift_card'],
    ['prepaid card reload', 'gift_card'], ['courier delivery', 'courier'], ['mobile deposit', 'mobile_deposit']]) assert.equal(familyOfKeyName(n), f, n);
  assert.equal(familyOfKeyName('Safe Deposit Box'), 'safe_deposit_box');
  assert.equal(familyOfKeyName('returned mail'), 'research_copy', 'printed fee text the key records');
});

test('should_keep_the_three_family_key_the_same_as_milestone_2', () => {
  const five = keyNames(['overdraft', 'od_transfer', 'nsf', 'monthly_maintenance', 'minimum_balance']);
  assert.deepEqual([...five].sort(), [...KNOX_FAMILY_NAMES].sort());
});

test('should_count_key_lines_by_family_and_outside_every_family', () => {
  assert.deepEqual(linesByFamily(key), { outside: 2, nsf: 1, monthly_maintenance: 1 });
  const all = narrowKey(key, keyNames(FAMILIES), 'all-families');
  assert.deepEqual(all.lines.map((l) => l.feeName), ['nsf', 'Monthly Maintenance']);
});
