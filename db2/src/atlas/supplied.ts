// Files a person supplied for institutions Magellan cannot reach (a site that refuses automated
// visitors). Atlas reads them from a folder and hands them to Rosetta like Magellan's stored
// files, labelled `person_supplied`. Nothing here trusts them more: Knox, the quote check, Darwin
// and Hamilton treat them as any fetched document. Plain code, no model, no network.
//
// Layout:  <dir>/manifest.json            [{ institutionId, file, sourceUrl, obtainedAt, note? }]
//          <dir>/<institutionId>/<file>   the file as the person saved it
// `sourceUrl` is where the person got it; `obtainedAt` is when (an ISO date), and stands as the
// fetch date, so Hamilton's 90-day rule holds for it too. A file with no manifest entry, or an
// entry with no file, is a failure: without a source address and date it is not read.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { formatOf } from '../magellan/links.ts';
import { sha256 } from '../magellan/store.ts';
import { fileIdOf } from './fetch.ts';
import type { Failure, FileDocument } from './record.ts';

export const MANIFEST = 'manifest.json';

export interface SuppliedEntry {
  institutionId: number; file: string; sourceUrl: string; obtainedAt: string; note?: string;
}
export interface SuppliedFiles { dir: string; files: FileDocument[]; failures: Failure[] }

const PAGE_EXT = /\.html?$/i;

/** Why one manifest entry cannot be used, or null. */
export function entryProblem(e: Partial<SuppliedEntry>, now: Date): string | null {
  if (!Number.isInteger(e?.institutionId) || (e.institutionId as number) <= 0) return 'needs a whole-number institutionId';
  if (typeof e.file !== 'string' || !e.file || /[\\/]/.test(e.file) || e.file.startsWith('.')) {
    return 'needs a plain file name (no folders) in the institution\'s folder';
  }
  let url: URL | null = null;
  try { url = new URL(String(e.sourceUrl)); } catch { /* checked below */ }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return 'needs the web address the file came from (sourceUrl)';
  const at = Date.parse(String(e.obtainedAt));
  if (typeof e.obtainedAt !== 'string' || Number.isNaN(at)) return 'needs the date the person got the file (obtainedAt)';
  if (at > now.getTime()) return 'obtainedAt is in the future';
  return null;
}

/** The supplied files to read beside Magellan's, with counts and failures. A supplied file whose
 * bytes Magellan already stored for the same institution is the same document: it is read once,
 * as Magellan's, and counted (`suppliedAlreadyFetched`), not failed. */
export function withSupplied(fetched: FileDocument[], supplied: SuppliedFiles | undefined) {
  if (!supplied) return { files: [] as FileDocument[], failures: [] as Failure[], counts: {} };
  const have = new Set(fetched.map((f) => f.sourceDocumentId));
  const files = supplied.files.filter((f) => !have.has(f.sourceDocumentId));
  return {
    files, failures: supplied.failures,
    counts: { personSupplied: files.length, suppliedAlreadyFetched: supplied.files.length - files.length,
      suppliedNotRead: supplied.failures.length },
  };
}

/** Reads the folder. Every problem is a failure with the item named; nothing is skipped silently. */
export function loadSuppliedFiles(dir: string, now: Date): SuppliedFiles {
  const out: SuppliedFiles = { dir, files: [], failures: [] };
  const fail = (item: string, detail: string) => out.failures.push({ item, detail });
  const manifestPath = join(dir, MANIFEST);
  if (!existsSync(manifestPath)) { fail('supplied files', `no ${MANIFEST} in ${dir}; nothing supplied was read`); return out; }
  let entries: unknown;
  try { entries = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch (err) {
    fail('supplied files', `${manifestPath} is not JSON: ${(err as Error).message}`);
    return out;
  }
  if (!Array.isArray(entries)) { fail('supplied files', `${manifestPath} is not a list`); return out; }
  const listed = new Set<string>();
  const ids = new Set<number>();
  for (const [i, raw] of entries.entries()) {
    const e = raw as Partial<SuppliedEntry>;
    const item = `supplied file ${i + 1} (${e?.institutionId}/${e?.file})`;
    const problem = entryProblem(e, now);
    if (problem) { fail(item, `not read: ${problem}`); continue; }
    const path = join(dir, String(e.institutionId), e.file!);
    listed.add(path);
    if (!existsSync(path) || !statSync(path).isFile()) { fail(item, `not read: no file at ${path}`); continue; }
    const body = readFileSync(path);
    const id = fileIdOf(e.institutionId!, sha256(body));
    if (ids.has(id)) { fail(item, 'not read: the same file is listed twice for this institution'); continue; }
    ids.add(id);
    out.files.push({
      sourceDocumentId: id, institutionId: e.institutionId!, filePath: path,
      format: formatOf(body, PAGE_EXT.test(path) ? 'text/html' : ''),
      fetchedAt: new Date(Date.parse(e.obtainedAt!)).toISOString(),
      origin: 'person_supplied', sourceUrl: e.sourceUrl!,
    });
  }
  for (const name of readdirSync(dir)) {
    const folder = join(dir, name);
    if (!statSync(folder).isDirectory()) continue;
    for (const f of readdirSync(folder)) {
      if (f.startsWith('.')) continue; // system files such as .DS_Store
      const path = join(folder, f);
      if (!listed.has(path)) fail(`supplied file ${name}/${f}`, `not read: not in ${MANIFEST}, so its source and date are unknown`);
    }
  }
  return out;
}
