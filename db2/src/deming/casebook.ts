// Deming's casebook: every confirmed mistake the pipeline made, kept as a case that must pass
// forever. One JSON file per case under db2/casebook/. Plain code, no model.
// Rules are written out in docs/casebook.md. Change them there and here together.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { PriceKind } from './score.ts';
import { figuresIn } from '../fees/quote-check.ts';
import { PRICE_KINDS } from '../fees/record.ts';
import { isFamily } from '../fees/families.ts';

export const CAUSED_BY = ['magellan', 'rosetta', 'knox', 'darwin'] as const;
export const OUTCOMES = ['present', 'absent', 'rejected'] as const;
export const CONFIRMED_HOW = ['person', 'practice-key review'] as const;
/** Institution and text ids from here up belong to texts the casebook carries from a repo
 * fixture, so they can never be mistaken for a real institution or stored text. */
export const FIXTURE_ID_FLOOR = 900_000_000;
/** The shortest excerpt line a fixture can supply, so a case cannot rest on a scrap like "$5". */
export const MIN_FIXTURE_LINE = 8;
/** The file listing every case id ever given. */
export const INDEX_FILE = 'INDEX.json';

export type Outcome = (typeof OUTCOMES)[number];

/** What the pipeline must (present) or must not (absent, rejected) produce from the text. */
export interface Expectation {
  outcome: Outcome;
  feeName: string;               // the fee as the document names it
  quote: string;                 // the words in the text that hold the fee and its price
  priceKind: PriceKind | null;   // required for present; for absent/rejected, null means any price
  amountUsd: number | null;
  amountMaxUsd: number | null;
  ratePct: number | null;
  product: string | null;        // checked only when set
  audience: string | null;
  unit: string | null;
  family: string | null;         // e.g. 'monthly_maintenance'; checked only when set
}

export interface CaseText {
  institutionId: number;
  textId: number;                // the stored text's id
  page: number | null;           // PDF page from 1; null for a web page
  excerpt: string;               // the text itself (required until DB2's stored texts are reachable)
  from: string;                  // 'stored text', or 'fixture: <repo path>' for repo fixture text
}

export interface Confirmation {
  how: (typeof CONFIRMED_HOW)[number];
  by: string;                    // the person, or the review that found it
  on: string;                    // YYYY-MM-DD
  record: string;                // where the finding is written down
}

export interface Case {
  id: string;                    // 'C0001-short-name', the same as the file name
  causedBy: (typeof CAUSED_BY)[number];
  cause: string;                 // plain words
  text: CaseText;
  expect: Expectation[];
  confirmed: Confirmation;
}

export interface Casebook { cases: Case[]; problems: string[] }

const blank = (s: unknown) => typeof s !== 'string' || s.trim() === '';
const isId = (n: unknown) => Number.isInteger(n) && (n as number) > 0;
const has = (list: number[], n: number) => list.some((v) => Math.abs(v - n) < 1e-9);
const MODEL_NAME = /claude|model|agent|session|gpt/i;

