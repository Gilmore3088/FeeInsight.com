// The agreement experiment on the practice key: one version per run, each with its own budget.
//   node src/darwin/agree-cli.ts --version checkers|readers --texts <texts.json> --key <practice key.json>
//     --out-dir <dir> --ledger <ledger.jsonl> --budget-usd <n>
//     --claude <id:in:out> --openai <id:in:out> --gemini <id:in:out> [--claude-records <file>]
// A model is given as its id and its prices in USD per million tokens, from the provider's price
// list (none are kept in the repo), e.g. --openai gpt-6.1-terra:1:5. Keys come from the environment
// (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY) and are used only by the wrapper's transports.
// The budget is the run's hard cap: the wrapper refuses any call that could take the ledger past it.
// --claude-records reuses Claude's reading from an earlier run (its <claude id>.records.json), so
// both versions judge the same Claude list and Claude is paid once.
// Writes, in --out-dir: <model>.records.json for each reading, published.verdicts.json (every fee,
// kept or not, with why), disagreements.json, and result.json (spend by model, scores, counts).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { APPROVED_CAP_USD, createModelClient, routedTransport, type LedgerEntry, type SpendLedger } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { loadKey, validateKey } from '../deming/key-file.ts';
import { familyFeeLines } from '../fees/record.ts';
import { institutionRecords, readDocument, type ReadResult } from '../knox/read.ts';
import { refuseSealedKey, refuseSealedPath } from '../atlas/cycle.ts';
import { summarize } from '../atlas/stages.ts';
import { checkStored, markTwins, reportLists, type FeeToCheck, type StoredText, type Verdict } from './check.ts';
import { agreedVerdict, threeReaders, twoOfThree } from './agree.ts';

const PARALLEL = 4;
const opt = { type: 'string' } as const;
const { values: a } = parseArgs({ options: {
  version: opt, texts: opt, key: opt, 'out-dir': opt, ledger: opt, 'budget-usd': opt,
  claude: opt, openai: opt, gemini: opt, 'claude-records': opt,
} });

function model(spec: string | undefined, flag: string) {
  const [id, i, o] = (spec ?? '').split(':');
  if (!id || !(Number(i) > 0) || !(Number(o) > 0)) throw new Error(`--${flag} must be <model id>:<input price>:<output price>`);
  return { id, inputPerMillion: Number(i), outputPerMillion: Number(o) };
}
const budget = Number(a['budget-usd']);
if (!['checkers', 'readers'].includes(a.version ?? '') || !a.texts || !a.key || !a['out-dir'] || !a.ledger
  || !(budget > 0) || budget > APPROVED_CAP_USD) {
  console.error(`usage: see the top of this file. --version is checkers or readers; --budget-usd is above 0 and at most ${APPROVED_CAP_USD}`);
  process.exit(2);
}
const models = [model(a.claude, 'claude'), model(a.openai, 'openai'), model(a.gemini, 'gemini')];
const names = models.map((m) => m.id);
refuseSealedPath(a.key);
const key = loadKey(a.key);
refuseSealedKey(key);
const keyProblems = validateKey(key);
if (keyProblems.length) throw new Error(`the practice key has ${keyProblems.length} problem(s); nothing was run`);

mkdirSync(dirname(a.ledger), { recursive: true });
const file = new FileLedger(a.ledger);
const byModel: Record<string, number> = {};
const ledger: SpendLedger = {
  total: () => file.total(),
  record: (e: LedgerEntry) => { file.record(e); byModel[e.model] = (byModel[e.model] ?? 0) + e.costUsd; },
};
const spentBefore = file.total();
const client = createModelClient({
  transport: routedTransport(names, process.env), ledger, now: () => new Date(), capUsd: budget, pauseAtUsd: budget,
  prices: Object.fromEntries(models.map((m) => [m.id, { inputPerMillion: m.inputPerMillion, outputPerMillion: m.outputPerMillion }])),
});
const runId = `agree-${a.version}-${new Date().toISOString()}`;
const out = a['out-dir'];
mkdirSync(out, { recursive: true });
const write = (name: string, v: unknown) => writeFileSync(join(out, name), JSON.stringify(v, null, 1));
const texts = JSON.parse(readFileSync(a.texts, 'utf8')) as Record<string, StoredText>;

async function pool<T>(items: T[], work: (t: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await work(queue.shift()!); }));
}

