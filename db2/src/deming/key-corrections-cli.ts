// node src/deming/key-corrections-cli.ts --key <practice key.json> --corrections <corrections.json>
//   --texts <texts.json> --out <corrected key.json>
// Applies the corrections a person accepted (decision "accept", decidedBy their name) to a practice
// key and writes the result to a new file; the input key is left as it is. Exits 1 on any problem,
// and then writes nothing. Rules: docs/practice-key-corrections.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applyCorrections, type CorrectionsFile } from './key-corrections.ts';
import { loadKey } from './key-file.ts';
import type { StoredText } from './key-check.ts';

const { values } = parseArgs({ options: {
  key: { type: 'string' }, corrections: { type: 'string' }, texts: { type: 'string' }, out: { type: 'string' },
} });
if (!values.key || !values.corrections || !values.texts || !values.out) {
  console.error('usage: --key <key.json> --corrections <corrections.json> --texts <texts.json> --out <out.json>');
  process.exit(2);
}
const file = JSON.parse(readFileSync(values.corrections, 'utf8')) as CorrectionsFile;
const raw = JSON.parse(readFileSync(values.texts, 'utf8')) as Record<string, StoredText>;
const texts = new Map(Object.entries(raw).map(([id, t]) => [Number(id), t]));
const r = applyCorrections(loadKey(values.key), file, texts);
console.log(`Applied ${r.applied.length}: ${r.applied.join(', ') || 'none'}`);
console.log(`Not in this key ${r.notInKey.length}: ${r.notInKey.join(', ') || 'none'}`);
console.log(`Waiting for a decision ${r.waiting.length}: ${r.waiting.join(', ') || 'none'}`);
if (r.problems.length) {
  console.error(`${r.problems.length} problem(s); nothing written:\n- ${r.problems.join('\n- ')}`);
  process.exit(1);
}
writeFileSync(values.out, JSON.stringify({ ...r.key, name: `${r.key.name}+${file.name}` }, null, 1));
console.log(`Wrote ${values.out}`);
