// Magellan's memory: what it has stored and what it found, kept in a folder. Each file is
// saved once by its SHA-256; the rows have the columns of `source_documents` and the source
// columns of `institutions` (migrations 0001 and 0002), so they load into the database as they
// are. Plain code, no model.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Format } from '../rosetta/convert.ts';

export const FRESH_DAYS = 90;
const DAY_MS = 86_400_000;

export const CONTENT_KINDS = ['consumer_fee_schedule', 'business_fee_schedule', 'combined_fee_schedule',
  'rates_and_fees_sheet', 'disclosure_booklet', 'product_page', 'comparison_chart', 'faq_page',
  'overdraft_disclosure', 'single_service_page', 'fee_change_notice', 'account_agreement',
  'cra_public_file', 'newsletter_or_handbook', 'out_of_scope', 'other'] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];
export type Role = 'primary' | 'supporting' | 'superseded' | 'out_of_scope';

/** The audiences a fee schedule covers: the primary is one schedule per audience (James, 2026-12-08). */
export function scheduleAudiences(kind: ContentKind): ('consumer' | 'business')[] {
  return kind === 'combined_fee_schedule' ? ['consumer', 'business'] : kind === 'consumer_fee_schedule' ? ['consumer']
    : kind === 'business_fee_schedule' ? ['business'] : [];
}
/** Whether a new schedule `b` replaces an old one `a`: it covers every audience `a` covered. */
const replaces = (a: ContentKind, b: ContentKind) => scheduleAudiences(a).every((x) => scheduleAudiences(b).includes(x));
export type SourceStatus = 'not_searched' | 'found' | 'assembled' | 'not_published' | 'blocked_for_automation';

/** One institution to look for, as input data. */
export interface InstitutionInput { id: number; name: string; homeUrl: string }

/** A `source_documents` row. */
export interface DocumentRow {
  institutionId: number;
  url: string;
  fetchedAt: string;
  contentSha256: string;
  mimeType: string;
  storagePath: string;        // relative to the output folder
  format: Format;
  contentKind: ContentKind;
  role: Role;
  linkStatus: 'linked' | 'orphan' | 'unknown';
  fetchedVia: 'plain' | 'browser' | 'manual';
  printedDate: string | null;
  clickPath: string | null;
  labelledBy: string;
  notes: string | null;
  // Magellan's memory, not database columns (the loader puts them in notes): set when the host
  // holding this source refused and was not the institution's own, so it is not asked again.
  refusedAt?: string | null;
  refusedHost?: string | null;
  // Runs in a row a re-fetch found this source's host busy (another site) or robots.txt forbidding
  // it. At three it is no longer retried and the institution goes on the review list.
  unavailableRuns?: number;
  // The run whose search stored this row: a row of the same search is never superseded by another
  // row of it, since superseded means an older version.
  storedInRun?: string;
}

/** The source columns of an `institutions` row. */
export interface InstitutionState {
  id: number;
  name: string;
  websiteUrl: string;
  findTier: 1 | 2 | 3 | 4 | 5 | null;
  sourceStatus: SourceStatus;
  sourceCheckedAt: string | null;
  sourceNotes: string | null;
  // The find method (prompt and search code versions) behind the last full search; see visitFor.
  findMethod?: string;
  // Magellan's memory, not database columns: the hosts the institution was seen on (where its
  // home page landed and where its stored sources sit), and how many runs in a row its site was
  // down or busy.
  seenHosts?: string[];
  // The home host and where the home page landed: only a refusal there blocks the institution.
  homeHosts?: string[];
  busyRuns?: number;
  refusedElsewhere?: string[];   // other hosts that refused a chosen source when nothing was kept
}

/** A host that refused automated visitors, kept across runs so it is never asked again. */
export interface RefusedHost { at: string; institutionId: number; reason: string }

export interface MagellanState {
  institutions: Record<string, InstitutionState>;
  documents: DocumentRow[];
  refusedHosts?: Record<string, RefusedHost>;
}

