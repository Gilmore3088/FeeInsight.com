// The answer key cut to the documents fees are published from (src/hamilton/publish-sources.ts),
// so the final score asks only what publishing promises: every fee on an institution's fee
// schedules, or on its fee pages when it publishes no schedule. Key lines recorded from documents
// the run fetched and set aside leave the final score; they are not misses there. Knox's own score and the all-sources
// score still use the whole key. Plain code, no model. James, 2026-12-08.
//
// The publishing documents come from the documents' labels alone, never from the fees read, so
// the reader cannot change which key lines it is scored on.

import { FILE_ID_BASE } from '../atlas/record.ts';
import { sameAddress } from './by-source.ts';
import type { KeyDocument, KeyFile } from './key-file.ts';

/** One document of an institution in the run: its text id and the address it was fetched from. */
export interface RunDocument { textId: number; url: string | null }
/** An institution's documents in the run: those it publishes from and those set aside. */
export interface InstitutionDocuments { publishing: RunDocument[]; setAside: RunDocument[] }

export interface ScopedKey {
  key: KeyFile;
  linesLeftOut: number;          // key lines recorded from set-aside documents
  documentsLeftOut: number;      // key documents that match a set-aside document
}

/** A key document is a run document when the ids match (a key built from the run's stored files
 * uses the file's id, at or above FILE_ID_BASE; a DB1 copy's ids are another id space, so they are
 * matched by address only) or the addresses match. */
function matches(kd: KeyDocument, docs: RunDocument[]): boolean {
  const addr = sameAddress(kd.url);
  return docs.some((d) => (d.textId >= FILE_ID_BASE && (d.textId === kd.textId || d.textId === kd.sourceDocumentId))
    || (addr !== '' && sameAddress(d.url) === addr));
}

/** The key with the lines of each institution's set-aside documents left out. Only a key document
 * the run fetched and set aside is cut: one the run never fetched (a schedule Magellan missed) or
 * cannot match stays, so its lines remain misses and a miss never raises the score. */
export function scopeKey(key: KeyFile, runDocs: Map<number, InstitutionDocuments>): ScopedKey {
  const leftOut = new Set<string>();
  for (const inst of key.institutions) {
    const own = runDocs.get(inst.institutionId);
    if (!own?.setAside.length) continue;
    for (const kd of inst.documents) {
      if (matches(kd, own.setAside) && !matches(kd, own.publishing)) leftOut.add(`${inst.institutionId}:${kd.textId}`);
    }
  }
  const institutions = key.institutions.map((inst) => ({
    ...inst, documents: inst.documents.filter((kd) => !leftOut.has(`${inst.institutionId}:${kd.textId}`)),
  }));
  const newIndex = new Map<number, number>();
  const lines = key.lines.filter((l, i) => {
    const keep = !leftOut.has(`${l.institutionId}:${l.textId}`);
    if (keep) newIndex.set(i, newIndex.size);
    return keep;
  });
  const confirmations = key.confirmations.flatMap((c) => {
    if (c.lineIndex == null) return [c];
    const at = newIndex.get(c.lineIndex);
    return at === undefined ? [] : [{ ...c, lineIndex: at }];
  });
  return {
    key: { ...key, institutions, lines, confirmations },
    linesLeftOut: key.lines.length - lines.length, documentsLeftOut: leftOut.size,
  };
}