function validateExpectation(e: Expectation, n: number, excerpt: string | null): string[] {
  const p: string[] = [];
  const at = `expectation ${n}`;
  if (!OUTCOMES.includes(e.outcome)) p.push(`${at}: the outcome "${e.outcome}" is not one of ${OUTCOMES.join(', ')}`);
  if (blank(e.feeName)) p.push(`${at}: the fee name is missing`);
  if (e.family != null && !isFamily(e.family)) p.push(`${at}: the family "${e.family}" is not on the family list (src/fees/families.ts)`);
  if (blank(e.quote)) p.push(`${at}: the quote is missing`);
  else if (excerpt != null && !excerpt.includes(e.quote)) p.push(`${at}: the quote is not in the excerpt word for word`);
  if (e.priceKind == null) {
    if (e.outcome === 'present') p.push(`${at}: a fee that must be present needs its price kind`);
    if (e.amountUsd != null || e.amountMaxUsd != null || e.ratePct != null) p.push(`${at}: numbers need a price kind`);
    return p;
  }
  if (!PRICE_KINDS.includes(e.priceKind)) p.push(`${at}: the price kind "${e.priceKind}" is not on the list`);
  if (e.priceKind === 'flat' && e.amountUsd == null) p.push(`${at}: a flat fee needs an amount`);
  if (e.priceKind === 'range' && (e.amountUsd == null || e.amountMaxUsd == null)) p.push(`${at}: a range needs both ends`);
  if (e.priceKind === 'rate' && e.ratePct == null) p.push(`${at}: a rate needs a percent`);
  // Every number in a case must be printed in its quote: the casebook never invents a price.
  const f = figuresIn(e.quote ?? '');
  for (const usd of [e.amountUsd, e.amountMaxUsd]) {
    if (usd != null && !has(f.money, usd)) p.push(`${at}: $${usd} is not printed in the quote`);
  }
  if (e.ratePct != null && !has(f.percents, e.ratePct)) p.push(`${at}: ${e.ratePct}% is not printed in the quote`);
  return p;
}

/** Every problem with one case, in plain words. `root` is the repo root, used to find fixtures. */
export function validateCase(c: Case, fileName: string, root: string): string[] {
  const p: string[] = [];
  if (!/^C\d{4}-[a-z0-9-]+$/.test(c.id ?? '')) p.push('the id must look like C0001-short-name');
  if (`${c.id}.json` !== fileName) p.push(`the id "${c.id}" does not match the file name ${fileName}`);
  if (!CAUSED_BY.includes(c.causedBy)) p.push(`the agent that caused it must be one of ${CAUSED_BY.join(', ')}`);
  if (blank(c.cause)) p.push('the cause is missing');

  const t = c.text;
  if (!t || !isId(t.institutionId) || !isId(t.textId)) p.push('the text needs an institution id and a text id');
  else {
    if (t.page != null && !(Number.isInteger(t.page) && t.page >= 1)) p.push('the page must be a whole number from 1, or empty for a web page');
    // Until DB2's stored texts are reachable from here, a case carries its text itself.
    if (blank(t.excerpt)) p.push('the excerpt is missing: a case carries the text it is about');
    if (blank(t.from)) p.push('where the text comes from is missing');
    else if (t.from.startsWith('fixture:')) p.push(...validateFixture(t, root));
    else if (t.from !== 'stored text') p.push('the text must come from "stored text" or "fixture: <path>"');
    else if (t.institutionId >= FIXTURE_ID_FLOOR) p.push(`ids from ${FIXTURE_ID_FLOOR} up are kept for fixture texts`);
  }

  if (!Array.isArray(c.expect) || c.expect.length === 0) p.push('a case needs at least one expectation');
  else c.expect.forEach((e, n) => p.push(...validateExpectation(e, n, t?.excerpt ?? null)));

  const k = c.confirmed;
  if (!k || !CONFIRMED_HOW.includes(k.how)) p.push(`how it was confirmed must be one of ${CONFIRMED_HOW.join(', ')}`);
  else {
    if (blank(k.by)) p.push('who confirmed it is missing');
    else if (k.how === 'person' && MODEL_NAME.test(k.by)) p.push('a person must confirm; a model cannot');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k.on ?? '') || Number.isNaN(Date.parse(k.on))) p.push('the date it was confirmed must be YYYY-MM-DD');
    if (blank(k.record)) p.push('where the finding is written down is missing');
  }
  return p;
}

/** The whole lines of a fixture file: split at line breaks, at a written "\n" inside a code
 * string, and at HTML tags, each trimmed. */
export function fixtureLines(file: string): Set<string> {
  return new Set(file.split(/\r?\n|\\n|<[^>]*>/).map((l) => l.trim()).filter(Boolean));
}

/** A fixture text must be the repo's own words: every line of the excerpt is a whole line of the
 * fixture file, at least MIN_FIXTURE_LINE characters long, and the file is inside the repo. */
