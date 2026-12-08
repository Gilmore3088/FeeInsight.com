// Hoovie, first piece: the list of every bank and credit union with at least one branch in a state,
// from the regulators' public data (FDIC BankFind for banks, the NCUA call report for credit
// unions). Branches, not headquarters, so a national bank with branches in the state is on it.
// Plain code, no model. An institution with no web address stays on the list with none, so nothing
// is dropped silently; it goes on Magellan's review list.

/** Credit union ids are the NCUA charter number plus this, so they never meet an FDIC cert. */
export const CU_ID_BASE = 10_000_000;

export type Charter = 'bank' | 'credit_union';

export interface UniverseEntry {
  id: number;
  name: string;
  charter: Charter;
  regulatorId: string;            // "FDIC <cert>" or "NCUA <charter number>"
  homeUrl: string | null;
  headquartersState: string | null;
  counties: string[];             // counties of its branches in the state, sorted
  branches: number;               // its branch rows in the state
  correction?: Correction;        // a person's correction to the regulator's data, when there is one
  regulatorHomeUrl?: string | null; // the regulator's web address, kept when a correction replaced it
}

/** A person's correction to one institution, kept in a file beside the universe with its source.
 * `homeUrl` replaces the regulator's address; `notCovered` keeps the institution on the list but
 * says why no fee source will be sought (no website, or out of scope such as a trust company). */
export interface Correction {
  id: number;
  homeUrl?: string | null;
  notCovered?: 'no_website' | 'out_of_scope';
  reason: string;
  source: string;
  by: string;
  at: string;
}

export interface FdicLocation { CERT: number; STALP: string; COUNTY: string | null }
export interface FdicInstitution { CERT: number; NAME: string; WEBADDR: string | null; STALP: string; ACTIVE: number }

export type CsvRow = Record<string, string>;

/** Reads the NCUA's quoted CSV: a header row, then one row per line. */
export function parseCsv(text: string): CsvRow[] {
  const records: string[][] = [];
  let field = '', row: string[] = [], quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) records.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); records.push(row); }
  const [header, ...rest] = records;
  if (!header) return [];
  header[0] = header[0].replace(/^\uFEFF|^ï»¿/, ''); // a byte-order mark, read as UTF-8 or latin1
  return rest.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** A regulator's web address as a home page, or null when it is not one. */
export function homeUrl(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim();
  if (!t || !/\./.test(t) || /\s/.test(t)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    return `${u.protocol}//${u.host.toLowerCase()}/`;
  } catch {
    return null;
  }
}

const sortedUnique = (xs: (string | null | undefined)[]) =>
  [...new Set(xs.map((x) => (x ?? '').trim()).filter(Boolean))].sort();

/** Banks with a branch in the state. Every branch's bank must be in `institutions`. */
export function banksInState(locations: FdicLocation[], institutions: FdicInstitution[]): UniverseEntry[] {
  // The FDIC sends CERT as a number in one table and as text in another.
  const byCert = new Map(institutions.map((i) => [Number(i.CERT), i]));
  const branches = new Map<number, FdicLocation[]>();
  for (const l of locations) branches.set(Number(l.CERT), [...(branches.get(Number(l.CERT)) ?? []), l]);
  const missing = [...branches.keys()].filter((c) => !byCert.has(c));
  if (missing.length) {
    throw new Error(`FDIC branches whose bank is not in the institution list: certs ${missing.join(', ')}`);
  }
  return [...branches.entries()].sort(([a], [b]) => a - b).map(([cert, ls]) => {
    const inst = byCert.get(cert)!;
    return {
      id: cert, name: inst.NAME.trim(), charter: 'bank', regulatorId: `FDIC ${cert}`,
      homeUrl: homeUrl(inst.WEBADDR), headquartersState: inst.STALP || null,
      counties: sortedUnique(ls.map((l) => l.COUNTY)), branches: ls.length,
    };
  });
}

/** A file with rows but without a needed column is an error, so a column never empties quietly. */
function requireColumns(file: string, rows: CsvRow[], columns: string[]): void {
  if (!rows.length) return;
  const missing = columns.filter((c) => !(c in rows[0]));
  if (missing.length) throw new Error(`NCUA ${file} has no column ${missing.join(', ')}`);
}

