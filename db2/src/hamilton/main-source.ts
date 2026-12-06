// Hamilton's one-source rule: plain code, no model. Fees are published from one source per
// institution, its main fee source, which may be a PDF schedule, a fee web page or a file a person
// supplied. Fees Darwin kept from the institution's other documents are set aside with the reason
// `not_main_source`: listed in the run, never published and not scored. James decided this on
// 2026-12-06. Rules are in docs/hamilton.md, "One source per institution".

import { markTwins, type Verdict } from '../darwin/check.ts';
import { decide, type DocumentInfo } from './rule.ts';

export const MAIN_SOURCE_VERSION = 'main-source-2';

/** The source chosen for one institution, and why. */
export interface MainSource {
  institutionId: number;
  sourceDocumentId: number;
  publishable: number; // fees Hamilton would publish from it today, were it the main source
  kept: number;        // fees Darwin kept from it, after the twin rule within the institution
  families: number;    // distinct fee families among the kept fees
  primary: boolean;    // Magellan labelled it the institution's primary source
  candidates: number;  // documents of the institution with at least one kept fee
  why: string;
}

/** A kept fee that is not published because it is not from its institution's main source. */
export interface SetAsideFee { reason: 'not_main_source'; mainSourceDocumentId: number; verdict: Verdict }

export interface MainSourceResult {
  main: MainSource[];
  /** Every verdict except the set-aside fees, with Darwin's twin and reprint rule applied to them
   * alone, so a fee printed on both the main source and another document stays on the main one. */
  published: Verdict[];
  setAside: SetAsideFee[];
}

export interface MainSourceOptions { now: Date; ocrConfirmed?: ReadonlySet<string> }

type Candidate = Omit<MainSource, 'candidates' | 'why'>;
const ORDER = ['publishable', 'kept', 'families'] as const;
const WORDS = { publishable: 'fees publishable', kept: 'fees kept', families: 'fee families' };

/** Most fees Hamilton would publish (a held fee does not count), then most kept, then more fee
 * families, then Magellan's primary, then the lower id: a fixed order, so the same verdicts always
 * choose the same source. The practice key is never read. */
function better(a: Candidate, b: Candidate): number {
  for (const k of ORDER) if (a[k] !== b[k]) return b[k] - a[k];
  return Number(b.primary) - Number(a.primary) || a.sourceDocumentId - b.sourceDocumentId;
}

function why(best: Candidate, next: Candidate | undefined): string {
  if (!next) return 'the only document with kept fees';
  const tied: string[] = [];
  for (const k of ORDER) {
    if (best[k] !== next[k]) {
      const lead = `most ${WORDS[k]} (${best[k]}, next ${next[k]})`;
      return tied.length ? `tied on ${tied.join(' and ')}; ${lead}` : lead;
    }
    tied.push(WORDS[k]);
  }
  if (best.primary !== next.primary) return `tied on ${tied.join(', ')}; Magellan's primary source`;
  return `tied on ${tied.join(', ')} and label; the lower document id`;
}

/** Choose each institution's main source and set the other documents' kept fees aside. Takes
 * Darwin's verdicts before its twin and reprint rule (`markTwins`), which then runs on what is
 * kept: run first, it can keep a reprint's copy on a document that is then set aside, and the fee
 * would be published nowhere. Each candidate is ranked as it would publish if it were chosen.
 * Fees from casebook texts are tests: they pass through untouched and choose nothing. */
export function chooseMainSources(
  verdicts: Verdict[], docs: Record<string, DocumentInfo>, o: MainSourceOptions,
): MainSourceResult {
  const docOf = (id: number) => docs[String(id)];
  const isCase = (id: number) => docOf(id)?.origin === 'casebook';
  const byInst = new Map<number, Map<number, Verdict[]>>();
  for (const v of verdicts) {
    const { institutionId, sourceDocumentId } = v.record;
    if (v.verdict !== 'kept' || isCase(sourceDocumentId)) continue;
    const perDoc = byInst.get(institutionId) ?? new Map<number, Verdict[]>();
    byInst.set(institutionId, perDoc);
    perDoc.set(sourceDocumentId, [...(perDoc.get(sourceDocumentId) ?? []), v]);
  }
  const main: MainSource[] = [];
  const chosen = new Map<number, number>();
  for (const [institutionId, perDoc] of [...byInst.entries()].sort((a, b) => a[0] - b[0])) {
    const ranked: Candidate[] = [...perDoc.entries()].map(([sourceDocumentId, own]) => {
      const kept = markTwins(own).filter((v) => v.verdict === 'kept');
      const kinds = kept.map((v) => decide(v, docOf(sourceDocumentId), o.now, o.ocrConfirmed).kind);
      return {
        institutionId, sourceDocumentId, kept: kept.length,
        publishable: kinds.filter((k) => k === 'fee' || k === 'rate').length,
        families: new Set(kept.map((v) => v.family)).size,
        primary: docOf(sourceDocumentId)?.role === 'primary',
      };
    }).sort(better);
    chosen.set(institutionId, ranked[0].sourceDocumentId);
    main.push({ ...ranked[0], candidates: ranked.length, why: why(ranked[0], ranked[1]) });
  }
  const stay: Verdict[] = [];
  const setAside: SetAsideFee[] = [];
  for (const v of verdicts) {
    const mainId = chosen.get(v.record.institutionId);
    const aside = v.verdict === 'kept' && !isCase(v.record.sourceDocumentId)
      && mainId !== undefined && mainId !== v.record.sourceDocumentId;
    if (aside) setAside.push({ reason: 'not_main_source', mainSourceDocumentId: mainId, verdict: v });
    else stay.push(v);
  }
  return { main, published: markTwins(stay), setAside };
}
