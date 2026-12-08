// Files a person supplied for institutions Magellan cannot reach (a site that refuses automated
// visitors). Atlas reads them from a folder and hands them to Rosetta like Magellan's stored
// files, labelled `person_supplied`. Nothing here trusts them more: Knox, the quote check, Darwin
// and Hamilton treat them as any fetched document. Plain code, no model, no network.
//
// Layout:  <dir>/manifest.json            [{ institutionId, file, sourceUrl, obtainedAt, contentKind?, note? }]
//          <dir>/<institutionId>/<file>   the file as the person saved it
// `sourceUrl` is where the person got it; `obtainedAt` is when (an ISO date), and stands as the
// fetch date, so Hamilton's 90-day rule holds for it too. A file with no manifest entry, an entry
// with no file, an institution not on the list, a link, or anything else in the folder is a
// named failure: nothing is read that cannot be traced, and nothing is skipped silently.
// `contentKind` is what the person saw the file is, on Magellan's list (docs/sources.md): a fee
// schedule kind makes it a primary source, as Magellan labels one; anything else is supporting.
// Left out, the file is unlabelled, and counts as a fee page (src/hamilton/publish-sources.ts).

import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { formatOf } from '../magellan/links.ts';
import { onSite, registrableDomain, siteOf } from '../magellan/site.ts';
import { CONTENT_KINDS, scheduleAudiences, sha256, type ContentKind, type InstitutionInput } from '../magellan/store.ts';
import { fileIdOf } from './fetch.ts';
import type { Failure, FileDocument } from './record.ts';

export const MANIFEST = 'manifest.json';

export interface SuppliedEntry {
  institutionId: number; file: string; sourceUrl: string; obtainedAt: string; contentKind?: ContentKind; note?: string;
}
/** `mismatches`: files read whose source address is not on the institution's own site. They are
 * read (a fee schedule may sit on a document host) but listed in the run record for a person. */
export interface SuppliedFiles { dir: string; files: FileDocument[]; failures: Failure[]; mismatches: Failure[] }

const PAGE_EXT = /\.html?$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const INSTITUTION_FOLDER = /^[1-9]\d*$/;