export const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex');

/** Reasons older runs stored as refusals that are not: a 429 asks us to come back later, and a
 * 401 or 403 on robots.txt only means the file could not be read, so no rules apply (RFC 9309). */
const NOT_A_REFUSAL = /answered 429\b|^robots\.txt at [^:]+: the site answered 40[13]\b/;

/** A host's stored refusal, when it still stands. */
export function standingRefusal(state: MagellanState, host: string): RefusedHost | undefined {
  const h = state.refusedHosts?.[host];
  return h && !NOT_A_REFUSAL.test(h.reason) ? h : undefined;
}

/** Whether a refusal the fetcher saw is new to the state: a host never stored, or stored under a
 * reason that no longer stands and refusing for another one now (saving a refusal outranks
 * keeping the first institution's name on it). A standing entry is left as it is, so it stays
 * with the institution that met it. */
export function newRefusal(state: MagellanState, host: string, reason: string): boolean {
  const prev = state.refusedHosts?.[host];
  return !prev || (!standingRefusal(state, host) && prev.reason !== reason);
}

export function loadState(dir: string): MagellanState {
  const path = join(dir, 'state.json');
  if (!existsSync(path)) return { institutions: {}, documents: [] };
  return JSON.parse(readFileSync(path, 'utf8')) as MagellanState;
}

/** Written to a side file first and then moved, so a crash never leaves half a state. */
export function saveState(dir: string, state: MagellanState): void {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'state.json');
  writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 1));
  renameSync(`${path}.tmp`, path);
}

/** Saves the bytes once, named by their hash. Returns the path relative to `dir`. */
export function saveFile(dir: string, body: Buffer, extension: string): string {
  const rel = join('files', `${sha256(body)}.${extension}`);
  mkdirSync(join(dir, 'files'), { recursive: true });
  if (!existsSync(join(dir, rel))) writeFileSync(join(dir, rel), body);
  return rel;
}

/** Adds a document row, or, when the same bytes are already stored for the institution (the
 * database's unique key), moves its fetch date forward. A new primary demotes an old primary whose
 * audiences it covers (a new consumer schedule replaces the old consumer one; the business one, and a
 * combined one, which still covers business, stay). Rows stored by the same search are never demoted:
 * superseded means an older version, not another current document found alongside it. A refresh
 * passes `demote: false`: it supersedes only the version it replaces, by hand. */
export function upsertDocument(state: MagellanState, row: DocumentRow, o: { demote?: boolean } = {}): DocumentRow {
  const same = state.documents.find((d) => d.institutionId === row.institutionId && d.contentSha256 === row.contentSha256);
  if (row.role === 'primary' && o.demote !== false) {
    for (const d of state.documents) {
      if (d.institutionId === row.institutionId && d.role === 'primary' && d !== same && !(row.storedInRun && d.storedInRun === row.storedInRun)
        && replaces(d.contentKind, row.contentKind)) {
        d.role = 'superseded';
        d.notes = [d.notes, `superseded by a new primary fetched ${row.fetchedAt}`].filter(Boolean).join('; ');
      }
    }
  }
  if (!same) { state.documents.push(row); return row; }
  // The new row's labels win, so a superseded row found again is current only if labelled so now,
  // and a search under a new method relabels what it finds again.
  same.fetchedAt = row.fetchedAt;
  same.url = row.url;
  same.role = row.role;
  same.contentKind = row.contentKind;
  same.labelledBy = row.labelledBy;
  same.storedInRun = row.storedInRun;
  return same;
}

export type Visit = 'blocked' | 'fresh' | 'refresh' | 'find' | 'refind';

/** Three runs in a row with the site down or busy puts an institution on the review list. */
export const BUSY_RUNS_FOR_REVIEW = 3;
/** Three runs in a row with a source's host unavailable stops retrying it and lists it for review. */
export const UNAVAILABLE_RUNS_FOR_REVIEW = 3;
const retired = (d: DocumentRow) => Boolean(d.refusedAt) || (d.unavailableRuns ?? 0) >= UNAVAILABLE_RUNS_FOR_REVIEW;

