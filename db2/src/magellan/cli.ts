// Run Magellan on a list of institutions and keep what it finds in a local folder.
//   node src/magellan/cli.ts --institutions <list.json> --out out/magellan --ledger out/ledger.jsonl
//     --contact <operator email or web address> --model <id> --input-price <usd per million>
//     --output-price <usd per million> --budget-usd <n>
// list.json is [{ "id": 1, "name": "...", "homeUrl": "https://..." }], given as data.
// Writes <out>/state.json (source_documents and institutions rows), <out>/files/<sha256>.<ext>,
// <out>/review-list.json and <out>/runs/<run id>.json (every fetch and what happened, so nothing
// is dropped silently). ANTHROPIC_API_KEY is read from the environment and used only by the
// wrapper's transport. Prices come from the provider's price list and are passed in.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { anthropicTransport, APPROVED_CAP_USD, APPROVED_PAUSE_AT_USD, createModelClient } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { createFetcher, nodeHttpGet, userAgent } from './fetcher.ts';
import { MAGELLAN_FIND_METHOD } from './find.ts';
import { MAGELLAN_PROMPT_VERSION } from './prompt.ts';
import { runMagellan } from './run.ts';
import { loadState, reviewList, type InstitutionInput } from './store.ts';

// James approved these for DB2 on 2026-11-29. Raising either needs his yes (docs/model-wrapper.md).
const CAP_USD = APPROVED_CAP_USD;
const PAUSE_AT_USD = APPROVED_PAUSE_AT_USD;

const { values } = parseArgs({ options: {
  institutions: { type: 'string' }, out: { type: 'string' }, ledger: { type: 'string' }, contact: { type: 'string' },
  model: { type: 'string' }, 'input-price': { type: 'string' }, 'output-price': { type: 'string' }, 'budget-usd': { type: 'string' },
} });
const inPrice = Number(values['input-price']), outPrice = Number(values['output-price']), budget = Number(values['budget-usd']);
if (!values.institutions || !values.out || !values.ledger || !values.contact || !values.model ||
    !(inPrice > 0) || !(outPrice > 0) || !(budget > 0) || budget > PAUSE_AT_USD) {
  console.error('usage: --institutions <list.json> --out <folder> --ledger <ledger.jsonl> --contact <email or web address> ' +
    `--model <id> --input-price <n> --output-price <n> --budget-usd <n, at most ${PAUSE_AT_USD}>`);
  process.exit(2);
}
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(2); }

const list = JSON.parse(readFileSync(values.institutions, 'utf8')) as InstitutionInput[];
const bad = list.filter((i) => !Number.isInteger(i?.id) || typeof i?.name !== 'string' || typeof i?.homeUrl !== 'string');
if (bad.length) { console.error(`${bad.length} entries need a whole-number id, a name and a homeUrl`); process.exit(2); }

const ledger = new FileLedger(values.ledger);
// The run budget is a lower pause point on the same capped wrapper, counted from what the ledger
// already holds, so this run cannot spend more than --budget-usd.
const client = createModelClient({
  transport: anthropicTransport({ apiKey }), prices: { [values.model]: { inputPerMillion: inPrice, outputPerMillion: outPrice } },
  capUsd: CAP_USD, pauseAtUsd: Math.min(PAUSE_AT_USD, ledger.total() + budget), ledger, now: () => new Date(),
});
const runId = `magellan-${new Date().toISOString()}`;
const fetcher = createFetcher({
  http: nodeHttpGet(), userAgent: userAgent(values.contact), now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});
const state = loadState(values.out);
const report = await runMagellan({ fetcher, client, model: values.model, runId, outDir: values.out, state, now: () => new Date() },
  list, (line) => console.error(line), () => ({ prompt: MAGELLAN_PROMPT_VERSION, findMethod: MAGELLAN_FIND_METHOD, model: values.model, spentUsd: ledger.total() }));
console.error(`${report.institutions.length} institutions; review list ${reviewList(state).length}; ledger total $${ledger.total().toFixed(4)}`);
