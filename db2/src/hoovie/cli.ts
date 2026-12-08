// Write one state's universe: every bank and credit union with a branch there.
//   node src/hoovie/cli.ts --state OR --ncua-dir <unzipped call report> --out <universe.json>
//     [--corrections <corrections.json>]
// --corrections: a person's corrections to the regulators' data (src/hoovie/universe.ts
// `Correction`), each with its reason and source, applied after the list is built.
// Banks are read live from the FDIC's public BankFind service. Credit unions come from the NCUA's
// quarterly call report (https://ncua.gov/analysis/credit-union-corporate-call-report-data),
// downloaded and unzipped by hand: --ncua-dir holds "Credit Union Branch Information.txt",
// FOICU.txt and FS220D.txt. Writes the list, its sources and their dates. Plain code, no model.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  applyCorrections, parseCsv, stateUniverse, type Correction, type FdicInstitution, type FdicLocation,
} from './universe.ts';

const FDIC_API = 'https://api.fdic.gov/banks';
const FDIC_PAGE = 10_000;

const { values } = parseArgs({ options: {
  state: { type: 'string' }, 'ncua-dir': { type: 'string' }, out: { type: 'string' },
  corrections: { type: 'string' },
} });
const state = values.state?.toUpperCase();
if (!state || !/^[A-Z]{2}$/.test(state) || !values['ncua-dir'] || !values.out) {
  console.error('usage: --state <two letters> --ncua-dir <unzipped NCUA call report> --out <universe.json>');
  process.exit(2);
}

/** Every row of one FDIC endpoint for a filter, page by page; refuses a short or failed read. */
async function fdicAll<T>(endpoint: string, filter: string, fields: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += FDIC_PAGE) {
    const url = `${FDIC_API}/${endpoint}?filters=${encodeURIComponent(filter)}`
      + `&fields=${fields}&limit=${FDIC_PAGE}&offset=${offset}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`FDIC ${endpoint} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = await res.json() as { data: { data: T }[]; meta: { total: number } };
    rows.push(...body.data.map((d) => d.data));
    if (rows.length >= body.meta.total) {
      if (rows.length !== body.meta.total) throw new Error(`FDIC ${endpoint}: read ${rows.length}, expected ${body.meta.total}`);
      return rows;
    }
    if (!body.data.length) throw new Error(`FDIC ${endpoint}: stopped at ${rows.length} of ${body.meta.total}`);
  }
}

const readNcua = (name: string) => parseCsv(readFileSync(join(values['ncua-dir']!, name), 'latin1'));

try {
  const readAt = new Date().toISOString();
  // The state code is quoted: OR is also a word of the filter language.
  const locations = await fdicAll<FdicLocation>('locations', `STALP:"${state}"`, 'CERT,STALP,COUNTY');
  const certs = [...new Set(locations.map((l) => l.CERT))];
  const institutions = await fdicAll<FdicInstitution>('institutions', 'ACTIVE:1', 'CERT,NAME,WEBADDR,STALP,ACTIVE');
  const branches = readNcua('Credit Union Branch Information.txt');
  const cycle = branches[0]?.CYCLE_DATE ?? null;
  const corrections: Correction[] = values.corrections
    ? JSON.parse(readFileSync(values.corrections, 'utf8')) as Correction[] : [];
  if (!Array.isArray(corrections)) throw new Error('the corrections file must be a list');
  const universe = applyCorrections(stateUniverse(state, { locations, institutions }, {
    branches, foicu: readNcua('FOICU.txt'), fs220d: readNcua('FS220D.txt'),
  }), corrections);
  const banks = universe.filter((e) => e.charter === 'bank').length;
  const out = {
    state, builtAt: readAt,
    sources: {
      banks: { from: `${FDIC_API}/locations and /institutions`, readAt, branchRows: locations.length, banks: certs.length },
      creditUnions: { from: 'NCUA call report: Credit Union Branch Information, FOICU, FS220D', cycleDate: cycle },
    },
    counts: {
      banks, creditUnions: universe.length - banks, total: universe.length,
      noHomePage: universe.filter((e) => !e.homeUrl).length,
      noHomeState: universe.filter((e) => !e.headquartersState).length,
      corrected: corrections.length,
      notCovered: universe.filter((e) => e.correction?.notCovered).length,
    },
    institutions: universe,
  };
  writeFileSync(values.out, JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(out.counts));
} catch (err) {
  console.error(`${(err as Error).name}: ${(err as Error).message}`);
  process.exit(1);
}
