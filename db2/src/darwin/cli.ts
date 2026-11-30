// Run Darwin on the fees Knox kept and write the fees Darwin keeps in the scorer's shape.
//   node src/darwin/cli.ts --fees <knox records.json> --texts <texts.json> --out <fees.json>
//     --ledger <ledger.jsonl> --model <id> --input-price <usd per million>
//     --output-price <usd per million> --budget-usd <n>
// The fees file is Knox's `<out>.records.json`: a list of { family, record }. texts.json maps a
// stored text id to { institutionId, text, pageStarts }, the same file Knox read.
// Also writes <fees.json>.verdicts.json (every fee with its verdict and reason) and
// <fees.json>.report.json (the run, counts by reason, and every rejected fee).
// ANTHROPIC_API_KEY is read from the environment and used only by the wrapper's transport.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { anthropicTransport, createModelClient } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { checkDocument, keptFeeLines, reasonCounts, unchecked, type FeeToCheck, type Verdict } from './check.ts';
import { DARWIN_PROMPT_VERSION } from './prompt.ts';

// The same cap and pause James approved on 2026-11-29 for the wrapper (docs/model-wrapper.md).
// Darwin and Knox share one ledger file, so together they stay under it.
const CAP_USD = 400;
const PAUSE_AT_USD = 200;
const PARALLEL = 4;

interface StoredText { institutionId: number; text: string; pageStarts: number[] | null }

const { values } = parseArgs({ options: {
  fees: { type: 'string' }, texts: { type: 'string' }, out: { type: 'string' }, ledger: { type: 'string' }, model: { type: 'string' },
  'input-price': { type: 'string' }, 'output-price': { type: 'string' }, 'budget-usd': { type: 'string' },
} });
const inPrice = Number(values['input-price']), outPrice = Number(values['output-price']), budget = Number(values['budget-usd']);
if (!values.fees || !values.texts || !values.out || !values.ledger || !values.model || !(inPrice > 0) || !(outPrice > 0) || !(budget > 0)) {
  console.error('usage: --fees <records.json> --texts <texts.json> --out <fees.json> --ledger <ledger.jsonl> --model <id> --input-price <n> --output-price <n> --budget-usd <n>');
  process.exit(2);
}
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(2); }

const ledger = new FileLedger(values.ledger);
const client = createModelClient({
  transport: anthropicTransport({ apiKey }), prices: { [values.model]: { inputPerMillion: inPrice, outputPerMillion: outPrice } },
  capUsd: CAP_USD, pauseAtUsd: PAUSE_AT_USD, ledger, now: () => new Date(),
});
const runId = `darwin-${new Date().toISOString()}`;
const texts = JSON.parse(readFileSync(values.texts, 'utf8')) as Record<string, StoredText>;
const fees = JSON.parse(readFileSync(values.fees, 'utf8')) as FeeToCheck[];

const byDocument = new Map<number, FeeToCheck[]>();
for (const f of fees) byDocument.set(f.record.sourceDocumentId, [...(byDocument.get(f.record.sourceDocumentId) ?? []), f]);

const verdicts: Verdict[] = [];
const documents: object[] = [];

async function one([docId, docFees]: [number, FeeToCheck[]]) {
  const t = texts[String(docId)];
  if (!t) {
    verdicts.push(...unchecked(docFees, 'quote_not_in_text', `no stored text for document ${docId}`));
    documents.push({ textId: docId, fees: docFees.length, note: 'no stored text' });
    return;
  }
  if (ledger.total() >= budget) {
    verdicts.push(...unchecked(docFees, 'not_checked', `the run budget of $${budget} is spent`));
    documents.push({ textId: docId, fees: docFees.length, note: 'run budget spent' });
    return;
  }
  const r = await checkDocument({ client, model: values.model!, runId, source: storedTextSource(docId, t.text, t.pageStarts), fees: docFees });
  verdicts.push(...r.verdicts);
  const kept = r.verdicts.filter((v) => v.verdict === 'kept').length;
  documents.push({ textId: docId, institutionId: t.institutionId, fees: docFees.length, kept, turns: r.turns, costUsd: r.costUsd, notes: r.notes });
  console.error(`text ${docId}: kept ${kept} of ${docFees.length}, ${r.turns} turns, $${r.costUsd.toFixed(4)}`);
}

const queue = [...byDocument.entries()];
await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await one(queue.shift()!); }));

const rejections = verdicts.filter((v) => v.verdict === 'rejected').map((v) => ({
  institutionId: v.record.institutionId, sourceDocumentId: v.record.sourceDocumentId, page: v.record.page, family: v.family,
  feeName: v.record.feeName, quote: v.record.quote, product: v.record.product, reason: v.reason, note: v.note, correction: v.correction,
}));
writeFileSync(values.out, JSON.stringify(keptFeeLines(verdicts), null, 1));
writeFileSync(`${values.out}.verdicts.json`, JSON.stringify(verdicts, null, 1));
writeFileSync(`${values.out}.report.json`, JSON.stringify({
  runId, prompt: DARWIN_PROMPT_VERSION, model: values.model, spentUsd: ledger.total(), feesIn: fees.length,
  verdictsOut: verdicts.length, byReason: reasonCounts(verdicts), documents, rejections,
}, null, 1));
console.error(`${verdicts.length - rejections.length} kept, ${rejections.length} rejected of ${fees.length}; ledger total $${ledger.total().toFixed(4)}`);
