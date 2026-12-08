// Deming's step audit, part 3: trace every key line, and every reader fee the key has no line
// for, to the first step where it went right or wrong. Plain code, no model, and Deming's own
// pairing rule (`score.ts`), unchanged. Rules are in docs/audit.md.

import {
  familyOf, familyWords, judgeInstitution, judgePair, overlap, SAME_FEE, samePrice, unitsClash, words, type FeeLine,
} from '../deming/score.ts';
import { innerQuote } from '../deming/same-line.ts';
import { keyFeeLines, type KeyFile } from '../deming/key-file.ts';
import { familyFeeLines, priceKey, type FeeRecord } from '../fees/record.ts';
import { keyDefect, LOAN, noFeeName, outOfScope, ownCell, ownName } from './key-side.ts';
import { bestFound, pageOf, shown, squash, type DocView, type Found, type KnoxDocReport, type Squashed } from './text.ts';

export const STEPS = ['scope', 'key', 'magellan', 'rosetta', 'knox_excerpt', 'knox_read', 'darwin', 'deming'] as const;
export type Step = (typeof STEPS)[number];

export interface Row { family: string; record: FeeRecord; verdict?: 'kept' | 'rejected'; reason?: string }

export interface LineTrace {
  index: number;                 // the line's place in the key's `lines`
  scope: string | null;          // why the key line is outside what DB2 reads, matched or not
  institutionId: number;
  family: string | null;
  feeName: string;
  quote: string;
  price: string;
  outcome: 'matched' | 'lost' | 'unscored';
  step: Step | null;             // the first step that went wrong; null when matched or unscored
  reason: string | null;
  detail: string | null;         // what each side recorded, when the reason is a difference
  magellan: { documents: number; printed: Found };
  rosetta: { printed: Found; page: number | null; method: string | null; ocrConfidence: number | null; lowConfidence: boolean | null; unreadPages: number };
  knoxExcerpt: { firstMessage: boolean; search: boolean; secondLook: boolean | null };
  knoxRead: { reported: 'paired' | 'wrong_price' | 'same_line' | 'dropped' | 'none'; feeName?: string; family?: string | null; unit?: string | null; price?: string; problem?: string };
  darwin: { verdict: string; reason: string } | null;
  deming: 'matched' | 'wrong_price' | 'not_paired';
}

export interface ExtraTrace {
  institutionId: number; family: string | null; feeName: string; quote: string; price: string;
  step: Step;                    // where it came from: Knox's read, the scorer, or the key
  couldStop: Step[];             // a later step that could have stopped it
  reason: string;
  detail: string | null;
  darwin: string;                // Darwin's reason for keeping it
}

export interface InstitutionInput {
  institutionId: number;
  key: KeyFile;
  keyIndexes: number[];          // this institution's lines in `key.lines`
  docs: DocView[];
  ownTexts: Map<number, Squashed[]>; // squashed pages of each key text the run has
  knox: Row[];                   // Knox's kept fees from these documents
  verdicts: Row[];               // Darwin's verdicts on them
  reports: KnoxDocReport[];
  notFetched: string | null;     // why Magellan stored nothing, when it says (its review list)
}

export function priceText(l: FeeLine): string {
  const usd = (n: number | null | undefined) => `$${(n ?? 0).toFixed(2)}`;
  switch (l.priceKind) {
    case 'flat': return usd(l.amountUsd);
    case 'range': return `${usd(l.amountUsd)} to ${usd(l.amountMaxUsd)}`;
    case 'rate': return `${l.ratePct}%`;
    default: return l.priceKind;
  }
}

/** True when two quotes are one printed line: the same words, alike by the scorer's own measure,
 * or one sits inside the other (from the start of a cell, or whole) and names a fee by itself. */
export function sameLine(a: string, b: string): boolean {
  const x = squash(a), y = squash(b);
  if (!x || !y) return false;
  if (x === y || overlap(a, b) >= SAME_FEE) return true;
  const inner = innerQuote(a, b) ?? (x.includes(y) ? b : y.includes(x) ? a : null);
  return inner != null && !noFeeName(inner);
}

/** A reader fee stands on a key line's printed line. When the two quotes are alike (the same words,
 * or 60% alike) any difference in family, unit or price is a misreading. When one quote only sits
 * inside a longer one that runs on over several fees, the reader fee counts only at the key's
 * price and not in another known family: otherwise it is another fee on the run-on line. */
function onKeyLine(k: FeeLine, r: FeeLine): boolean {
  if (!sameLine(k.quote, r.quote)) return false;
  const alike = squash(k.quote) === squash(r.quote) || overlap(ownCell(k.quote, k), r.quote) >= SAME_FEE;
  const kf = familyOf(k, true), rf = familyOf(r, false);
  if (!alike && ((kf && rf && kf !== rf) || !samePrice(k, r))) return false;
  return misread(k, r) == null || sameFeeName(k, r);
}

