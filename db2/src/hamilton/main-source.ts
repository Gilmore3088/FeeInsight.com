// Hamilton's one-source rule: plain code, no model. Fees are published from one source per
// institution, its main fee source, which may be a PDF schedule, a fee web page or a file a person
// supplied. Fees Darwin kept from the institution's other documents are set aside with the reason
// `not_main_source`: listed in the run, never published and not scored. James decided this on
// 2026-12-06. Rules are in docs/hamilton.md, "One source per institution".

import { createHash } from 'node:crypto';
import { markTwins, type Verdict } from '../darwin/check.ts';
import { decide, type DocumentInfo, type HeldFee } from './rule.ts';

export const MAIN_SOURCE_VERSION = 'main-source-4';

/** The hold added to a held fee on a document that would outrank the chosen main source once its own
 * holds are lifted (a confirmed page, a decided flag): it waits in held.json, so a person is asked. */
export const WAITING = 'main_source_once_confirmed';

/** One candidate document, as it would publish were it the main source. */
export interface CandidateCounts {
  sourceDocumentId: number;
  publishable: number;                 // fees Hamilton would publish from it today
  kept: number;                        // fees Darwin kept from it, after the twin rule within it
  families: number;                    // distinct fee families among the kept fees
  primary: boolean;                    // Magellan labelled it the institution's primary source
  heldByReason: Record<string, number>; // kept fees Hamilton would hold, by each hold reason
}

/** The source chosen for one institution, why, and every candidate in rank order (first is chosen). */
export interface MainSource extends CandidateCounts {
  institutionId: number;
  candidates: number;                  // documents of the institution with at least one kept fee
  runnerUpPublishable: number | null;  // the next candidate's publishable fees, null when none
  why: string;
  ranked: CandidateCounts[];
}

/** A kept fee that is not published because it is not from its institution's main source. */
export interface SetAsideFee { reason: 'not_main_source'; mainSourceDocumentId: number; verdict: Verdict }

export interface MainSourceResult {
  main: MainSource[];
  /** Every verdict except the set-aside fees, with Darwin's twin and reprint rule applied to them
   * alone, so a fee printed on both the main source and another document stays on the main one. */
  published: Verdict[];
  setAside: SetAsideFee[];
  /** Set-aside fees Hamilton holds on a document that would outrank the main source were its holds
   * lifted: they go to held.json with WAITING added, so a person is asked. Never published. */
  waiting: HeldFee[];
}

export interface MainSourceOptions { now: Date; ocrConfirmed?: ReadonlySet<string> }

/** What a choice was made with, so a past choice can be made again: the time holds were judged at
 * and the OCR confirmations used (their count and a hash of their keys). */
export function choiceBasis(o: MainSourceOptions): { at: string; ocrConfirmations: number; ocrConfirmationsHash: string } {
  const keys = [...(o.ocrConfirmed ?? [])].sort();
  const hash = createHash('sha256').update(keys.join('\n')).digest('hex').slice(0, 16);
  return { at: o.now.toISOString(), ocrConfirmations: keys.length, ocrConfirmationsHash: hash };
}

const ORDER = ['publishable', 'kept', 'families'] as const;
const WORDS = { publishable: 'fees publishable', kept: 'fees kept', families: 'fee families' };

/** Magellan's primary source first when it would publish at least one fee (James, 2026-12-08: the
 * institution's own main schedule, not whichever document is largest), then most fees Hamilton
 * would publish (a held fee does not count), then most kept, then more fee families, then the
 * lower id: a fixed order, so the same verdicts always choose the same source. The practice key is
 * never read. */
function better(a: CandidateCounts, b: CandidateCounts): number {
  if (a.primary !== b.primary && (a.primary ? a : b).publishable > 0) return Number(b.primary) - Number(a.primary);
  for (const k of ORDER) if (a[k] !== b[k]) return b[k] - a[k];
  return Number(b.primary) - Number(a.primary) || a.sourceDocumentId - b.sourceDocumentId;
}

function why(best: CandidateCounts, next: CandidateCounts | undefined): string {
  if (!next) return 'the only document with kept fees';
  if (best.primary && !next.primary && best.publishable > 0) return `Magellan's primary source (${best.publishable} fees publishable, next ${next.publishable})`;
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
  const waiting: HeldFee[] = [];
  const chosen = new Map<number, number>();
  for (const [institutionId, perDoc] of [...byInst.entries()].sort((a, b) => a[0] - b[0])) {
    const held = new Map<number, HeldFee[]>();
    const ranked: CandidateCounts[] = [...perDoc.entries()].map(([sourceDocumentId, own]) => {
      const kept = markTwins(own).filter((v) => v.verdict === 'kept');
      const decisions = kept.map((v) => decide(v, docOf(sourceDocumentId), o.now, o.ocrConfirmed));
      const rows = decisions.flatMap((d) => (d.kind === 'held' ? [d.row] : []));
      held.set(sourceDocumentId, rows);
      const heldByReason: Record<string, number> = {};
      for (const r of rows.flatMap((h) => h.reasons)) heldByReason[r] = (heldByReason[r] ?? 0) + 1;
      return {
        sourceDocumentId, kept: kept.length, families: new Set(kept.map((v) => v.family)).size,
        publishable: decisions.filter((d) => d.kind === 'fee' || d.kind === 'rate').length,
        primary: docOf(sourceDocumentId)?.role === 'primary', heldByReason,
      };
    }).sort(better);
    const [best, next] = ranked;
    chosen.set(institutionId, best.sourceDocumentId);
    main.push({
      institutionId, ...best, candidates: ranked.length, runnerUpPublishable: next?.publishable ?? null,
      why: why(best, next), ranked,
    });
    // A candidate that would rank first if every fee it kept could publish (the main source as it is).
    for (const c of ranked.slice(1).filter((x) => better({ ...x, publishable: x.kept }, best) < 0)) {
      for (const h of held.get(c.sourceDocumentId)!) {
        waiting.push({
          ...h, reasons: [...h.reasons, WAITING],
          note: `${h.note}; document ${c.sourceDocumentId} kept ${c.kept} fees, the main source `
            + `${best.sourceDocumentId} publishes ${best.publishable}: once its holds are lifted it would be the main source`,
        });
      }
    }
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
  return { main, published: markTwins(stay), setAside, waiting };
}
