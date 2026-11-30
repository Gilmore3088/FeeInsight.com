// Publish one Atlas run. Run from db2/.
//   node src/hamilton/cli.ts --run out/atlas/runs/<run id>.json [--out out/hamilton]
// Reads the run record, Darwin's verdicts and Atlas's document list (the files the record
// names). Publishes only a complete run whose gates passed; otherwise it publishes nothing and
// says why. Writes out/hamilton/<run id>/ and moves out/hamilton/latest.json to it. Plain code:
// no model, no database, no network. Exits 1 when nothing was published.
// Atlas runs the same step as its last stage; this command is for a run published by hand.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { publishRun, runFiles } from './publish.ts';
import type { RunRecord } from '../atlas/record.ts';

const { values } = parseArgs({ options: {
  run: { type: 'string' }, out: { type: 'string', default: 'out/hamilton' },
} });
if (!values.run) {
  console.error('usage: --run <out/atlas/runs/<run id>.json> [--out out/hamilton]');
  process.exit(2);
}

const record = JSON.parse(readFileSync(values.run, 'utf8')) as RunRecord;
const { verdicts, documents, problems } = runFiles(record);
if (problems.length) {
  console.error(`nothing published:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
const result = publishRun({ run: record, verdicts, documents, outDir: values.out!, now: new Date() });
if (!result.published) {
  console.error(`nothing published: ${result.why}`);
  if (result.sorted) console.error(`held: ${result.sorted.held.length}`);
  if (result.refusedFile) console.error(`for James: ${result.refusedFile}`);
  process.exit(1);
}
const { counts, diff, heldByReason } = result.summary;
console.log(result.dir);
console.log(`published ${counts.publishedDollar} dollar and ${counts.publishedRate} rate fees `
  + `for ${counts.coveredInstitutions} institutions; held ${counts.held} ${JSON.stringify(heldByReason)}`);
console.log(`carried forward ${counts.carriedForward} rows of institutions this run did not cover `
  + `(${counts.expired} rows expired: over 90 days old); the catalog holds ${counts.catalogRows} rows`);
console.log(`against ${diff.previousVersion ?? 'nothing published before'}: ${diff.added} added, `
  + `${diff.removed} removed, ${diff.priceChanged} price changed`);
console.log(result.summary.note);
