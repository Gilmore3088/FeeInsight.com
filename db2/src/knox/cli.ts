// Run Knox on stored texts and write the kept fees in the scorer's shape.
//   node src/knox/cli.ts --texts <texts.json> --out <fees.json> --ledger <ledger.jsonl>
//     --model <id> --input-price <usd per million> --output-price <usd per million> --budget-usd <n>
// texts.json maps a stored text id to { institutionId, text, pageStarts } (a read-only copy).
// Prices come from the provider's price list and are passed in; none are kept in the repo.
// ANTHROPIC_API_KEY is read from the environment and used only by the wrapper's transport.
// Also writes <fees.json>.records.json (each kept fee's full record and family, the input Darwin
// checks) and <fees.json>.report.json: per document, the turns, cost, why it stopped, and every
// fee the quote check rejected, so nothing is dropped silently.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { anthropicTransport, APPROVED_CAP_USD, APPROVED_PAUSE_AT_USD, createModelClient } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { toFeeLine } from '../fees/record.ts';
import { institutionReconciliation, readDocument, type ReadResult } from './read.ts';
import { reconciliationReceipt } from './reprints.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { KNOX_PROMPT_VERSION } from './prompt.ts';
import { FEE_PAGES_VERSION } from './fee-pages.ts';

// James approved these on 2026-11-29. Raising either needs his yes (docs/model-wrapper.md).
const CAP_USD = APPROVED_CAP_USD;
const PAUSE_AT_USD = APPROVED_PAUSE_AT_USD;
const PARALLEL = 4;

interface StoredText { institutionId: number; text: string; pageStarts: number[] | null }

const { values } = parseArgs({ options: {
  texts: { type: 'string' }, out: { type: 'string' }, ledger: { type: 'string' }, model: { type: 'string' },
  'input-price': { type: 'string' }, 'output-price': { type: 'string' }, 'budget-usd': { type: 'string' },
} });
const inPrice = Number(values['input-price']), outPrice = Number(values['output-price']), budget = Number(values['budget-usd']);
if (!values.texts || !values.out || !values.ledger || !values.model || !(inPrice > 0) || !(outPrice > 0) || !(budget > 0)) {
  console.error('usage: --texts <texts.json> --out <fees.json> --ledger <ledger.jsonl> --model <id> --input-price <n> --output-price <n> --budget-usd <n>');
  process.exit(2);
}
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(2); }

const ledger = new FileLedger(values.ledger);
const client = createModelClient({
  transport: anthropicTransport({ apiKey }), prices: { [values.model]: { inputPerMillion: inPrice, outputPerMillion: outPrice } },
  capUsd: CAP_USD, pauseAtUsd: PAUSE_AT_USD, ledger, now: () => new Date(),
});
const runId = `knox-${new Date().toISOString()}`;
const texts = Object.entries(JSON.parse(readFileSync(values.texts, 'utf8')) as Record<string, StoredText>);
const results = new Map<number, ReadResult[]>();
const sources = new Map<number, StandardSource>();
const report: object[] = [];
let stopped = false, failed = false;

async function one([id, t]: [string, StoredText]) {
  const textId = Number(id);
  if (stopped) { report.push({ textId, institutionId: t.institutionId, note: 'not read: second-read provider stop or budget' }); return; }
  if (ledger.total() >= budget) { report.push({ textId, institutionId: t.institutionId, note: `not read: the run budget of $${budget} is spent` }); return; }
  try {
    const source = storedTextSource(textId, t.text, t.pageStarts); sources.set(textId, source);
    const r = await readDocument({
      client, model: values.model!, runId, institutionId: t.institutionId, sourceDocumentId: textId,
      source, now: () => new Date(),
    });
    results.set(t.institutionId, [...(results.get(t.institutionId) ?? []), r]);
    report.push({ textId, institutionId: t.institutionId, kept: r.fees.length, turns: r.turns, costUsd: r.costUsd, note: r.note, families: r.families, dropped: r.dropped, searches: r.searches, secondLook: r.secondLook, selection: r.selection, completion: r.completion });
    if (r.completion?.stopKind) { failed = true; if (r.completion.stopKind !== 'error') stopped = true; }
    console.error(`text ${textId}: kept ${r.fees.length}, dropped ${r.dropped.length}, ${r.turns} turns, $${r.costUsd.toFixed(4)} (${r.note})`);
  } catch (err) {
    failed = true;
    report.push({ textId, institutionId: t.institutionId, note: `not read: ${(err as Error).name}: ${(err as Error).message}` });
    console.error(`text ${textId}: not read (${(err as Error).name})`);
  }
}

const queue = [...texts];
await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await one(queue.shift()!); }));

const reconciliation = [...results.values()].map((r) => institutionReconciliation(r, undefined, sources));
const records = reconciliation.flatMap((r) => r.records);
const fees = records.map(({ record }) => toFeeLine(record));
writeFileSync(values.out, JSON.stringify(fees, null, 1));
writeFileSync(`${values.out}.records.json`, JSON.stringify(records, null, 1));
writeFileSync(`${values.out}.report.json`, JSON.stringify({ runId, prompt: KNOX_PROMPT_VERSION, feePages: FEE_PAGES_VERSION, model: values.model, spentUsd: ledger.total(), documents: report, reconciliation: reconciliation.map(reconciliationReceipt) }, null, 1));
console.error(`${fees.length} fees from ${results.size} institutions; ledger total $${ledger.total().toFixed(4)}`);
if (failed) process.exitCode = 1;
