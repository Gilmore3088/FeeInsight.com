// Run one Atlas cycle on the practice key. Run from db2/.
//   node src/atlas/cli.ts --texts <texts.json> --key <practice key.json> --ledger out/ledger.jsonl
//     --model <id> --input-price <usd per million> --output-price <usd per million>
//     --budget-usd <n, at most 200> [--out out/atlas]
// texts.json maps a stored text id to { institutionId, text, pageStarts } (the read-only copy,
// the same file Knox's and Darwin's CLIs read). Writes out/atlas/runs/<run id>.json, the stage
// outputs in out/atlas/runs/<run id>/, and issue drafts in out/atlas/issues/. Exits 1 when the
// cycle stopped or failed, or a gate was not passed, so whatever runs it can tell.
// ANTHROPIC_API_KEY is read from the environment and used only by the wrapper's transport, for
// Knox's and Darwin's calls; Atlas itself makes none. Atlas files nothing: drafts stay files.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { anthropicTransport } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { loadKey } from '../deming/key-file.ts';
import { cycleClient, refuseSealedPath, refuseSealedKey, runCycle, PAUSE_AT_USD } from './cycle.ts';
import type { StoredText } from './record.ts';

const { values } = parseArgs({ options: {
  texts: { type: 'string' }, key: { type: 'string' }, ledger: { type: 'string' }, model: { type: 'string' },
  'input-price': { type: 'string' }, 'output-price': { type: 'string' }, 'budget-usd': { type: 'string' },
  out: { type: 'string', default: 'out/atlas' },
} });
const inPrice = Number(values['input-price']), outPrice = Number(values['output-price']), budget = Number(values['budget-usd']);
if (!values.texts || !values.key || !values.ledger || !values.model || !(inPrice > 0) || !(outPrice > 0) || !(budget > 0) || budget > PAUSE_AT_USD) {
  console.error('usage: --texts <texts.json> --key <practice key.json> --ledger <ledger.jsonl> --model <id> ' +
    `--input-price <n> --output-price <n> --budget-usd <n, at most ${PAUSE_AT_USD}> [--out out/atlas]`);
  process.exit(2);
}
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(2); }

const keyPath = resolve(values.key);
try {
  refuseSealedPath(keyPath);
} catch (err) { console.error((err as Error).message); process.exit(2); }
const key = loadKey(keyPath);
try {
  refuseSealedKey(key);
} catch (err) { console.error((err as Error).message); process.exit(2); }

const texts = JSON.parse(readFileSync(values.texts, 'utf8')) as Record<string, StoredText>;
const ledger = new FileLedger(values.ledger);
const now = () => new Date();
try {
  const client = cycleClient({
    transport: anthropicTransport({ apiKey }), prices: { [values.model]: { inputPerMillion: inPrice, outputPerMillion: outPrice } },
    ledger, budgetUsd: budget, now,
  });
  const { record, recordPath } = await runCycle({
    runId: `atlas-${now().toISOString().replace(/[:.]/g, '-')}`, outDir: values.out!, client, ledger, model: values.model,
    cycleBudgetUsd: budget, texts, textsPath: values.texts, key, keyPath, now, log: (line) => console.error(line),
  });
  console.log(recordPath);
  for (const issue of record.issues) console.log(`issue draft: ${issue}`);
  if (record.status !== 'complete' || !record.gatesPassed) process.exitCode = 1;
} catch (err) {
  console.error(`${(err as Error).name}: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  ledger.release();
}