// Words that say how often a fee is charged, not which fee it is.
const UNIT_WORDS = new Set(['per', 'item', 'each', 'month', 'monthly', 'day', 'daily', 'year', 'yearly', 'annual', 'hour', 'time', 'occurrence']);
const nameSet = (t: string) => new Set([...words(t)].filter((w) => /^[a-z]{2,}$/.test(w) && !UNIT_WORDS.has(w)));

/** True when the reader's fee name names the key line's fee: every word of the key's own name
 * (brackets, conditions, filler and unit words aside) is in the reader's name, and the reader's
 * name adds no word beyond the two families' own words. Only then is a difference in family, unit
 * or price Knox's misreading. A fee whose name adds a word ("One Plus Banking Fax" beside "One
 * Plus Banking", "Foreign Item Returned" beside "Returned Item Fee") or lacks one ("Replacement
 * Debit Card" beside "Emergency Card Replacement") is another fee on the line. A key line whose
 * own name holds no such word falls back to the two names being 60% alike. */
export function sameFeeName(k: FeeLine, r: FeeLine): boolean {
  const own = nameSet(ownName(k.quote, k)), theirs = nameSet(r.feeName);
  if (!own.size) return overlap(ownName(k.quote, k), r.feeName) >= SAME_FEE;
  const kf = familyOf(k, true), rf = familyOf(r, false);
  const family = new Set([...(kf ? familyWords(kf) : []), ...(rf ? familyWords(rf) : [])]);
  return [...own].every((w) => theirs.has(w)) && [...theirs].every((w) => own.has(w) || family.has(w));
}

const rowKey = (r: Row) => `${r.record.sourceDocumentId}|${r.family}|${r.record.feeName}|${r.record.quote}|${priceKey(r.record)}`;

/** Which scorer rule keeps a key line and a reader fee of one family, unit and price apart. */
function scorerRule(k: FeeLine, r: FeeLine, taken: boolean): string {
  if (judgePair(k, r)) return taken ? 'the fee was paired with another key line (twin key line)' : 'paired away';
  if (k.product && r.product && overlap(k.product, r.product) === 0) return 'scorer: the products differ';
  return 'scorer: under 60% alike and the name test fails';
}

/** Why a reader fee on a key line's printed line does not stand for it (a reason, and what each
 * side recorded), or null when it does. */
function misread(k: FeeLine, r: FeeLine): { reason: string; detail: string } | null {
  const kf = familyOf(k, true), rf = familyOf(r, false);
  if (kf && rf && kf !== rf) return { reason: 'filed under another family than the key\'s', detail: `reader ${rf}, key ${kf}` };
  if (unitsClash(k, r, kf === rf ? kf : null)) return { reason: 'another unit than the key\'s', detail: `reader ${r.unit}, key ${k.unit}` };
  if (!samePrice(k, r)) {
    const detail = `reader ${priceText(r)}, key ${priceText(k)}`;
    return { reason: k.priceKind === 'free' ? 'a free entry the key records as its own line' : 'another price than the key\'s', detail };
  }
  return null;
}

export interface DarwinCounts { matched: number; matchedKept: number; extras: number; extrasRejected: number }

