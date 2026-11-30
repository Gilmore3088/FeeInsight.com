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
}

export interface MagellanState { institutions: Record<string, InstitutionState>; documents: DocumentRow[] }

export const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex');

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
 * database's unique key), moves its fetch date forward. A new primary demotes the old one. */
export function upsertDocument(state: MagellanState, row: DocumentRow): DocumentRow {
  const same = state.documents.find((d) => d.institutionId === row.institutionId && d.contentSha256 === row.contentSha256);
  if (row.role === 'primary') {
    for (const d of state.documents) {
      if (d.institutionId === row.institutionId && d.role === 'primary' && d !== same) {
        d.role = 'superseded';
        d.notes = [d.notes, `superseded by a new primary fetched ${row.fetchedAt}`].filter(Boolean).join('; ');
      }
    }
  }
  if (!same) { state.documents.push(row); return row; }
  // The new row's role wins, so a superseded row found again is current only if labelled so now.
  same.fetchedAt = row.fetchedAt;
  same.url = row.url;
  same.role = row.role;
  return same;
}

export type Visit = 'blocked' | 'fresh' | 'refresh' | 'find';

/** What a run should do for one institution. Blocked is never retried by Magellan: a person
 * clears it by supplying the source. Anything checked or fetched over 90 days ago is redone. */
export function visitFor(state: MagellanState, id: number, now: Date): Visit {
  const inst = state.institutions[String(id)];
  if (!inst || inst.sourceStatus === 'not_searched') return 'find';
  if (inst.sourceStatus === 'blocked_for_automation') return 'blocked';
  const old = (iso: string | null) => !iso || now.getTime() - Date.parse(iso) > FRESH_DAYS * DAY_MS;
  if (inst.sourceStatus === 'not_published') return old(inst.sourceCheckedAt) ? 'find' : 'fresh';
  const current = currentDocuments(state, id).filter((d) => d.fetchedVia === 'plain');
  if (!current.length) return 'find';
  return current.some((d) => old(d.fetchedAt)) ? 'refresh' : 'fresh';
}

export const currentDocuments = (state: MagellanState, id: number) =>
  state.documents.filter((d) => d.institutionId === id && (d.role === 'primary' || d.role === 'supporting'));

/** The review list, as the `source_review_list` view shows it. */
export function reviewList(state: MagellanState) {
  return Object.values(state.institutions)
    .filter((i) => i.sourceStatus === 'blocked_for_automation' || i.sourceStatus === 'not_published')
    .sort((a, b) => a.sourceStatus.localeCompare(b.sourceStatus) || a.id - b.id)
    .map((i) => ({ id: i.id, name: i.name, websiteUrl: i.websiteUrl, reason: i.sourceStatus, findTier: i.findTier,
      sourceCheckedAt: i.sourceCheckedAt, sourceNotes: i.sourceNotes }));
}
