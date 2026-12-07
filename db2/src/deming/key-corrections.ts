// Corrections to a practice key, proposed with the stored text's own words and applied only when an
// accepter on the list accepts them, one by one. Plain code, no model. A sealed key is never corrected here.
// Rules: docs/practice-key-corrections.md.

import { checkFee } from '../fees/quote-check.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { asRecord, validateKey, type KeyFile, type KeyLine } from './key-file.ts';
import type { StoredText } from './key-check.ts';

/** How a key line is found: the fields that identify it, as the key holds them today. */
export type LineMatch = Pick<KeyLine, 'institutionId' | 'feeName' | 'quote' | 'priceKind' | 'amountUsd'>;
export type LineChange = Partial<Pick<KeyLine, 'quote' | 'feeName' | 'priceKind' | 'amountUsd' | 'amountMaxUsd' |
  'ratePct' | 'unit' | 'product' | 'audience' | 'conditions'>>;

export interface Correction {
  id: string;                         // K0001, never reused
  kind: 'price' | 'missing_line' | 'quote';
  institutionId: number;
  textId: number;                     // the stored text the evidence comes from
  line: LineMatch | null;             // the line to change; null when a line is added
  change: LineChange | null;
  add: Omit<KeyLine, 'recordedBy'> | null;
  evidence: string;                   // the stored text's words, exactly
  why: string;
  decision: 'accept' | 'reject' | null; // set by an accepter
  decidedBy: string | null;           // the accepter's name, as on ACCEPTERS
  decisionReason?: string;            // why it was accepted or rejected, for audit
}

export interface CorrectionsFile { name: string; forKey: string; proposedBy: string; rule: string; corrections: Correction[] }

export interface Applied { key: KeyFile; applied: string[]; notInKey: string[]; waiting: string[]; problems: string[] }

const sameLine = (l: KeyLine, m: LineMatch) => l.institutionId === m.institutionId && l.feeName === m.feeName
  && l.quote === m.quote && l.priceKind === m.priceKind && (l.amountUsd ?? null) === (m.amountUsd ?? null);
/** Who may accept a practice-key correction. James delegated the practice-key decisions to Claude on
 * 2026-12-02 ("Can you resolve these yourself. You dont need me to validate the accuracy"), so a
 * decision Claude makes says so by name and carries its reason. No other model or name may accept.
 * This never reaches the sealed key: applyCorrections refuses any key that is not a practice key. */
export const ACCEPTERS: readonly string[] = ['James Gilmore', 'Claude for James Gilmore'];
const isAccepter = (who: string | null) => who != null && ACCEPTERS.includes(who.trim());
/** Evidence must be words of the text, not a bare price: at least 12 characters with a word in them. */
const MIN_EVIDENCE = 12;
const enoughEvidence = (e: string) => e.trim().length >= MIN_EVIDENCE && /[a-z]{3,}/i.test(e.replace(/\$[\d,.]+/g, ' '));
/** A key is the one the file was written for, or that key narrowed (its name plus "-<label>"). */
const keyFits = (keyName: string, forKey: string) => keyName === forKey || keyName.startsWith(`${forKey}-`);
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The key with every accepted correction applied; the input key is not changed. A correction
 * whose line is not in this key (a narrowed key, say) is listed, not an error. With texts, every
 * accepted correction's evidence must be in its stored text and the corrected line must pass the
 * same quote check as a reader's fee. */
export function applyCorrections(k: KeyFile, file: CorrectionsFile, texts?: Map<number, StoredText>): Applied {
  const out: Applied = { key: { ...k, lines: k.lines.map((l) => ({ ...l })) }, applied: [], notInKey: [], waiting: [], problems: [] };
  if (k.kind !== 'dev') {
    out.problems.push(`"${k.name}" is a ${k.kind} key; only a practice (dev) key is corrected here`);
    return out;
  }
  if (!keyFits(k.name, file.forKey)) {
    out.problems.push(`these corrections are for "${file.forKey}", not "${k.name}"`);
    return out;
  }
  const ids = new Set<string>();
  for (const c of file.corrections) {
    if (ids.has(c.id)) out.problems.push(`${c.id} is listed twice`);
    ids.add(c.id);
    if (c.decision !== 'accept') { if (c.decision == null) out.waiting.push(c.id); continue; }
    if (!isAccepter(c.decidedBy)) { out.problems.push(`${c.id}: an accepted correction must name a person on the list (${ACCEPTERS.join(', ')})`); continue; }
    if (!enoughEvidence(c.evidence)) { out.problems.push(`${c.id}: the evidence must be at least ${MIN_EVIDENCE} characters of the text's words, not a price alone`); continue; }
    const text = texts?.get(c.textId);
    if (texts && (!text || !flat(text.text).includes(flat(c.evidence)))) {
      out.problems.push(`${c.id}: the evidence is not in stored text ${c.textId}`);
      continue;
    }
    const quoteProblems = (l: KeyLine) => (text
      ? checkFee(asRecord(l), storedTextSource(c.textId, text.text, text.pageStarts)).problems : []);
    let changed: KeyLine | null = null;
    let before: string[] = [];
    if (c.line && c.change) {
      const hits = out.key.lines.filter((l) => sameLine(l, c.line!));
      if (hits.length === 0) { out.notInKey.push(c.id); continue; }
      if (hits.length > 1) { out.problems.push(`${c.id}: ${hits.length} lines fit; a correction must name one line`); continue; }
      if (hits[0].institutionId !== c.institutionId || hits[0].textId !== c.textId) {
        out.problems.push(`${c.id}: the line is institution ${hits[0].institutionId}, text ${hits[0].textId}, not the correction's ${c.institutionId}, text ${c.textId}`);
        continue;
      }
      before = quoteProblems(hits[0]);
      changed = Object.assign(hits[0], c.change, { recordedBy: `${hits[0].recordedBy}; corrected ${c.id} (${c.decidedBy})` });
    } else if (c.add) {
      if (c.add.institutionId !== c.institutionId || c.add.textId !== c.textId) {
        out.problems.push(`${c.id}: the added line's institution or text is not the correction's`);
        continue;
      }
      if (!out.key.institutions.some((i) => i.institutionId === c.add!.institutionId)) { out.notInKey.push(c.id); continue; }
      changed = { ...c.add, recordedBy: `${c.decidedBy} (practice-key correction ${c.id})` };
      out.key.lines.push(changed);
    } else {
      out.problems.push(`${c.id}: a correction either changes a line or adds one`);
      continue;
    }
    // A correction may not leave a quote-check problem the line did not already have. (DB1's key
    // names a fee by its family, "nsf", which the printed quote need not contain; that stays as it was.)
    const added = quoteProblems(changed).filter((p) => !before.includes(p));
    if (added.length) out.problems.push(`${c.id}: the corrected line fails the quote check: ${added.join('; ')}`);
    out.applied.push(c.id);
  }
  for (const p of validateKey(out.key)) out.problems.push(`after corrections: ${p}`);
  return out;
}