export function traceInstitution(input: InstitutionInput): { lines: LineTrace[]; extras: ExtraTrace[]; darwin: DarwinCounts } {
  const { key, keyIndexes, docs } = input;
  const all = keyFeeLines(key);
  const kl = keyIndexes.map((i) => all[i]);
  const scoredIdx = keyIndexes.filter((i) => key.lines[i].priceKind !== 'varies');
  const knoxLines = familyFeeLines(input.knox);
  const finalRows = input.verdicts.filter((v) => v.verdict === 'kept');
  const finalLines = familyFeeLines(finalRows);
  const jK = judgeInstitution(kl, knoxLines);
  const jF = judgeInstitution(kl, finalLines);
  const verdictOf = new Map<string, Row>();
  for (const v of input.verdicts) verdictOf.set(rowKey(v), v);
  const dropped = input.reports.flatMap((r) => r.dropped ?? []);

  const lines: LineTrace[] = [];
  keyIndexes.forEach((i) => {
    const l = key.lines[i], k = all[i];
    const s = scoredIdx.indexOf(i);
    const t: LineTrace = {
      index: i, institutionId: l.institutionId, family: familyOf(k, true), feeName: l.feeName, quote: l.quote,
      price: priceText(k), outcome: 'lost', step: null, reason: null, detail: null, scope: null,
      magellan: { documents: docs.length, printed: bestFound(docs, l.quote, (d) => d.pages.flatMap((p) => p.anyTexts)) },
      rosetta: {
        printed: bestFound(docs, l.quote, (d) => d.pages.flatMap((p) => p.texts)), page: null, method: null, ocrConfidence: null,
        lowConfidence: null, unreadPages: docs.reduce((n, d) => n + d.unreadPages, 0),
      },
      knoxExcerpt: {
        firstMessage: docs.some((d) => shown(bestFound([d], l.quote, () => [d.firstMessage]))),
        search: docs.some((d) => shown(bestFound([d], l.quote, () => [d.searches]))),
        secondLook: docs.some((d) => d.secondLook != null) ? docs.some((d) => d.secondLook != null && shown(bestFound([d], l.quote, () => [d.secondLook!]))) : null,
      },
      knoxRead: { reported: 'none' }, darwin: null, deming: 'not_paired',
    };
    const pg = pageOf(docs, l.quote);
    if (pg) Object.assign(t.rosetta, { page: pg.page, method: pg.method, ocrConfidence: pg.confidence, lowConfidence: pg.lowConfidence });
    const lose = (step: Step, reason: string, detail: string | null = null) => { if (!t.step) Object.assign(t, { step, reason, detail }); };
    if (s < 0) { t.outcome = 'unscored'; t.reason = 'the key records its price as varies, so it is not scored'; lines.push(t); return; }

    // What the reader did with it: Knox's pair, else a fee of Knox's on the same printed line.
    const kp = jK.pairs.find((p) => p.k === s);
    const onLine = knoxLines.map((r, n) => ({ r, n })).filter(({ r }) => onKeyLine(k, r));
    const right = kp && samePrice(k, knoxLines[kp.r]) ? kp.r : onLine.find(({ r }) => misread(k, r) == null)?.n;
    // The scorer's pair at another price is Knox's misreading only when the names name one fee.
    const wrongPrice = kp && sameFeeName(k, knoxLines[kp.r]) ? kp.r : undefined;
    const read = right ?? wrongPrice ?? onLine[0]?.n;
    if (read != null) {
      const r = knoxLines[read];
      const reported = kp && read === kp.r ? (samePrice(k, r) ? 'paired' : 'wrong_price') : 'same_line';
      t.knoxRead = { reported, feeName: r.feeName, family: r.family, unit: r.unit, price: priceText(r) };
      const v = verdictOf.get(rowKey(input.knox[read]));
      if (v) t.darwin = { verdict: v.verdict ?? 'kept', reason: v.reason ?? '' };
    } else {
      const d = dropped.find((x) => sameLine(l.quote, x.quote));
      if (d) t.knoxRead = { reported: 'dropped', feeName: d.feeName, problem: d.problems[0] };
    }
    const fp = jF.pairs.find((p) => p.k === s);
    t.deming = fp ? (samePrice(k, finalLines[fp.r]) ? 'matched' : 'wrong_price') : 'not_paired';
    t.scope = outOfScope(l);
    if (t.deming === 'matched') { t.outcome = 'matched'; lines.push(t); return; }

    // Lost: the first step that went wrong, the key's own errors first.
    if (t.scope) lose('scope', t.scope);
    const defect = keyDefect(l, input.ownTexts.get(l.textId));
    if (defect) lose('key', defect);
    if (!docs.length) lose('magellan', `no document stored for the institution${input.notFetched ? ` (${input.notFetched})` : ''}`);
    if (t.magellan.printed === 'none') {
      if (t.rosetta.unreadPages) lose('rosetta', 'in no text read; the documents have scanned pages not read, which may hold it');
      lose('magellan', 'documents stored, none prints the quote');
    }
    if (!shown(t.rosetta.printed)) {
      if (t.rosetta.printed === 'apart' || t.magellan.printed === 'apart') lose('rosetta', 'name and price printed apart (columns split)');
      const ocr = docs.some((d) => d.pages.some((p) => p.method === 'ocr_tesseract' && p.lowConfidence));
      lose('rosetta', ocr ? 'only on a page read by OCR under its confidence floor' : 'only on a page marked for image reading');
    }
    const seen = t.knoxExcerpt.firstMessage || t.knoxExcerpt.search || t.knoxExcerpt.secondLook === true || read != null || t.knoxRead.reported === 'dropped';
    if (!seen) {
      const whole = docs.some((d) => shown(bestFound([d], l.quote, () => [d.wholeExcerpt])));
      lose('knox_excerpt', whole ? 'cut by the first message\'s length limit' : 'no family word near the line, so not in the first message');
    }
    if (read == null) {
      const problem = t.knoxRead.problem?.replace(/\$[\d,.]+/g, '$x').replace(/"[^"]*"/g, '"…"');
      lose('knox_read', t.knoxRead.reported === 'dropped' ? `dropped by the quote check: ${problem}`
        : t.knoxExcerpt.secondLook ? 'nothing reported on the line, though the second look showed it' : 'nothing reported on the line');
    } else if (right == null) {
      const m = misread(k, knoxLines[read]) ?? { reason: 'another price than the key\'s', detail: `reader ${t.knoxRead.price}, key ${t.price}` };
      lose('knox_read', m.reason, m.detail);
    }
    if (t.darwin?.verdict === 'rejected') lose('darwin', `rejected as ${t.darwin.reason}`);
    if (!t.step) {
      const r = knoxLines[read!];
      const taken = jF.pairs.some((p) => p.k !== s && squash(finalLines[p.r].quote) === squash(r.quote) && samePrice(finalLines[p.r], r));
      lose('deming', t.deming === 'wrong_price' ? 'paired with a fee at another price' : scorerRule(k, r, taken));
    }
    lines.push(t);
  });

  // Reader fees the key has no line for (extras), and Darwin's decisions against the key.
  const paired = new Set([...jF.pairs.map((p) => p.r), ...jF.unscored.map((p) => p.r)]);
  const extras: ExtraTrace[] = [];
  finalLines.forEach((r, n) => {
    if (paired.has(n)) return;
    const e = classifyExtra(r, n, { input, kl, jF, finalLines });
    extras.push({
      institutionId: input.institutionId, family: r.family ?? null, feeName: r.feeName, quote: r.quote, price: priceText(r),
      detail: null, ...e, darwin: finalRows[n].reason ?? '',
    });
  });
  // Darwin's own two numbers: of Knox's fees that pair with a key line at its price, how many it
  // kept; of Knox's fees that pair with none (Knox's extras), how many it rejected.
  const knoxMatched = new Set(jK.pairs.filter((p) => samePrice(knoxLines[p.r], jK.scoredKey[p.k])).map((p) => p.r));
  const knoxPaired = new Set([...jK.pairs.map((p) => p.r), ...jK.unscored.map((p) => p.r)]);
  const darwin = { matched: 0, matchedKept: 0, extras: 0, extrasRejected: 0 };
  input.knox.forEach((row, n) => {
    const v = verdictOf.get(rowKey(row));
    if (!v) return;
    if (knoxMatched.has(n)) { darwin.matched++; if (v.verdict === 'kept') darwin.matchedKept++; }
    if (!knoxPaired.has(n)) { darwin.extras++; if (v.verdict === 'rejected') darwin.extrasRejected++; }
  });
  return { lines, extras, darwin };
}