/** A source Magellan should fetch again: fetched by Magellan, over 90 days old, its host has not
 * refused, and it has not been unavailable three runs in a row. */
export function isStale(d: DocumentRow, now: Date): boolean {
  return d.fetchedVia === 'plain' && !retired(d) && now.getTime() - Date.parse(d.fetchedAt) > FRESH_DAYS * DAY_MS;
}

/** What a run should do for one institution. Blocked is never retried by Magellan under the same
 * find method: a person clears it by supplying the source. Anything checked or fetched over 90 days
 * ago is redone. When the find method (`method`, its prompt and search code versions) differs from
 * the one behind the last search, every institution is searched again ('refind'): a new method may
 * look for and label sources differently (magellan-prompt-3 looks for the business schedule too). */
export function visitFor(state: MagellanState, id: number, now: Date, method: string): Visit {
  const inst = state.institutions[String(id)];
  if (!inst || inst.sourceStatus === 'not_searched') return 'find';
  if (inst.findMethod !== method) return 'refind';
  if (inst.sourceStatus === 'blocked_for_automation') return 'blocked';
  const old = (iso: string | null) => !iso || now.getTime() - Date.parse(iso) > FRESH_DAYS * DAY_MS;
  if (inst.sourceStatus === 'not_published') return old(inst.sourceCheckedAt) ? 'find' : 'fresh';
  const current = currentDocuments(state, id).filter((d) => d.fetchedVia === 'plain');
  if (!current.length) return 'find';
  return current.some((d) => isStale(d, now)) ? 'refresh' : 'fresh';
}

export const currentDocuments = (state: MagellanState, id: number) =>
  state.documents.filter((d) => d.institutionId === id && (d.role === 'primary' || d.role === 'supporting'));

/** The review list: what the `source_review_list` view shows (blocked, not published), plus
 * institutions whose site has been down or busy for three runs and ones with a source on another
 * host that refused. A person looks at each. */
export function reviewList(state: MagellanState) {
  const refusedSource = new Set(state.documents.filter((d) => d.refusedAt).map((d) => d.institutionId));
  const unavailable = new Set(state.documents.filter((d) => !d.refusedAt && retired(d)).map((d) => d.institutionId));
  const reasonOf = (i: InstitutionState): string | null =>
    i.sourceStatus === 'not_published' && i.refusedElsewhere?.length ? 'source_host_refused'
      : i.sourceStatus === 'blocked_for_automation' || i.sourceStatus === 'not_published' ? i.sourceStatus
      : (i.busyRuns ?? 0) >= BUSY_RUNS_FOR_REVIEW ? 'site_down_or_busy'
      : refusedSource.has(i.id) ? 'source_host_refused'
      : unavailable.has(i.id) ? 'source_host_unavailable' : null;
  return Object.values(state.institutions)
    .map((i) => ({ i, reason: reasonOf(i) }))
    .filter((x): x is { i: InstitutionState; reason: string } => x.reason !== null)
    .sort((a, b) => a.reason.localeCompare(b.reason) || a.i.id - b.i.id)
    .map(({ i, reason }) => ({ id: i.id, name: i.name, websiteUrl: i.websiteUrl, reason, findTier: i.findTier,
      sourceCheckedAt: i.sourceCheckedAt, sourceNotes: i.sourceNotes,
      refusedSources: state.documents.filter((d) => d.institutionId === i.id && d.refusedAt)
        .map((d) => ({ url: d.url, host: d.refusedHost, at: d.refusedAt })),
      unavailableSources: state.documents.filter((d) => d.institutionId === i.id && !d.refusedAt && retired(d))
        .map((d) => ({ url: d.url, runs: d.unavailableRuns })) }));
}
