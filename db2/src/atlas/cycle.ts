// Atlas, the run orchestrator: one cycle, end to end, with no person in it. (Magellan fetch,
// once wired) -> Rosetta convert -> Knox read -> Darwin check -> Deming score on the practice key
// -> Deming's casebook. One capped wrapper over one ledger for the whole cycle, with a cycle
// budget; it stops cleanly at the cap or pause and says where. Every stage, count, spend and
// failure goes in the run record. Plain code: Atlas makes no model call of its own.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  APPROVED_CAP_USD, APPROVED_PAUSE_AT_USD, createModelClient, ProviderLimitError, SpendCapError, SpendPausedError,
  type CallInput, type ModelClient, type PriceTable, type SpendLedger, type Transport,
} from '../model/wrapper.ts';
import { CONVERTER_VERSION } from '../rosetta/convert.ts';
import { KNOX_PROMPT_VERSION } from '../knox/prompt.ts';
import { FEE_PAGES_VERSION } from '../knox/fee-pages.ts';
import { reuseKnox, type SavedKnox } from './knox-from.ts';
import { DARWIN_PROMPT_VERSION } from '../darwin/prompt.ts';
import { QUOTE_CHECK_VERSION } from '../fees/quote-check.ts';
import { validateKey, type KeyFile } from '../deming/key-file.ts';
import { linesByFamily } from '../deming/narrow.ts';
import { casebookTexts, loadCasebook, type Casebook } from '../deming/casebook.ts';
import { familyFeeLines } from '../fees/record.ts';
import { reportLists } from '../darwin/check.ts';
import { publishRun } from '../hamilton/publish.ts';
import { runBlock, type DocumentInfo } from '../hamilton/rule.ts';
import { choosePublishSources, publishingDocuments, PUBLISH_SOURCES_VERSION, type PublishSourcesResult } from '../hamilton/publish-sources.ts';
import { scopeKey, type InstitutionDocuments } from '../deming/scope.ts';
import { auditRun } from '../deming-audit/audit.ts';
import { matchDocuments, scoreBySource, type BySource } from '../deming/by-source.ts';
import type { KnoxDocReport } from '../deming-audit/text.ts';
import { writeAudit } from '../deming-audit/report.ts';
import { withSupplied, type SuppliedFiles } from './supplied.ts';
import { checkGates, drops, inputKind, issueDrafts, previousRun, stepDrops, writeIssueDrafts } from './gates.ts';
import {
  FILE_ID_BASE, newStage, STAGES, type FetchStage, type FileDocument, type RunRecord, type StageName,
  type StageRecord, type Stop, type StoredText,
} from './record.ts';
import {
  casebookStage, CycleStoppedError, darwinStage, knoxStage, rosettaStage, summarize, writeJson,
  type DarwinOut, type Doc, type KnoxOut, type TextSet,
} from './stages.ts';

export const CAP_USD = APPROVED_CAP_USD;
export const PAUSE_AT_USD = APPROVED_PAUSE_AT_USD;

/** The one capped wrapper for a cycle. The cycle budget is a lower pause point on it, counted
 * from what the ledger already holds, so one cycle cannot spend more than its budget. */
export function cycleClient(o: {
  transport: Transport; prices: PriceTable; ledger: SpendLedger; budgetUsd: number; now: () => Date;
}): ModelClient {
  if (!(o.budgetUsd > 0) || o.budgetUsd > PAUSE_AT_USD) {
    throw new RangeError(`the cycle budget must be above $0 and at most $${PAUSE_AT_USD}`);
  }
  return createModelClient({
    transport: o.transport, prices: o.prices, capUsd: CAP_USD, ledger: o.ledger, now: o.now,
    pauseAtUsd: Math.min(PAUSE_AT_USD, o.ledger.total() + o.budgetUsd),
  });
}