interface ExtraContext {
  input: InstitutionInput; kl: FeeLine[]; jF: ReturnType<typeof judgeInstitution>; finalLines: FeeLine[];
}

/** Where a reader fee with no key line came from, and which later step could have stopped it. */
function classifyExtra(r: FeeLine, n: number, c: ExtraContext): Pick<ExtraTrace, 'step' | 'couldStop' | 'reason'> & { detail?: string } {
  const { input, kl, jF } = c;
  const lines = input.keyIndexes.map((i, at) => ({ l: input.key.lines[i], k: kl[at] }));
  const same = lines.filter(({ k }) => onKeyLine(k, r))
    .sort((a, b) => Number(familyOf(b.k, true) === familyOf(r, false)) - Number(familyOf(a.k, true) === familyOf(r, false)));
  const knox = (reason: string) => ({ step: 'knox_read' as Step, couldStop: ['darwin'] as Step[], reason });
  const scored = same.filter(({ l }) => l.priceKind !== 'varies');
  if (same.length && !scored.length) return { step: 'key', couldStop: [], reason: 'the key records this line\'s price as varies' };
  for (const { l, k } of scored) {
    const s = jF.scoredKey.indexOf(k);
    if (jF.pairs.some((p) => p.k === s && p.r !== n) && samePrice(k, r)) return knox('a second fee on a key line another fee matched (twin read)');
    const why = misread(k, r);
    const keyWrong = why ? outOfScope(l) ?? keyDefect(l, input.ownTexts.get(l.textId)) : null;
    if (keyWrong) return { step: 'key', couldStop: [], reason: `the key's line is wrong: ${keyWrong}` };
    if (why) return { ...knox(why.reason), detail: why.detail };
    return { step: 'deming', couldStop: [], reason: scorerRule(k, r, false) };
  }
  const fam = familyOf(r, false);
  if (lines.some(({ k }) => familyOf(k, true) === fam && samePrice(k, r))) return knox('same fee and price as a key line printed elsewhere (twin printing)');
  if (LOAN.test(ownName(r.quote, r))) return knox('loan, mortgage or credit-card material');
  if (r.audience === 'business') return { step: 'key', couldStop: [], reason: 'a business line the key leaves out' };
  return knox('no key line on this printed line (a key omission or not a fee: needs a person)');
}
