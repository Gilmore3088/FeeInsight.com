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
import type { KeyDocument, KeyFile, KeyLine } from './key-file.ts';
import { keyLineFamily } from './narrow.ts';

/** One document of an institution in the run: its text id and the address it was fetched from. */
export interface RunDocument { textId: number; url: string | null }
/** An institution's documents in the run: those it publishes from and those set aside. */
export interface InstitutionDocuments { publishing: RunDocument[]; setAside: RunDocument[] }

export interface ScopedKey {
  key: KeyFile;
  linesLeftOut: number;          // key lines recorded from set-aside documents
  documentsLeftOut: number;      // key documents that match a set-aside document
  repeatsFolded: number;         // key lines repeating a fee another publishing document prints
}

const plain = (s: string | null) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
// The type as the scorer reads it (a line with no family takes it from its name), then the price.
// Key lines carry no rate minimum or maximum, so two rate lines differing only in those would fold.
const price = (l: KeyLine) =>
  [keyLineFamily(l) ?? `name:${plain(l.feeName)}`, l.priceKind, l.amountUsd, l.amountMaxUsd, l.ratePct].join('|');

/** One fee per institution: a key line repeating a line of another of the institution's documents
 * (same type and price, and the same quote or the same name and product) is the same fee printed
 * twice, as Knox reads it (src/knox/read.ts dedupe) and Hamilton publishes it once. The line on the
 * lowest document id stays, whatever order the key file lists them in. Two lines of one document
 * stay as the key has them. James delegated this, 2026-12-10. */
function foldRepeats(lines: KeyLine[]): boolean[] {
  const order = lines.map((_, i) => i).sort((a, b) => lines[a].textId - lines[b].textId || a - b);
  const firstDoc = new Map<string, number>();
  const keep = lines.map(() => true);
  for (const i of order) {
    const l = lines[i];
    const keys = [`q|${l.institutionId}|${price(l)}|${plain(l.quote).replace(/ /g, '')}`,
      `n|${l.institutionId}|${price(l)}|${plain(l.feeName)}|${plain(l.product)}`];
    if (keys.some((k) => firstDoc.has(k) && firstDoc.get(k) !== l.textId)) { keep[i] = false; continue; }
    for (const k of keys) if (!firstDoc.has(k)) firstDoc.set(k, l.textId);
  }
  return keep;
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
  const inScope = key.lines.map((l) => !leftOut.has(`${l.institutionId}:${l.textId}`));
  const kept = foldRepeats(key.lines.filter((_, i) => inScope[i]));
  const newIndex = new Map<number, number>();
  let at = 0, repeatsFolded = 0;
  const lines = key.lines.filter((_, i) => {
    if (!inScope[i]) return false;
    const keep = kept[at++];
    if (keep) newIndex.set(i, newIndex.size); else repeatsFolded++;
    return keep;
  });
  const confirmations = key.confirmations.flatMap((c) => {
    if (c.lineIndex == null) return [c];
    const at = newIndex.get(c.lineIndex);
    return at === undefined ? [] : [{ ...c, lineIndex: at }];
  });
  return {
    key: { ...key, institutions, lines, confirmations },
    linesLeftOut: inScope.filter((x) => !x).length, documentsLeftOut: leftOut.size, repeatsFolded,
  };
}