/** The date part names a day that exists (no 2026-02-30 or 2026-13-01): it survives a round trip. */
function realDay(iso: string): boolean {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Why one manifest entry cannot be used, or null. */
export function entryProblem(e: Partial<SuppliedEntry>, now: Date): string | null {
  if (!Number.isInteger(e?.institutionId) || (e.institutionId as number) <= 0) return 'needs a whole-number institutionId';
  if (typeof e.file !== 'string' || !e.file || /[\\/]/.test(e.file) || e.file.startsWith('.')) {
    return 'needs a plain file name (no folders) in the institution\'s folder';
  }
  let url: URL | null = null;
  try { url = new URL(String(e.sourceUrl)); } catch { /* checked below */ }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return 'needs the web address the file came from (sourceUrl)';
  const at = typeof e.obtainedAt === 'string' && ISO_DATE.test(e.obtainedAt) && realDay(e.obtainedAt)
    ? Date.parse(e.obtainedAt) : NaN;
  if (Number.isNaN(at)) return 'needs the date the person got the file (obtainedAt), as an ISO date such as 2026-12-01';
  if (at > now.getTime()) return 'obtainedAt is in the future';
  if (e.contentKind !== undefined && !CONTENT_KINDS.includes(e.contentKind)) {
    return `contentKind ${String(e.contentKind)} is not one of ${CONTENT_KINDS.join(', ')}`;
  }
  return null;
}

/** The supplied files to read beside Magellan's, with counts and failures. A supplied file whose
 * bytes Magellan already stored for the same institution is the same document: it is read once,
 * as Magellan's, and counted (`suppliedAlreadyFetched`), not failed. */
export function withSupplied(fetched: FileDocument[], supplied: SuppliedFiles | undefined) {
  if (!supplied) return { files: [] as FileDocument[], failures: [] as Failure[], mismatches: [] as Failure[], counts: {} };
  const have = new Set(fetched.map((f) => f.sourceDocumentId));
  const files = supplied.files.filter((f) => !have.has(f.sourceDocumentId));
  return {
    files, failures: supplied.failures, mismatches: supplied.mismatches,
    counts: { personSupplied: files.length, suppliedAlreadyFetched: supplied.files.length - files.length,
      suppliedNotRead: supplied.failures.length, suppliedSourceOffSite: supplied.mismatches.length },
  };
}

/** A real file or folder inside the supplied folder: not a link, and its real path is inside. */
function insideProblem(path: string, root: string, kind: 'file' | 'folder'): string | null {
  let st;
  try { st = lstatSync(path); } catch { return `no ${kind} at ${path}`; }
  if (st.isSymbolicLink()) return `${path} is a link; only real files and folders are read`;
  if (kind === 'file' ? !st.isFile() : !st.isDirectory()) return `${path} is not a ${kind}`;
  const real = realpathSync(path);
  if (!real.startsWith(root + sep)) return `${path} is outside the supplied folder`;
  return null;
}

/** The manifest's name must match the folder listing exactly, case included: on a disk that
 * ignores case, "Fees.pdf" would open "fees.pdf" and the listing would then call it unlisted. */
function exactName(dir: string, institutionId: number, file: string, listed: Set<string>): string | null {
  const names = readdirSync(join(dir, String(institutionId)));
  if (names.includes(file)) return null;
  const nfc = (s: string) => s.normalize('NFC');
  const sameForm = names.find((n) => nfc(n) === nfc(file));
  const near = sameForm ?? names.find((n) => nfc(n).toLowerCase() === nfc(file).toLowerCase());
  if (!near) return `no file at ${join(dir, String(institutionId), file)}`;
  listed.add(join(dir, String(institutionId), near)); // already failed here, by name
  if (sameForm) {
    return `the manifest's name ${file} and the file's name look the same but write an accented letter ` +
      'in two different Unicode forms (NFC and NFD); retype the name in the manifest or rename the file';
  }
  return `the manifest says ${file} but the file is named ${near}; names must match exactly`;
}

/** Reads the folder against the institution list. Every problem is a named failure. */
export function loadSuppliedFiles(dir: string, now: Date, institutions: InstitutionInput[]): SuppliedFiles {
  const out: SuppliedFiles = { dir, files: [], failures: [], mismatches: [] };
  const fail = (item: string, detail: string) => out.failures.push({ item, detail });
  let root: string;
  try { root = realpathSync(dir); } catch { fail('supplied files', `no folder at ${dir}; nothing supplied was read`); return out; }
  const manifestPath = join(dir, MANIFEST);
  const manifestBad = insideProblem(manifestPath, root, 'file');
  if (manifestBad) { fail('supplied files', `${MANIFEST}: ${manifestBad}; nothing supplied was read`); return out; }
  let entries: unknown;
  try { entries = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch (err) {
    fail('supplied files', `${manifestPath} is not JSON: ${(err as Error).message}`);
    return out;
  }
  if (!Array.isArray(entries)) { fail('supplied files', `${manifestPath} is not a list`); return out; }
  const byId = new Map(institutions.map((i) => [i.id, i]));
  const listed = new Set<string>();
  const ids = new Set<number>();
  for (const [i, raw] of entries.entries()) {
    const e = raw as Partial<SuppliedEntry>;
    const item = `supplied file ${i + 1} (${e?.institutionId}/${e?.file})`;
    const problem = entryProblem(e, now);
    if (problem) { fail(item, `not read: ${problem}`); continue; }
    const inst = byId.get(e.institutionId!);
    if (!inst) { fail(item, `not read: institution ${e.institutionId} is not in the institution list`); continue; }
    const path = join(dir, String(e.institutionId), e.file!);
    listed.add(path);
    const bad = insideProblem(join(dir, String(e.institutionId)), root, 'folder') ?? exactName(dir, e.institutionId!, e.file!, listed)
      ?? insideProblem(path, root, 'file');
    if (bad) { fail(item, `not read: ${bad}`); continue; }
    const body = readFileSync(path);
    const id = fileIdOf(e.institutionId!, sha256(body));
    if (ids.has(id)) { fail(item, 'not read: the same file is listed twice for this institution'); continue; }
    ids.add(id);
    if (!onSite(e.sourceUrl!, registrableDomain(inst.homeUrl))) {
      out.mismatches.push({ item, detail: `sourceUrl host ${siteOf(e.sourceUrl!)} is not on the institution's site ` +
        `(${siteOf(inst.homeUrl)}); read, but a person should confirm the source` });
    }
    out.files.push({
      sourceDocumentId: id, institutionId: e.institutionId!, filePath: path,
      format: formatOf(body, PAGE_EXT.test(path) ? 'text/html' : ''),
      fetchedAt: new Date(Date.parse(e.obtainedAt!)).toISOString(),
      // The address goes where Magellan's does (url), so Deming's by-source split treats it alike.
      url: e.sourceUrl!, origin: 'person_supplied', sourceUrl: e.sourceUrl!,
      ...(e.contentKind ? { role: e.contentKind === 'out_of_scope' ? 'out_of_scope'
        : scheduleAudiences(e.contentKind).length ? 'primary' : 'supporting' } : {}),
    });
  }
  checkLayout(dir, listed, fail);
  return out;
}

/** Everything in the folder must be the manifest or an institution folder of listed files.
 * Dot-entries (.git, .DS_Store) are skipped; anything else is a named failure. */
function checkLayout(dir: string, listed: Set<string>, fail: (item: string, detail: string) => void): void {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || name === MANIFEST) continue;
    const folder = join(dir, name);
    const st = lstatSync(folder);
    if (!st.isDirectory() || st.isSymbolicLink() || !INSTITUTION_FOLDER.test(name)) {
      fail(`supplied entry ${name}`, 'not read: only manifest.json and institution folders (named by id) belong here');
      continue;
    }
    for (const f of readdirSync(folder)) {
      if (f.startsWith('.')) continue;
      if (!listed.has(join(folder, f))) fail(`supplied file ${name}/${f}`, `not read: not in ${MANIFEST}, so its source and date are unknown`);
    }
  }
}
