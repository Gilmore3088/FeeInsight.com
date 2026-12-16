// Run one Atlas cycle on the practice key. Run from db2/.
//   node src/atlas/cli.ts --texts <texts.json> --key <practice key.json> --ledger out/ledger.jsonl
//     --model <id> --input-price <usd per million> --output-price <usd per million>
//     --budget-usd <n, at most the pause point> [--out out/atlas] [--casebook casebook] [--root ..]
//     [--institutions <list.json> --contact <email or web address> [--magellan-out out/magellan]]
//     [--publish-out out/hamilton] [--key-texts <texts the key was recorded from>]
//     [--supplied-files <dir>] [--knox-from <earlier run folder>]
// --supplied-files reads files a person got by hand for institutions Magellan cannot reach
// (<dir>/<institutionId>/<file>, listed in <dir>/manifest.json with source address and date;
// src/atlas/supplied.ts). They go through Rosetta, Knox and Darwin like fetched files, labelled
// person_supplied.
// --knox-from reuses an earlier run's Knox reads when they are this cycle's (src/atlas/knox-from.ts).
// With --institutions, Magellan runs first: it finds and fetches each institution's sources
// under robots.txt, with a User-Agent that names the operator's --contact, and Rosetta converts
// its current stored files with the stored texts. Without it, nothing is fetched.
// texts.json maps a stored text id to { institutionId, text, pageStarts } (the read-only copy,
// the same file Knox's and Darwin's CLIs read). The casebook's own texts are read in the same
// cycle and every case is checked. Writes out/atlas/runs/<run id>.json, the stage outputs in
// out/atlas/runs/<run id>/, and issue drafts in out/atlas/issues/. Last, Hamilton publishes a
// complete run whose gates passed to out/hamilton/<run id>/ (src/hamilton); otherwise it is skipped. Exits 1 when the cycle
// stopped or failed, or a gate was not passed. A score drop alone does not change the exit code
// yet (barPassed in the record): James decides when it becomes a hard fail.
// ANTHROPIC_API_KEY is read from the environment and used only by the wrapper's transport, for
// Knox's and Darwin's calls; Atlas itself makes none. Atlas files nothing: drafts stay files.

import { readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { anthropicTransport } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import { loadKey } from '../deming/key-file.ts';
import type { InstitutionInput } from '../magellan/store.ts';
import {
  cycleClient, readCasebook, refuseSealedPath, refuseSealedKey, runCycle, PAUSE_AT_USD,
} from './cycle.ts';
import { checkInstitutionList, magellanStage } from './fetch.ts';
import { loadSuppliedFiles } from './supplied.ts';
import { loadSavedKnox, savedKnoxProblems } from './knox-from.ts';
import type { FetchStage, StoredText } from './record.ts';

const { values } = parseArgs({ options: {
  texts: { type: 'string' }, key: { type: 'string' }, ledger: { type: 'string' }, 'key-texts': { type: 'string' },
  model: { type: 'string' }, 'input-price': { type: 'string' }, 'output-price': { type: 'string' },
  'budget-usd': { type: 'string' },
  out: { type: 'string', default: 'out/atlas' },
  casebook: { type: 'string', default: 'casebook' }, root: { type: 'string', default: '..' },
  institutions: { type: 'string' }, contact: { type: 'string' },
  'magellan-out': { type: 'string', default: 'out/magellan' },
  'publish-out': { type: 'string', default: 'out/hamilton' },
  'supplied-files': { type: 'string' }, 'knox-from': { type: 'string' },
}, allowNegative: true });
const inPrice = Number(values['input-price']);
const outPrice = Number(values['output-price']);
const budget = Number(values['budget-usd']);
const pricesOk = inPrice > 0 && outPrice > 0;
const budgetOk = budget > 0 && budget <= PAUSE_AT_USD;
if (!values.texts || !values.key || !values.ledger || !values.model || !pricesOk || !budgetOk) {
  console.error('usage: --texts <texts.json> --key <practice key.json> --ledger <ledger.jsonl> ' +
    `--model <id> --input-price <n> --output-price <n> --budget-usd <n, at most ${PAUSE_AT_USD}> ` +
    '[--out out/atlas] [--casebook casebook] [--root ..] '
    + '[--institutions <list.json> --contact <email or web address> '
    + '[--magellan-out out/magellan]] [--publish-out out/hamilton] [--supplied-files <dir>] '
    + '[--knox-from <earlier run folder>]');
  process.exit(2);
}
if (values.institutions && !values.contact?.trim()) {
  console.error('--institutions needs --contact: Magellan names the operator in its User-Agent');
  process.exit(2);
}
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(2); }

// The real path, links followed, is checked before the key is opened.
let keyPath: string;
try {
  keyPath = realpathSync(values.key);
  refuseSealedPath(keyPath);
} catch (err) { console.error((err as Error).message); process.exit(2); }
const key = loadKey(keyPath);
try {
  refuseSealedKey(key);
} catch (err) { console.error((err as Error).message); process.exit(2); }

const texts = JSON.parse(readFileSync(values.texts, 'utf8')) as Record<string, StoredText>;
// Deming's step audit checks each key line against the text it was recorded from (default: --texts).
const keyTexts = values['key-texts'] ? JSON.parse(readFileSync(values['key-texts'], 'utf8')) as Record<string, StoredText> : undefined;
const casebook = readCasebook(values.casebook!, values.root!);

let fetch: FetchStage | undefined;
let list: InstitutionInput[] = [];
if (values.institutions) {
  list = JSON.parse(readFileSync(values.institutions, 'utf8')) as InstitutionInput[];
  const problems = checkInstitutionList(list);
  if (problems.length) { console.error(problems.join('\n')); process.exit(2); }
  fetch = magellanStage({ list, outDir: values['magellan-out']!, contact: values.contact! });
}
const now = () => new Date();
// Files a person supplied for institutions Magellan cannot reach: read like stored files. Each
// must name an institution on the list, whose home page says which site its source should be on.
if (values['supplied-files'] && !values.institutions) {
  console.error('--supplied-files needs --institutions: each supplied file must name a listed institution');
  process.exit(2);
}
const supplied = values['supplied-files'] ? loadSuppliedFiles(values['supplied-files'], now(), list) : undefined;
const knoxFrom = values['knox-from'] ? loadSavedKnox(values['knox-from']) : undefined;
const knoxFromProblems = knoxFrom ? savedKnoxProblems(knoxFrom, values.model) : []; // refused before Magellan spends
if (knoxFromProblems.length) { console.error(`--knox-from: ${knoxFromProblems.join('; ')}`); process.exit(2); }
const ledger = new FileLedger(values.ledger);
try {
  const client = cycleClient({
    transport: anthropicTransport({ apiKey }),
    prices: { [values.model]: { inputPerMillion: inPrice, outputPerMillion: outPrice } },
    ledger, budgetUsd: budget, now,
  });
  const { record, recordPath } = await runCycle({
    runId: `atlas-${now().toISOString().replace(/[:.]/g, '-')}`,
    outDir: values.out!, publishDir: values['publish-out']!,
    client, ledger, model: values.model, cycleBudgetUsd: budget,
    texts, textsPath: values.texts, keyTexts, key, keyPath, casebook, fetch, supplied, knoxFrom,
    now, log: (line) => console.error(line),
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
