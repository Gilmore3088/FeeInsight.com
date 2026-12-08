// Hoovie's state list: every bank and credit union with a branch in the state, from the FDIC and
// NCUA public data. Fixtures only: nothing is fetched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCorrections, banksInState, creditUnionsInState, CU_ID_BASE, homeUrl, parseCsv, stateUniverse,
  type FdicInstitution, type FdicLocation,
} from './universe.ts';

test('parseCsv reads quoted fields with commas and doubled quotes', () => {
  const rows = parseCsv('"A","B"\r\n"1","x, y"\n"2","say ""hi"""\n');
  assert.deepEqual(rows, [{ A: '1', B: 'x, y' }, { A: '2', B: 'say "hi"' }]);
});

test('homeUrl adds https and drops paths, and refuses what is not an address', () => {
  assert.equal(homeUrl('www.example.com'), 'https://www.example.com/');
  assert.equal(homeUrl('http://Example.com/about'), 'http://example.com/');
  assert.equal(homeUrl(''), null);
  assert.equal(homeUrl('N/A'), null);
  assert.equal(homeUrl(null), null);
});

const locations: FdicLocation[] = [
  { CERT: 1, STALP: 'OR', COUNTY: 'Lane' },
  { CERT: 1, STALP: 'OR', COUNTY: 'Lane' },
  { CERT: 1, STALP: 'OR', COUNTY: 'Benton' },
  { CERT: 2, STALP: 'OR', COUNTY: 'Multnomah' },
];
const institutions: FdicInstitution[] = [
  { CERT: 1, NAME: 'First Bank', WEBADDR: 'www.first.example', STALP: 'OR', ACTIVE: 1 },
  { CERT: 2, NAME: 'Big National', WEBADDR: '', STALP: 'OH', ACTIVE: 1 },
];

test('a bank with a branch in the state is listed once, with every county', () => {
  const banks = banksInState(locations, institutions);
  assert.equal(banks.length, 2);
  assert.deepEqual(banks[0], {
    id: 1, name: 'First Bank', charter: 'bank', regulatorId: 'FDIC 1', homeUrl: 'https://www.first.example/',
    headquartersState: 'OR', counties: ['Benton', 'Lane'], branches: 3,
  });
  assert.equal(banks[1].homeUrl, null, 'no web address stays on the list with none');
});

test('a cert sent as text in one table and a number in the other still joins', () => {
  const banks = banksInState([{ CERT: '1' as unknown as number, STALP: 'OR', COUNTY: 'Lane' }], institutions);
  assert.equal(banks[0].name, 'First Bank');
});

test('a branch of a bank missing from the institution list is an error, not a silent drop', () => {
  assert.throws(() => banksInState([{ CERT: 9, STALP: 'OR', COUNTY: 'Lane' }], institutions), /9/);
});

test('credit unions come from the branch file, with their web address from FS220D', () => {
  const branches = parseCsv([
    '"CU_NUMBER","CU_NAME","PhysicalAddressStateCode","PhysicalAddressCountyName2"',
    '"10","Valley CU","OR","Lane"', '"10","Valley CU","OR","Linn"', '"11","Coast CU","WA","King"',
    '"12","River CU","OR","Clatsop"',
  ].join('\n'));
  const foicu = parseCsv('"CU_NUMBER","CU_NAME","STATE"\n"10","VALLEY CU","OR"\n"12","RIVER CU","WA"\n');
  const fs220d = parseCsv('"CU_NUMBER","Acct_891"\n"10","valley.example"\n"12",""\n');
  const cus = creditUnionsInState('OR', branches, foicu, fs220d);
  assert.deepEqual(cus.map((c) => [c.id, c.name, c.homeUrl, c.headquartersState, c.counties.join('|')]), [
    [CU_ID_BASE + 10, 'Valley CU', 'https://valley.example/', 'OR', 'Lane|Linn'],
    [CU_ID_BASE + 12, 'River CU', null, 'WA', 'Clatsop'],
  ]);
});

test('a byte-order mark does not hide the first column', () => {
  assert.deepEqual(parseCsv('\uFEFF"CU_NUMBER"\n"1"\n'), [{ CU_NUMBER: '1' }]);
});

test('an NCUA file without a needed column is an error', () => {
  const branches = parseCsv('"CU_NUMBER","CU_NAME","PhysicalAddressStateCode","PhysicalAddressCountyName2"\n"1","A","OR","Lane"\n');
  assert.throws(() => creditUnionsInState('OR', branches, parseCsv('"CU_NUMBER"\n"1"\n'), []), /FOICU has no column STATE/);
});

test('the state universe holds banks then credit unions, and no id twice', () => {
  const branches = parseCsv('"CU_NUMBER","CU_NAME","PhysicalAddressStateCode","PhysicalAddressCountyName2"\n"1","One CU","OR","Lane"\n');
  const u = stateUniverse('OR', { locations, institutions }, { branches, foicu: [], fs220d: [] });
  assert.deepEqual(u.map((e) => e.id), [1, 2, CU_ID_BASE + 1]);
});

const fix = { reason: 'r', source: 's', by: 'Claude', at: '2026-12-08' };

test('a correction replaces the home page and keeps the regulator one', () => {
  const [e] = applyCorrections(banksInState(locations.slice(0, 1), institutions), [{ id: 1, homeUrl: 'other.example', ...fix }]);
  assert.equal(e.homeUrl, 'https://other.example/');
  assert.equal(e.regulatorHomeUrl, 'https://www.first.example/');
  assert.equal(e.correction?.source, 's');
});

test('not covered keeps the institution on the list with its reason', () => {
  const u = applyCorrections(banksInState(locations, institutions), [{ id: 2, notCovered: 'no_website', ...fix }]);
  assert.equal(u.length, 2);
  assert.equal(u[1].correction?.notCovered, 'no_website');
});

test('a correction for an unknown id, twice for one id, or changing nothing is an error', () => {
  const u = banksInState(locations, institutions);
  assert.throws(() => applyCorrections(u, [{ id: 99, homeUrl: 'x.example', ...fix }]), /99/);
  assert.throws(() => applyCorrections(u, [{ id: 1, homeUrl: 'x.example', ...fix }, { id: 1, homeUrl: 'y.example', ...fix }]), /two/);
  assert.throws(() => applyCorrections(u, [{ id: 1, ...fix }]), /changes nothing/);
  assert.throws(() => applyCorrections(u, [{ id: 1, homeUrl: 'not a url', ...fix }]), /not a web address/);
});

test('a stale correction is an error: the regulator now lists the same address, or one for a no-website entry', () => {
  const u = banksInState(locations, institutions);
  assert.throws(() => applyCorrections(u, [{ id: 1, homeUrl: 'www.first.example', ...fix }]), /now lists/);
  assert.throws(() => applyCorrections(u, [{ id: 1, notCovered: 'no_website', ...fix }]), /now lists/);
  assert.throws(() => applyCorrections(u, [{ id: 2, notCovered: 'no-website' as 'no_website', ...fix }]), /must be/);
});