/** One model reads every text as Knox does; a text it could not read is counted, never hidden. */
async function readAll(m: string): Promise<FeeToCheck[]> {
  const results = new Map<number, ReadResult[]>();
  const notRead: object[] = [];
  await pool(Object.entries(texts), async ([id, t]) => {
    try {
      const r = await readDocument({ client, model: m, runId, institutionId: t.institutionId, sourceDocumentId: Number(id),
        source: storedTextSource(Number(id), t.text, t.pageStarts), now: () => new Date() });
      results.set(t.institutionId, [...(results.get(t.institutionId) ?? []), r]);
    } catch (err) { notRead.push({ textId: Number(id), why: `${(err as Error).name}: ${(err as Error).message}` }); }
  });
  const fees = [...results.values()].flatMap((r) => institutionRecords(r)).map((x) => ({ family: x.family ?? '', record: x.record }));
  write(`${m}.records.json`, fees);
  write(`${m}.not-read.json`, notRead);
  console.error(`${m} read: ${fees.length} fees, ${notRead.length} texts not read`);
  return fees;
}

/** One model checks fees blind in Darwin's role. Verdicts come back in the fees' own order. */
async function checkAll(m: string, fees: FeeToCheck[]): Promise<Verdict[]> {
  const verdicts: Verdict[] = new Array(fees.length);
  const byDoc = new Map<number, number[]>();
  fees.forEach((f, i) => byDoc.set(f.record.sourceDocumentId, [...(byDoc.get(f.record.sourceDocumentId) ?? []), i]));
  await pool([...byDoc], async ([docId, idx]) => {
    const r = await checkStored({ client, model: m, runId, docId, fees: idx.map((i) => fees[i]), text: texts[String(docId)], budgetSpent: false });
    idx.forEach((i, j) => { verdicts[i] = r.verdicts[j]; });
  });
  console.error(`${m} checked ${fees.length} fees: kept ${verdicts.filter((v) => v.verdict === 'kept').length}`);
  return verdicts;
}

const claude = a['claude-records']
  ? JSON.parse(readFileSync(a['claude-records'], 'utf8')) as FeeToCheck[]
  : await readAll(names[0]);
let verdicts: Verdict[];
let counts: Record<string, number>;
if (a.version === 'checkers') {
  verdicts = twoOfThree(await checkAll(names[1], claude), await checkAll(names[2], claude), [names[1], names[2]]);
  counts = { claudeFees: claude.length };
} else {
  const { agreed, singles } = threeReaders([claude, await readAll(names[1]), await readAll(names[2])]);
  const rechecked: Verdict[] = [];
  for (const reader of [0, 1, 2]) {
    const fees = singles.filter((s) => s.reader === reader).map((s) => s.fee);
    const [x, y] = [0, 1, 2].filter((m) => m !== reader);
    if (fees.length) rechecked.push(...twoOfThree(await checkAll(names[x], fees), await checkAll(names[y], fees), [names[x], names[y]]));
  }
  verdicts = [...agreed.map((x) => agreedVerdict(x, names)), ...rechecked];
  counts = { agreed: agreed.length, singles: singles.length, singlesKeptOnRecheck: rechecked.filter((v) => v.verdict === 'kept').length };
}
verdicts = markTwins(verdicts);
const lists = reportLists(verdicts);
write('published.verdicts.json', verdicts);
write('disagreements.json', lists.rejections);
const result = {
  runId, version: a.version, models: names, budgetUsd: budget,
  spentUsd: file.total() - spentBefore, spentByModel: byModel, claudeReadReused: Boolean(a['claude-records']),
  counts: { ...counts, published: verdicts.length - lists.rejections.length, notPublished: lists.rejections.length, byReason: lists.byReason },
  score: summarize(key, familyFeeLines(verdicts)),
  claudeAloneScore: summarize(key, familyFeeLines(claude)),
};
write('result.json', result);
const pct = (x: number | null) => (x == null ? 'n/a' : `${(100 * x).toFixed(1)}%`);
console.log(`${a.version}: precision ${pct(result.score.precision)}, recall ${pct(result.score.recall)}, `
  + `spent $${result.spentUsd.toFixed(2)} (Claude alone: precision ${pct(result.claudeAloneScore.precision)}, recall ${pct(result.claudeAloneScore.recall)})`);