function validateFixture(t: CaseText, root: string): string[] {
  const p: string[] = [];
  if (t.institutionId < FIXTURE_ID_FLOOR || t.textId < FIXTURE_ID_FLOOR) p.push(`a fixture text uses ids from ${FIXTURE_ID_FLOOR} up`);
  if (blank(t.excerpt)) return p;
  const repo = resolve(root);
  const path = resolve(repo, t.from.slice('fixture:'.length).trim());
  const rel = relative(repo, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return [...p, `the fixture ${t.from} is outside the repo`];
  if (!existsSync(path)) return [...p, `the fixture ${rel} does not exist`];
  const lines = fixtureLines(readFileSync(path, 'utf8'));
  for (const line of t.excerpt!.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.length < MIN_FIXTURE_LINE) p.push(`the excerpt line "${line}" is shorter than ${MIN_FIXTURE_LINE} characters`);
    else if (!lines.has(line)) p.push(`the excerpt line "${line}" is not a whole line of the fixture`);
  }
  return p;
}

/** The list of every case id ever given (casebook/INDEX.json). A case is never removed and an id
 * is never reused: every listed id must have its file, and every file must be listed. */
export function validateIndex(index: unknown, cases: Case[]): string[] {
  const ids = (index as { ids?: unknown })?.ids;
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return [`${INDEX_FILE} must hold {"ids": [...]}`];
  const p: string[] = [];
  const have = new Set(cases.map((c) => c.id));
  const listed = new Set(ids);
  if (listed.size !== ids.length) p.push(`${INDEX_FILE} lists an id twice`);
  const numbers = ids.map((id) => Number(/^C(\d{4})-/.exec(id)?.[1] ?? NaN));
  if (numbers.some((n, i) => !(n > (numbers[i - 1] ?? 0)))) p.push(`${INDEX_FILE}: case numbers must rise, so no number is used twice`);
  for (const id of ids) if (!have.has(id)) p.push(`case ${id} is listed in ${INDEX_FILE} but its file is missing; a case is never removed`);
  for (const id of have) if (!listed.has(id)) p.push(`case ${id} is not listed in ${INDEX_FILE}`);
  return p;
}

/** Every case under `dir`, one per .json file, in file-name order, with every problem found. */
export function loadCasebook(dir: string, root: string): Casebook {
  const out: Casebook = { cases: [], problems: [] };
  if (!existsSync(dir)) return { cases: [], problems: [`the casebook folder ${dir} does not exist`] };
  const ids = new Set<string>();
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== INDEX_FILE).sort()) {
    let c: Case;
    try { c = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Case; }
    catch (err) { out.problems.push(`${name}: not valid JSON (${(err as Error).message})`); continue; }
    const problems = validateCase(c, name, root);
    if (ids.has(c.id)) problems.push('the id is used twice');
    ids.add(c.id);
    out.problems.push(...problems.map((q) => `${name}: ${q}`));
    out.cases.push(c);
  }
  const indexPath = join(dir, INDEX_FILE);
  if (!existsSync(indexPath)) out.problems.push(`${INDEX_FILE} is missing: it lists every case id ever given`);
  else {
    try { out.problems.push(...validateIndex(JSON.parse(readFileSync(indexPath, 'utf8')), out.cases)); }
    catch (err) { out.problems.push(`${INDEX_FILE}: not valid JSON (${(err as Error).message})`); }
  }
  return out;
}

/** The casebook's own texts in the shape Knox's CLI reads (text id to institution, text, pages),
 * so a run of the pipeline on them can be checked. */
export function casebookTexts(cases: Case[]): Record<string, { institutionId: number; text: string; pageStarts: null }> {
  const out: Record<string, { institutionId: number; text: string; pageStarts: null }> = {};
  for (const c of cases) {
    if (c.text.excerpt) out[c.text.textId] = { institutionId: c.text.institutionId, text: c.text.excerpt, pageStarts: null };
  }
  return out;
}