/** The same client, watched: the first refusal at the cap or pause is the stop, and every
 * call after it is refused. Atlas changes nothing else about a call. */
function guard(
  client: ModelClient,
  onStop: (reason: 'cap' | 'pause' | 'provider_limit', message: string) => void,
  isStopped: () => boolean,
): ModelClient {
  return {
    ...client,
    call: async (input: CallInput) => {
      if (isStopped()) throw new CycleStoppedError();
      try {
        return await client.call(input);
      } catch (err) {
        if (err instanceof SpendCapError) onStop('cap', err.message);
        if (err instanceof SpendPausedError) onStop('pause', err.message);
        if (err instanceof ProviderLimitError) onStop('provider_limit', err.message);
        throw err;
      }
    },
  };
}

/** Atlas runs only the practice key. A key path in the private key folder, or naming the
 * sealed key, is refused before it is opened. Give the real path (links followed). */
export function refuseSealedPath(keyPath: string): void {
  if (/\/Code\/private(\/|$)/i.test(keyPath) || /sealed/i.test(keyPath)) {
    throw new Error('Atlas runs only the practice key; '
      + 'this path looks like the sealed key and is not opened');
  }
}
export function refuseSealedKey(key: KeyFile): void {
  if (key.kind !== 'dev') {
    throw new Error(`Atlas runs only the practice key (kind "dev"); `
      + `this key is kind "${key.kind}"`);
  }
}

/** The casebook, or why it could not be read. A missing or unreadable folder comes back as a
 * problem, so the cycle still runs and the casebook stage records it as a failure. */
export function readCasebook(dir: string, root: string): Casebook {
  try {
    return loadCasebook(dir, root);
  } catch (err) {
    const why = `the casebook folder ${dir} could not be read: ${(err as Error).message}`;
    return { cases: [], problems: [why] };
  }
}

export interface CycleInput {
  runId: string;
  outDir: string;                    // out/atlas: runs/ and issues/ go under it
  publishDir: string;                // out/hamilton: Hamilton's versions and latest.json
  client: ModelClient;               // from cycleClient: the one capped wrapper, one ledger
  ledger: SpendLedger;
  model: string;
  cycleBudgetUsd: number;
  texts: Record<string, StoredText>; // stored texts from the read-only copy
  textsPath: string;
  keyTexts?: Record<string, StoredText>; // the stored texts the key was recorded from (default: texts)
  key: KeyFile;                      // the practice key
  keyPath: string;
  casebook?: Casebook;               // Deming's casebook; its texts are read in the same cycle
  fetch?: FetchStage;                // Magellan (fetch.ts), when an institution list is given
  supplied?: SuppliedFiles;          // files a person supplied (supplied.ts), read like stored files
  knoxFrom?: SavedKnox;              // an earlier run's Knox reads, reused (knox-from.ts)
  now: () => Date;
  log?: (line: string) => void;
}

