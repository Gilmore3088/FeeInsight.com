// Deming's casebook from the command line. Plain code, no model. Run from db2/.
//   node src/deming/casebook-cli.ts
//       Checks every case file is valid. Exits 1 on any problem.
//   node src/deming/casebook-cli.ts --fees <fees.json> [--report <fees.json.report.json>]
//       Also checks a pipeline run (Knox's fees file and its report) against every case.
//       Prints pass or fail per case and the count. Exits 1 when any case fails.
//   node src/deming/casebook-cli.ts texts --out <texts.json>
//       Writes the casebook's own texts in the shape Knox's CLI reads, so a run can cover them.
// Options: --dir <casebook folder> (default casebook), --root <repo root> (default ..).

import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { casebookTexts, loadCasebook } from './casebook.ts';
import { checkCasebook, loadKnoxRun } from './casebook-check.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  dir: { type: 'string', default: 'casebook' }, root: { type: 'string', default: '..' },
  fees: { type: 'string' }, report: { type: 'string' }, out: { type: 'string' },
} });

const book = loadCasebook(values.dir!, values.root!);
console.log(`Casebook: ${book.cases.length} cases in ${values.dir}`);
if (book.problems.length) {
  console.log(`${book.problems.length} problem(s) with the case files:\n- ${book.problems.join('\n- ')}`);
  process.exit(1);
}

if (positionals[0] === 'texts') {
  if (!values.out) { console.error('usage: texts --out <texts.json>'); process.exit(2); }
  const texts = casebookTexts(book.cases);
  writeFileSync(values.out, JSON.stringify(texts, null, 1));
  console.log(`Wrote ${Object.keys(texts).length} texts to ${values.out}`);
} else if (positionals.length) {
  console.error(`unknown command "${positionals[0]}"`);
  process.exit(2);
} else if (!values.fees) {
  console.log('Every case file is valid. Give --fees (and --report) to check a run against the cases.');
} else {
  const run = loadKnoxRun(values.fees, values.report ?? null);
  const { results, passed, failed } = checkCasebook(book.cases, run);
  for (const r of results) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}`);
    for (const why of r.reasons) console.log(`      ${why}`);
  }
  console.log(`\n${passed} of ${results.length} cases pass, ${failed} fail`);
  if (failed) process.exit(1);
}
