// Hamilton's one-source rule: plain code, no model. Fees are published from one source per
// institution, its main fee source, which may be a PDF schedule, a fee web page or a file a person
// supplied. Fees Darwin kept from the institution's other documents are set aside with the reason
// `not_main_source`: listed in the run, never published and not scored. James decided this on
// 2026-12-06. Rules are in docs/hamilton.md, "One source per institution".

import type { Verdict } from '../darwin/check.ts';

export const MAIN_SOURCE_VERSION = 'main-source-1';

/** What the run knows of a document beyond its fees: Magellan's label, its format, where it came
 * from. Every field is optional; a stored text has none of Magellan's. */
export interface SourceInfo { role?: string | null; format?: string | null; origin?: string | null }

/** The source chosen for one institution, and why. */
export interface MainSource {
  institutionId: number;
  sourceDocumentId: number;
  kept: number;        // fees Darwin kept from it
  families: number;    // distinct fee families among them
  primary: boolean;    // Magellan labelled it the institution's primary source
  candidates: number;  // documents of the institution with at least one kept fee
  why: string;
}

/** A kept fee that is not published because it is not from its institution's main source. */
export interface SetAsideFee { reason: 'not_main_source'; mainSourceDocumentId: number; verdict: Verdict }

export interface MainSourceResult {
  main: MainSource[];
  published: Verdict[];   // every verdict except the set-aside fees: what Deming scores and Hamilton sorts
  setAside: SetAsideFee[];
}

type Candidate = Omit<MainSource, 'candidates' | 'why'>;

/** Most kept fees, then more fee families, then Magellan's primary, then the lower id: a
 * fixed order, so the same verdicts always choose the same source. The practice key is never read. */
function better(a: Candidate, b: Candidate): number {
  return b.kept - a.kept || b.families - a.families
    || Number(b.primary) - Number(a.primary) || a.sourceDocumentId - b.sourceDocumentId;
}

function why(best: Candidate, runnerUp: Candidate | undefined): string {
  if (!runnerUp) return 'the only document with kept fees';
  if (best.kept !== runnerUp.kept) return `most fees kept (${best.kept}, next ${runnerUp.kept})`;
  if (best.families !== runnerUp.families) {
    return `tied on fees kept (${best.kept}); more fee families (${best.families}, next ${runnerUp.families})`;
  }
  if (best.primary !== runnerUp.primary) return `tied on fees and families; Magellan's primary source`;
  return 'tied on fees, families and label; the lower document id';
}

/** Choose each institution's main source from Darwin's kept fees and set the others aside.
 * Fees from casebook texts are tests: they pass through untouched and choose nothing. */
export function chooseMainSources(verdicts: Verdict[], docs: Record<string, SourceInfo>): MainSourceResult {
  const isCase = (id: number) => docs[id]?.origin === 'casebook';
  const byInst = new Map<number, Map<number, { kept: number; families: Set<string> }>>();
  for (const v of verdicts) {
    const { institutionId, sourceDocumentId } = v.record;
    if (v.verdict !== 'kept' || isCase(sourceDocumentId)) continue;
    const perDoc = byInst.get(institutionId) ?? new Map();
    byInst.set(institutionId, perDoc);
    const d = perDoc.get(sourceDocumentId) ?? { kept: 0, families: new Set<string>() };
    perDoc.set(sourceDocumentId, d);
    d.kept++;
    d.families.add(v.family);
  }
  const main: MainSource[] = [];
  const chosen = new Map<number, number>();
  for (const [institutionId, perDoc] of [...byInst.entries()].sort((a, b) => a[0] - b[0])) {
    const ranked: Candidate[] = [...perDoc.entries()].map(([sourceDocumentId, d]) => ({
      institutionId, sourceDocumentId, kept: d.kept, families: d.families.size,
      primary: docs[sourceDocumentId]?.role === 'primary',
    })).sort(better);
    chosen.set(institutionId, ranked[0].sourceDocumentId);
    main.push({ ...ranked[0], candidates: ranked.length, why: why(ranked[0], ranked[1]) });
  }
  const published: Verdict[] = [];
  const setAside: SetAsideFee[] = [];
  for (const v of verdicts) {
    const mainId = chosen.get(v.record.institutionId);
    const aside = v.verdict === 'kept' && !isCase(v.record.sourceDocumentId)
      && mainId !== undefined && mainId !== v.record.sourceDocumentId;
    if (aside) setAside.push({ reason: 'not_main_source', mainSourceDocumentId: mainId, verdict: v });
    else published.push(v);
  }
  return { main, published, setAside };
}
