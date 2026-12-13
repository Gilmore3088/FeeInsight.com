// Deming's step audit: after a cycle is scored, trace every key line and every reader fee the key
// has no line for to the first step where it went right or wrong, and give each step one number
// of its own, so each step can be fixed on its own number. Plain code, no model, no network.
// It never changes the scorer's rule or the key: it reads them. Rules are in docs/audit.md.
// Atlas runs it as the `audit` stage after Deming's score; `cli.ts` runs it on a run folder.

import { FEE_PAGES_VERSION } from '../knox/fee-pages.ts';
import { matchDocuments, scoreBySource, type BySource } from '../deming/by-source.ts';
import type { KeyFile } from '../deming/key-file.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { ownPages, type OwnText } from './key-side.ts';
import { docView, type KnoxDocReport, type Squashed } from './text.ts';
import { STEPS, traceInstitution, type ExtraTrace, type LineTrace, type Row, type Step } from './trace.ts';

export interface AuditInput {
  key: KeyFile;                              // the practice key; never a sealed one
  docs: { textId: number; institutionId: number; source: StandardSource; url?: string | null }[]; // practice documents read
  ownTexts: Record<string, OwnText>;         // the stored texts the key was recorded from, when given
  knox: Row[];                               // Knox's kept fees from those documents
  reports: KnoxDocReport[];                  // Knox's report, one per document
  verdicts: Row[];                           // Darwin's verdicts on those fees
  notFetched?: { id: number; reason: string }[]; // Magellan's review list, when Magellan ran
  magellanRan: boolean;
  feePages?: string;                         // the run's versions.knoxFeePages; missing or "off": whole text
  bySource?: BySource;                       // Deming's split, when the cycle already made it
}

export interface StepCard {
  step: Step; in: number; passed: number; lost: number;
  reasons: { reason: string; count: number; institutions: number; examples: string[] }[];
}

/** One number per step, compared run to run by Atlas. Percentages end in `Pct`. */
export type Headline = Record<string, number | null>;

export interface Audit {
  lines: LineTrace[]; extras: ExtraTrace[]; steps: StepCard[];
  extraReasons: { step: Step; couldStop: Step[]; reason: string; count: number; institutions: number; examples: string[] }[];
  headline: Headline;
  /** Precision split by source document (measurement only; `src/deming/by-source.ts`). */
  bySource: BySource;
  counts: { keyLines: number; scored: number; matched: number; lost: number; unscored: number; extras: number };
  notes: string[];
}

const EXAMPLES = 3;
const pct = (a: number, b: number) => (b ? Math.round(1000 * a / b) / 10 : null);
const cut = (s: string, n = 90) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

function grouped<T>(items: T[], keyOf: (t: T) => string, example: (t: T) => string) {
  const m = new Map<string, T[]>();
  for (const t of items) m.set(keyOf(t), [...(m.get(keyOf(t)) ?? []), t]);
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([k, list]) => ({
      key: k, first: list[0], count: list.length, examples: list.slice(0, EXAMPLES).map(example),
      institutions: new Set(list.map((t) => (t as { institutionId?: number }).institutionId)).size,
    }));
}

/** The funnel: a line lost at a step passed every step before it; a matched line passed them all.
 * Scope is a property of the key line: an out-of-scope line leaves at scope, matched or not, so
 * the scope count is the same for every run on one key. */
export function stepCards(lines: LineTrace[]): StepCard[] {
  const scored = lines.filter((l) => l.outcome !== 'unscored');
  const stepOf = (l: LineTrace) => (l.scope ? 'scope' : l.step);
  return STEPS.map((step, at) => {
    const reaching = scored.filter((l) => { const s = stepOf(l); return s == null || STEPS.indexOf(s) >= at; });
    const lost = reaching.filter((l) => stepOf(l) === step);
    const reasons = grouped(lost, (l) => (step === 'scope' ? l.scope : l.reason) ?? '', (l) => `inst ${l.institutionId}, ${l.feeName}, ${l.price}: "${cut(l.quote)}"${l.detail ? ` (${l.detail})` : ''}`)
      .map((g) => ({ reason: g.key, count: g.count, institutions: g.institutions, examples: g.examples }));
    return { step, in: reaching.length, passed: reaching.length - lost.length, lost: lost.length, reasons };
  });
}

/** What the audit says about the fee-page selection it rebuilt Knox's first message with. */
function feePagesNotes(used: string | undefined): string[] {
  if (used == null || used === 'off') return ['Knox read whole documents on this run (no fee-page selection), so the first message is rebuilt from the whole text.'];
  if (used === FEE_PAGES_VERSION) return [`Knox saw only the fee pages (${used}); the first message is rebuilt the same way.`];
  return [`This run used fee pages ${used}, but the audit rebuilds the first message with ${FEE_PAGES_VERSION}: the Knox excerpt step may differ from what Knox was shown.`];
}

