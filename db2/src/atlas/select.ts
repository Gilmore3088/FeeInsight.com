// Which of Magellan's stored files Atlas hands on to Knox. Magellan keeps every source it finds
// (docs/sources.md); reading the same words twice, or a file with no price in it, costs money and
// adds no fee. So a stored file is not read when, after Rosetta has turned it into text, it holds
// no price at all, or its text is the same as, or wholly inside, another file of the same
// institution that is read. Every file not read is listed with its reason in the run record;
// nothing is stored differently or thrown away. Plain code, no model.

import { normalizeText } from '../rosetta/normalize.ts';
import type { StandardSource } from '../rosetta/convert.ts';

/** Why a stored file is not read. */
export type SkipReason = 'no_price' | 'same_text' | 'contained';
export const SKIP_REASONS: SkipReason[] = ['no_price', 'same_text', 'contained'];

/** A stored file after Rosetta: its id, whose it is, its text, and Magellan's role label. */
export interface StoredFile {
  textId: number; institutionId: number; source: StandardSource; role?: string | null;
}

export interface Skipped {
  textId: number; institutionId: number; reason: SkipReason;
  readInstead: number | null;   // the file read in its place (same or containing text), if any
  chars: number;                // characters of text not read
  detail: string;
}

/** A dollar amount ("$5", "$ 5", "$.50"), a percentage ("1%", "1 percent") or a written
 * no-charge price ("free", "no charge", "no fee", "waived", "$0"): any of these is a price. */
const PRICE = /\$\s*[\d.]|\d\s*(%|percent)|\b(free|no[- ]charge|no[- ]fee|waived)\b/i;

/** One spelling for comparing two texts: Rosetta's tidy-up, any case, no white space, so a page
 * read with and without its layout, or a cell run into the next, compares the same. */
export function squashed(text: string): string {
  return normalizeText(text).toLowerCase().replace(/ /g, '');
}

const textOf = (s: StandardSource) => s.pages.map((p) => p.text).join('\n');
const altOf = (s: StandardSource) => s.pages.map((p) => p.altText ?? '').join('\n');

/** A file whose text is incomplete (a page still needs image reading, or it was not converted)
 * cannot be judged from its text, so it is always read. */
const judgeable = (s: StandardSource) => !s.needsImageReading && !s.notConverted;

export function holdsPrice(s: StandardSource): boolean {
  return PRICE.test(textOf(s)) || PRICE.test(altOf(s));
}

interface Entry { file: StoredFile; text: string; alt: string; primary: boolean }

/** Read first: the primary schedule, then the longest text, then the lower id. A file is only
 * ever left out in favour of one already chosen, so what is left out is always in what is read. */
function readOrder(a: Entry, b: Entry): number {
  return Number(b.primary) - Number(a.primary) || b.text.length - a.text.length
    || a.file.textId - b.file.textId;
}

/** The files to read and the files left out, with why. The primary schedule is always read. */
export function chooseFiles<T extends StoredFile>(files: T[]): { read: T[]; skipped: Skipped[] } {
  const skipped: Skipped[] = [];
  const left = new Set<number>();
  const skip = (f: StoredFile, reason: SkipReason, readInstead: number | null, detail: string) => {
    left.add(f.textId);
    skipped.push({
      textId: f.textId, institutionId: f.institutionId, reason, readInstead,
      chars: f.source.textChars, detail,
    });
  };
  const byInstitution = new Map<number, Entry[]>();
  for (const file of files) {
    const primary = file.role === 'primary';
    if (!primary && judgeable(file.source) && !holdsPrice(file.source)) {
      skip(file, 'no_price', null, 'no dollar amount, percentage or no-charge price in its text');
      continue;
    }
    const entry = {
      file, primary, text: squashed(textOf(file.source)), alt: squashed(altOf(file.source)),
    };
    byInstitution.set(file.institutionId, [...(byInstitution.get(file.institutionId) ?? []), entry]);
  }
  for (const entries of byInstitution.values()) {
    const chosen: Entry[] = [];
    for (const e of [...entries].sort(readOrder)) {
      const canLeave = !e.primary && judgeable(e.file.source) && e.text.length > 0;
      const same = canLeave ? chosen.find((c) => c.text === e.text) : undefined;
      const inside = canLeave && !same
        ? chosen.find((c) => c.text.includes(e.text) || c.alt.includes(e.text)) : undefined;
      if (same) skip(e.file, 'same_text', same.file.textId, `the same text as file ${same.file.textId}`);
      else if (inside) {
        skip(e.file, 'contained', inside.file.textId, `its whole text is inside file ${inside.file.textId}`);
      } else chosen.push(e);
    }
  }
  return { read: files.filter((f) => !left.has(f.textId)), skipped };
}

/** Skipped files counted by reason, for the stage counts. */
export function skipCounts(skipped: Skipped[]): Record<string, number> {
  const counts: Record<string, number> = { filesSkipped: skipped.length };
  for (const r of SKIP_REASONS) counts[`skipped_${r}`] = skipped.filter((s) => s.reason === r).length;
  counts.skippedChars = skipped.reduce((n, s) => n + s.chars, 0);
  return counts;
}