export async function runCycle(
  input: CycleInput,
): Promise<{ record: RunRecord; recordPath: string }> {
  const { runId, now, ledger } = input;
  const log = input.log ?? (() => {});
  refuseSealedPath(input.keyPath);
  refuseSealedKey(input.key);
  const keyProblems = validateKey(input.key);
  if (keyProblems.length) {
    throw new Error(`the practice key has ${keyProblems.length} problem(s); nothing was run:\n- ` +
      keyProblems.slice(0, 20).join('\n- '));
  }
  const runsDir = join(input.outDir, 'runs');
  const stageDir = join(runsDir, runId);
  mkdirSync(stageDir, { recursive: true });

  const startedAt = now().toISOString();
  const ledgerAtStartUsd = ledger.total();
  let stop: Stop | null = null;
  let current: StageName = 'magellan';
  const setStop = (reason: 'cap' | 'pause' | 'provider_limit', message: string) => {
    stop ??= { stage: current, reason, message, spentUsd: ledger.total() };
  };
  const stopped = () => stop !== null;
  const ctx = { client: guard(input.client, setStop, stopped), model: input.model, runId, now };

  const stages = new Map<StageName, StageRecord>();
  async function stage(
    name: StageName,
    inputs: Record<string, unknown>,
    work: (s: StageRecord) => Promise<void> | void,
  ): Promise<void> {
    current = name;
    const s = newStage(name, 'ok');
    s.inputs = inputs;
    s.startedAt = now().toISOString();
    const before = ledger.total();
    if (stopped()) {
      s.status = 'skipped';
      s.note = `not run: the cycle stopped in ${stop!.stage}`;
    } else {
      try {
        await work(s);
      } catch (err) {
        const e = err as Error;
        s.failures.push({ item: name, detail: `the stage threw: ${e.name}: ${e.message}` });
      }
      if (stopped() && stop!.stage === name) s.status = 'stopped';
      else if (s.failures.length && s.status === 'ok') s.status = 'failed';
    }
    s.spendUsd = ledger.total() - before;
    s.finishedAt = now().toISOString();
    stages.set(name, s);
    const counts = Object.keys(s.counts).length ? ` ${JSON.stringify(s.counts)}` : '';
    log(`${name}: ${s.status}${counts}, $${s.spendUsd.toFixed(4)}`);
  }

  // Magellan: a typed slot. Until it is wired the stored texts are the only input.
  let files: FileDocument[] = [];
  const fetchStage = input.fetch;
  if (fetchStage) {
    await stage('magellan', {}, async (s) => {
      const r = await fetchStage(ctx);
      files = r.files;
      Object.assign(s.counts, r.counts, { files: r.files.length });
      s.failures.push(...r.failures);
      s.outputs = { ...r.outputs, files: writeJson(stageDir, 'magellan-files.json', r.files) };
      if (r.stoppedBy) setStop(/usage limit/i.test(r.stoppedBy) ? 'provider_limit' : /cap/i.test(r.stoppedBy) ? 'cap' : 'pause', r.stoppedBy);
    });
  } else {
    stages.set('magellan', newStage('magellan', 'skipped',
      'no institution list was given, so nothing was fetched; '
      + 'the cycle reads the stored texts given'));
  }

  // The casebook's own texts are read with the practice texts, so every case is tested each run.
  // A case on a text the practice set already holds is checked against that read instead.
  // Fees from case texts are kept apart: they are never scored and go to their own files.
  const book = input.casebook;
  const bookUsable = book !== undefined && book.problems.length === 0 && book.cases.length > 0;
  const sets: TextSet[] = [{ from: input.textsPath, texts: input.texts }];
  const caseTexts = bookUsable ? casebookTexts(book.cases) : {};
  for (const id of Object.keys(caseTexts)) if (id in input.texts) delete caseTexts[id];
  const caseIds = new Set(Object.keys(caseTexts).map(Number));
  if (caseIds.size) sets.push({ from: 'casebook', texts: caseTexts });
  type FromText = { record: { sourceDocumentId: number } };
  const isPractice = (r: FromText) => !caseIds.has(r.record.sourceDocumentId);
  const isCase = (r: FromText) => !isPractice(r);
  // Fee lines carry their family, so Deming can apply the family rule (docs/scoring.md).
  const toLines = familyFeeLines;

  let docs: Doc[] = [];
  const documents: Record<string, DocumentInfo> = {};
  const supplied = withSupplied(files, input.supplied);
  const rosettaInputs = {
    texts: input.textsPath, sets: sets.map((t) => t.from), files: files.length,
    ...(input.supplied ? { suppliedFrom: input.supplied.dir, suppliedFiles: supplied.files.length } : {}),
  };
  await stage('rosetta', rosettaInputs, (s) => {
    const r = rosettaStage(sets, [...files, ...supplied.files]);
    docs = r.docs;
    s.counts = { ...r.counts, ...supplied.counts };
    s.failures.push(...supplied.failures, ...r.failures);
    // Read, but listed in the run record: a supplied file whose source is off the institution's site.
    if (supplied.mismatches.length) {
      s.note = `person-supplied sources off the institution's site: ${supplied.mismatches.map((m) => `${m.item}: ${m.detail}`).join('; ')}`;
    }
    const suppliedIds = new Set(supplied.files.map((f) => f.sourceDocumentId));
    const fileInfo = new Map([...files, ...supplied.files].map((f) => [f.sourceDocumentId, f]));
    // Whose each document is, when it was fetched and where it came from: Hamilton's input.
    for (const d of docs) {
      const origin = caseIds.has(d.textId) ? 'casebook' : suppliedIds.has(d.textId) ? 'person_supplied'
        : d.textId >= FILE_ID_BASE ? 'stored_file' : 'stored_text';
      const ocrPages = d.source.pages.filter((p) => p.method === 'ocr_tesseract' && p.page != null).map((p) => p.page!);
      const f = fileInfo.get(d.textId);
      documents[d.textId] = {
        institutionId: d.institutionId, fetchedAt: d.fetchedAt, origin, ...(ocrPages.length ? { ocrPages } : {}),
        ...(f ? { format: f.format, ...(f.role ? { role: f.role } : {}) } : {}),
      };
    }
    s.outputs = { documents: writeJson(stageDir, 'documents.json', documents) };
    if (input.supplied) s.outputs.suppliedFiles = writeJson(stageDir, 'supplied-files.json', supplied.files);
  });

  const feePagesVersion = FEE_PAGES_VERSION; // Knox always sees only a long document's fee pages
  let knox: KnoxOut | null = null;
  const knoxInputs = { documents: docs.length, prompt: KNOX_PROMPT_VERSION, feePages: feePagesVersion,
    ...(input.knoxFrom ? { reusedFrom: input.knoxFrom.runId } : {}) };
  await stage('knox', knoxInputs, async (s) => {
    // A fee on two documents keeps its copy on a publishing document (src/knox/read.ts).
    const publishing = new Set(publishingDocuments(documents).flatMap((i) => i.documents));
    const k = input.knoxFrom ? reuseKnox(input.knoxFrom, docs, documents, input.model) : await knoxStage(ctx, docs, stopped, publishing);
    if (input.knoxFrom) s.note = `Knox's reads reused from run ${input.knoxFrom.runId}: no Knox calls`;
    knox = k;
    s.counts = k.counts;
    s.failures.push(...k.failures);
    s.outputs = {
      fees: writeJson(stageDir, 'knox-fees.json', toLines(k.records.filter(isPractice))),
      caseFees: writeJson(stageDir, 'knox-case-fees.json', toLines(k.records.filter(isCase))),
      records: writeJson(stageDir, 'knox-records.json', k.records),
      report: writeJson(stageDir, 'knox-report.json',
        { runId, prompt: KNOX_PROMPT_VERSION, feePages: feePagesVersion, model: input.model, documents: k.documents,
          ...(input.knoxFrom ? { reusedFrom: input.knoxFrom.runId } : {}) }),
    };
  });
  const knoxOut = knox as KnoxOut | null;

  let darwin: DarwinOut | null = null;
  let darwinVerdictsPath = '';
  const darwinInputs = { fees: knoxOut?.records.length ?? 0, prompt: DARWIN_PROMPT_VERSION };
  await stage('darwin', darwinInputs, async (s) => {
    if (!knoxOut) {
      s.status = 'skipped';
      s.note = 'not run: Knox produced no output';
      return;
    }
    const d = await darwinStage(ctx, knoxOut.records, docs, stopped);
    darwin = d;
    s.counts = d.counts;
    s.failures.push(...d.failures);
    darwinVerdictsPath = writeJson(stageDir, 'darwin-verdicts.json', d.verdicts);
    s.outputs = {
      fees: writeJson(stageDir, 'darwin-fees.json', toLines(d.verdicts.filter(isPractice))),
      caseFees: writeJson(stageDir, 'darwin-case-fees.json', toLines(d.verdicts.filter(isCase))),
      verdicts: darwinVerdictsPath,
      report: writeJson(stageDir, 'darwin-report.json',
        { runId, prompt: DARWIN_PROMPT_VERSION, model: input.model, documents: d.documents, ...reportLists(d.verdicts) }),
    };
  });
  const darwinOut = darwin as DarwinOut | null;

  // Hamilton's sources rule (src/hamilton/publish-sources.ts), plain code: each institution's fees
  // are published from its fee schedules (consumer and business), or from all its fee pages when it
  // has no schedule. Kept fees on its other documents are set aside, listed in not-a-schedule.json,
  // never published. The final score uses the key cut to the same documents (src/deming/scope.ts).
  let fromSchedules: PublishSourcesResult | null = null;
  let publishSources: RunRecord['publishSources'] = null;
  let finalKey = input.key;
  if (darwinOut) {
    const m = choosePublishSources(darwinOut.unpaired, documents);
    fromSchedules = m;
    const urlOf = new Map(docs.map((d) => [d.textId, d.url ?? null]));
    const runDoc = (textId: number) => ({ textId, url: urlOf.get(textId) ?? null });
    const runDocs = new Map<number, InstitutionDocuments>(m.institutions.map((i) =>
      [i.institutionId, { publishing: i.documents.map(runDoc), setAside: i.setAside.map(runDoc) }]));
    const scoped = scopeKey(input.key, runDocs);
    finalKey = scoped.key;
    publishSources = {
      version: PUBLISH_SOURCES_VERSION, institutions: m.institutions.length,
      fromSchedules: m.institutions.filter((i) => i.basis === 'schedules').length,
      fromPages: m.institutions.filter((i) => i.basis === 'pages').length,
      setAside: m.setAside.length, keyLinesLeftOut: scoped.linesLeftOut, keyDocumentsLeftOut: scoped.documentsLeftOut, keyRepeatsFolded: scoped.repeatsFolded,
      chosen: writeJson(stageDir, 'publish-sources.json', m.institutions),
      setAsideFile: writeJson(stageDir, 'not-a-schedule.json', m.setAside),
    };
  }
  const score: RunRecord['score'] = { knox: null, final: null, allSources: null };
  let bySource: BySource | undefined;
  await stage('deming', { key: input.keyPath, keyName: input.key.name }, (s) => {
    if (!knoxOut || !darwinOut) {
      s.status = 'skipped';
      s.note = 'not run: Knox or Darwin produced no output';
      return;
    }
    // Only fees read from practice texts are scored; case texts are left out.
    score.knox = summarize(input.key, toLines(knoxOut.records.filter(isPractice)));
    const published = (fromSchedules?.published ?? darwinOut.verdicts).filter(isPractice);
    score.final = summarize(finalKey, toLines(published));
    score.allSources = summarize(input.key, toLines(darwinOut.verdicts.filter(isPractice)));
    // Measurement only: every kept fee split by the document it came from. Not gated.
    bySource = scoreBySource(input.key, darwinOut.verdicts.filter(isPractice),
      matchDocuments(input.key, docs.filter((d) => !caseIds.has(d.textId))));
    score.allSources.bySource = bySource;
    s.counts = {
      keyLines: score.final.keyLines, knoxFees: score.knox.readerFees,
      finalFees: score.final.readerFees, matched: score.final.matched,
      leftOutUnscored: score.final.againstUnscored ?? 0,
      // Precision (percent) with every fee left out on an unscored key line counted as an error.
      worstCasePrecisionPct: Math.round(1000 * (score.final.precisionWorstCase ?? 0)) / 10,
      ownDocumentFees: bySource.url.own.fees, otherDocumentFees: bySource.url.other.fees,
      allSourcesFees: score.allSources.readerFees, notAScheduleFees: fromSchedules?.setAside.length ?? 0,
      finalKeyLinesLeftOut: publishSources?.keyLinesLeftOut ?? 0,
    };
    s.note = 'Gates are judged on the final fees: every fee Darwin kept from the documents each '
      + 'institution publishes from (its fee schedules, or its fee pages when it has none), against the key '
      + 'cut to the same documents. Hamilton\'s holds are not applied. Knox\'s own score and the '
      + 'all-sources score use the whole key';
  });

  // Deming's step audit: every key line and every extra traced to the step that lost or made it.
  // It only reports: a failure in it is recorded, but never changes the run's status or blocks Hamilton.
  let steps: RunRecord['steps'] = null;
  await stage('audit', { key: input.keyPath }, (s) => {
    if (!knoxOut || !darwinOut) {
      s.status = 'skipped';
      s.note = 'not run: Knox or Darwin produced no output';
      return;
    }
    const review = stages.get('magellan')?.outputs.reviewList;
    const a = auditRun({
      key: input.key, docs: docs.filter((d) => !caseIds.has(d.textId)),
      ownTexts: input.keyTexts ?? input.texts, knox: knoxOut.records.filter(isPractice),
      reports: knoxOut.documents as unknown as KnoxDocReport[], verdicts: darwinOut.verdicts.filter(isPractice),
      notFetched: review && existsSync(review) ? JSON.parse(readFileSync(review, 'utf8')) : [],
      magellanRan: stages.get('magellan')?.status === 'ok', feePages: feePagesVersion, bySource,
    });
    steps = a.headline;
    s.counts = Object.fromEntries(Object.entries(a.headline).filter(([, v]) => v != null)) as Record<string, number>;
    s.outputs = writeAudit(stageDir, runId, a);
    s.note = 'One number per step; audit.md lists each step\'s top losses.';
  });

  if (book) {
    await stage('casebook', { cases: book.cases.length }, (s) => {
      if (!bookUsable) {
        for (const p of book.problems) s.failures.push({ item: 'casebook files', detail: p });
        if (!book.cases.length) {
          s.failures.push({ item: 'casebook', detail: 'the casebook holds no cases' });
        }
        s.note = 'the casebook could not be used, so no case was checked';
        return;
      }
      const reportPath = stages.get('knox')?.outputs.report;
      if (!darwinVerdictsPath || !reportPath) {
        s.status = 'skipped';
        s.note = 'not run: Darwin produced no output';
        return;
      }
      const r = casebookStage(book.cases, darwinVerdictsPath, reportPath);
      s.counts = { cases: r.results.length, passed: r.passed, failed: r.failed };
      s.outputs = { results: writeJson(stageDir, 'casebook.json', r.results) };
      for (const c of r.results.filter((x) => !x.pass)) {
        s.failures.push({ item: `case ${c.id}`, detail: c.reasons.join('; ') });
      }
    });
  } else {
    stages.set('casebook', newStage('casebook', 'skipped', 'no casebook was given to this cycle'));
  }

  // A run scored under another sources rule (a different key cut) is not compared: its drops
  // would be the rule's, not the reader's.
  const prev = previousRun(runsDir, input.key.name, runId,
    (r) => r.versions?.publishSources === PUBLISH_SOURCES_VERSION);
  const kind = inputKind({ stages: [...stages.values()] });
  const prevSteps = previousRun(runsDir, input.key.name, runId, (r) => r.steps != null && inputKind(r) === kind);
  const gates = checkGates(score.final);
  const gatesPassed = gates.every((g) => g.pass);
  const dropped = drops(prev?.score.final ?? null, score.final);
  const failedBefore = [...stages.values()].some((s) => s.status === 'failed' && s.name !== 'audit');
  const decided = stop ? 'stopped' : failedBefore ? 'failed' : 'complete';

  // Hamilton, last: publishes only a complete run whose gates all passed, and says why not.
  const gate = {
    runId, status: decided as RunRecord['status'], gatesPassed, barPassed: gatesPassed && dropped.length === 0, startedAt,
  };
  await stage('hamilton', { publishDir: input.publishDir }, (s) => {
    const blocked = runBlock(gate);
    if (blocked || !darwinOut) {
      s.status = 'skipped';
      s.note = blocked ?? 'not run: Darwin produced no output';
      return;
    }
    const r = publishRun({
      run: { ...gate, key: { name: input.key.name } },
      verdicts: fromSchedules?.published ?? darwinOut.verdicts,
      documents, outDir: input.publishDir, now: now(),
    });
    if (!r.published) {
      s.status = 'skipped';
      s.note = `nothing published: ${r.why}`;
      if (r.sorted) s.counts = { held: r.sorted.held.length, published: 0 };
      if (r.refusedFile) s.outputs = { refused: r.refusedFile };
      return;
    }
    const c = r.summary.counts;
    s.counts = {
      published: c.published, dollar: c.publishedDollar, rate: c.publishedRate, held: c.held,
      added: r.diff.added.length, removed: r.diff.removed.length,
      priceChanged: r.diff.priceChanged.length,
    };
    s.outputs = { version: r.dir, summary: join(r.dir, 'summary.json') };
    s.note = r.summary.note;
  });

  // The status was decided before Hamilton ran. Only a throw in Hamilton changes it, and a throw
  // leaves no version (publishRun removes a version whose latest pointer was not written), so a
  // run that published always says complete.
  const finalStop = stop as Stop | null;
  const ordered = STAGES.map((n) => stages.get(n)!);
  const status = stages.get('hamilton')!.status === 'failed' ? 'failed' : gate.status;
  const record: RunRecord = {
    runId, startedAt, finishedAt: now().toISOString(), status, stoppedAt: finalStop,
    model: input.model,
    versions: {
      knoxPrompt: KNOX_PROMPT_VERSION, knoxFeePages: feePagesVersion, darwinPrompt: DARWIN_PROMPT_VERSION,
      converter: CONVERTER_VERSION, quoteCheck: QUOTE_CHECK_VERSION, publishSources: PUBLISH_SOURCES_VERSION,
    },
    publishSources,
    key: {
      path: input.keyPath, name: input.key.name, kind: input.key.kind,
      institutions: input.key.institutions.length, lines: input.key.lines.length,
      linesByFamily: linesByFamily(input.key),
    },
    budget: {
      cycleBudgetUsd: input.cycleBudgetUsd, capUsd: input.client.capUsd,
      pauseAtUsd: input.client.pauseAt(),
      ledgerAtStartUsd, ledgerAtEndUsd: ledger.total(), spentUsd: ledger.total() - ledgerAtStartUsd,
    },
    stages: ordered, score, gates, gatesPassed, barPassed: gatesPassed && dropped.length === 0,
    steps, comparison: {
      previousRunId: prev?.runId ?? null, drops: dropped,
      // Step numbers only against the last complete run that read the same kind of input.
      stepsComparedWith: prevSteps?.runId ?? null, stepDrops: stepDrops(prevSteps?.steps, steps),
    },
    issues: [],
  };
  const recordPath = join(runsDir, `${runId}.json`);
  const drafts = issueDrafts(record, recordPath);
  record.issues = writeIssueDrafts(join(input.outDir, 'issues'), runId, drafts);
  writeFileSync(recordPath, JSON.stringify(record, null, 1));
  log(`run ${runId}: ${record.status}; gates ${gatesPassed ? 'pass' : 'not passed'}; ` +
    `${record.issues.length} issue draft(s); $${record.budget.spentUsd.toFixed(4)}`);
  return { record, recordPath };
}