export function auditRun(input: AuditInput): Audit {
  const keptQuotes = new Map<number, string[]>();
  for (const r of input.knox) keptQuotes.set(r.record.sourceDocumentId, [...(keptQuotes.get(r.record.sourceDocumentId) ?? []), r.record.quote]);
  const reportOf = new Map(input.reports.map((r) => [r.textId, r]));
  const trimmed = input.feePages != null && input.feePages !== 'off';
  const views = input.docs.map((d) => docView(d.textId, d.institutionId, d.source, reportOf.get(d.textId), keptQuotes.get(d.textId) ?? [], trimmed));
  const docIds = new Set(input.docs.map((d) => d.textId));
  const own = new Map<number, Squashed[]>();
  for (const [id, t] of Object.entries(input.ownTexts)) own.set(Number(id), ownPages(Number(id), t));
  const skipped = new Map((input.notFetched ?? []).map((x) => [x.id, x.reason]));

  const lines: LineTrace[] = [], extras: ExtraTrace[] = [];
  const darwin = { matched: 0, matchedKept: 0, extras: 0, extrasRejected: 0 };
  for (const inst of input.key.institutions) {
    const id = inst.institutionId;
    const mine = <T extends Row>(rows: T[]) => rows.filter((r) => r.record.institutionId === id && docIds.has(r.record.sourceDocumentId));
    const out = traceInstitution({
      institutionId: id, key: input.key,
      keyIndexes: input.key.lines.flatMap((l, i) => (l.institutionId === id ? [i] : [])),
      docs: views.filter((v) => v.institutionId === id), ownTexts: own,
      knox: mine(input.knox), verdicts: mine(input.verdicts),
      reports: input.reports.filter((r) => views.some((v) => v.textId === r.textId && v.institutionId === id)),
      notFetched: skipped.get(id) ?? null,
    });
    lines.push(...out.lines);
    extras.push(...out.extras);
    for (const k of Object.keys(darwin) as (keyof typeof darwin)[]) darwin[k] += out.darwin[k];
  }
  lines.sort((a, b) => a.index - b.index);

  const steps = stepCards(lines);
  const card = (s: Step) => steps.find((c) => c.step === s)!;
  const kept = input.knox.filter((r) => docIds.has(r.record.sourceDocumentId)).length;
  const dropped = input.reports.filter((r) => docIds.has(r.textId)).reduce((n, r) => n + (r.dropped?.length ?? 0), 0);
  const headline: Headline = {
    magellanFetchCoveragePct: pct(card('magellan').passed, card('magellan').in),
    rosettaTextCoveragePct: pct(card('rosetta').passed, card('rosetta').in),
    knoxExcerptCoveragePct: pct(card('knox_excerpt').passed, card('knox_excerpt').in),
    knoxReadRecallPct: pct(card('knox_read').passed, card('knox_read').in),
    quoteCheckPassPct: pct(kept, kept + dropped),
    darwinKeptMatchesPct: pct(darwin.matchedKept, darwin.matched),
    darwinRejectedExtrasPct: pct(darwin.extrasRejected, darwin.extras),
    scorerLimitLosses: card('deming').lost,
    outOfScopeLines: card('scope').lost,
    keyDefects: card('key').lost,
  };
  const extraReasons = grouped(extras, (e) => `${e.step}|${e.reason}`, (e) => `inst ${e.institutionId}, ${e.feeName}, ${e.price}: "${cut(e.quote)}"${e.detail ? ` (${e.detail})` : ''}`)
    .map((g) => ({ step: g.first.step, couldStop: g.first.couldStop, reason: g.first.reason, count: g.count, institutions: g.institutions, examples: g.examples }));
  const scored = lines.filter((l) => l.outcome !== 'unscored');
  const notes = [
    'Knox\'s first message and historical second look are rebuilt with today\'s line picker; a run read with an older picker may have shown other lines. New source-bound completion receipts use their actual shown source context, never the known-fee list.',
    ...feePagesNotes(input.feePages),
    input.magellanRan ? 'Magellan ran: its stored files are the documents.' : 'Magellan did not run: the stored texts given are the documents, so its number is their coverage.',
    Object.keys(input.ownTexts).length ? 'Key lines were checked against the stored texts they were recorded from.' : 'The key\'s own stored texts were not given, so "quote not in its own stored text" was not checked.',
  ];
  const bySource = input.bySource ?? scoreBySource(input.key, input.verdicts, matchDocuments(input.key, input.docs));
  return {
    lines, extras, steps, extraReasons, headline, notes, bySource,
    counts: {
      keyLines: lines.length, scored: scored.length, matched: scored.filter((l) => l.outcome === 'matched').length,
      lost: scored.filter((l) => l.outcome === 'lost').length, unscored: lines.length - scored.length, extras: extras.length,
    },
  };
}