/** Credit unions with a branch in the state, from the call report's branch, FOICU and FS220D files. */
export function creditUnionsInState(
  state: string, branchRows: CsvRow[], foicu: CsvRow[], fs220d: CsvRow[],
): UniverseEntry[] {
  requireColumns('branch file', branchRows,
    ['CU_NUMBER', 'CU_NAME', 'PhysicalAddressStateCode', 'PhysicalAddressCountyName2']);
  requireColumns('FOICU', foicu, ['CU_NUMBER', 'STATE']);
  requireColumns('FS220D', fs220d, ['CU_NUMBER', 'Acct_891']);
  const inState = branchRows.filter((r) => r.PhysicalAddressStateCode === state);
  const byCu = new Map<string, CsvRow[]>();
  for (const r of inState) byCu.set(r.CU_NUMBER, [...(byCu.get(r.CU_NUMBER) ?? []), r]);
  const hq = new Map(foicu.map((r) => [r.CU_NUMBER, r.STATE]));
  const web = new Map(fs220d.map((r) => [r.CU_NUMBER, r.Acct_891]));
  return [...byCu.entries()].sort(([a], [b]) => Number(a) - Number(b)).map(([cu, rows]) => {
    const n = Number(cu);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`NCUA branch row with a bad CU_NUMBER: "${cu}"`);
    return {
      id: CU_ID_BASE + n, name: rows[0].CU_NAME, charter: 'credit_union', regulatorId: `NCUA ${n}`,
      homeUrl: homeUrl(web.get(cu)), headquartersState: hq.get(cu) || null,
      counties: sortedUnique(rows.map((r) => r.PhysicalAddressCountyName2)), branches: rows.length,
    };
  });
}

/** The state's universe: banks, then credit unions. */
export function stateUniverse(
  state: string,
  fdic: { locations: FdicLocation[]; institutions: FdicInstitution[] },
  ncua: { branches: CsvRow[]; foicu: CsvRow[]; fs220d: CsvRow[] },
): UniverseEntry[] {
  const all = [
    ...banksInState(fdic.locations.filter((l) => l.STALP === state), fdic.institutions),
    ...creditUnionsInState(state, ncua.branches, ncua.foicu, ncua.fs220d),
  ];
  const seen = new Set<number>();
  for (const e of all) {
    if (seen.has(e.id)) throw new Error(`id ${e.id} appears twice in the ${state} universe`);
    seen.add(e.id);
  }
  return all;
}

const NOT_COVERED = ['no_website', 'out_of_scope'];

/** Applies a person's corrections. A corrected address keeps only its site (scheme and host). An unknown id, a second correction for one id, or a correction
 * that changes nothing is an error, so a stale correction file never passes quietly. */
export function applyCorrections(universe: UniverseEntry[], corrections: Correction[]): UniverseEntry[] {
  const byId = new Map<number, Correction>();
  for (const c of corrections) {
    if (byId.has(c.id)) throw new Error(`two corrections for institution ${c.id}`);
    if (!c.reason || !c.source || !c.by || !c.at) throw new Error(`correction for ${c.id} needs reason, source, by and at`);
    if (c.homeUrl === undefined && !c.notCovered) throw new Error(`correction for ${c.id} changes nothing`);
    if (c.notCovered && !NOT_COVERED.includes(c.notCovered)) {
      throw new Error(`correction for ${c.id}: notCovered must be ${NOT_COVERED.join(' or ')}`);
    }
    byId.set(c.id, c);
  }
  const ids = new Set(universe.map((e) => e.id));
  const unknown = [...byId.keys()].filter((id) => !ids.has(id));
  if (unknown.length) throw new Error(`corrections for institutions not in the universe: ${unknown.join(', ')}`);
  return universe.map((e) => {
    const c = byId.get(e.id);
    if (!c) return e;
    if (c.notCovered === 'no_website' && e.homeUrl) {
      throw new Error(`correction for ${c.id} says no website, but the regulator now lists ${e.homeUrl}`);
    }
    if (c.homeUrl === undefined) return { ...e, correction: c };
    const fixed = c.homeUrl === null ? null : homeUrl(c.homeUrl);
    if (c.homeUrl !== null && !fixed) throw new Error(`correction for ${c.id}: "${c.homeUrl}" is not a web address`);
    if (fixed === e.homeUrl) throw new Error(`correction for ${c.id}: the regulator now lists ${fixed} itself`);
    return { ...e, homeUrl: fixed, regulatorHomeUrl: e.homeUrl, correction: c };
  });
}
