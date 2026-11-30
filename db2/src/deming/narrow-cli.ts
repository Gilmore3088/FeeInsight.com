// node src/deming/narrow-cli.ts <key.json> > narrowed.json
// Writes a dev key narrowed to Knox's three families (overdraft, NSF, monthly maintenance).

import { loadKey } from './key-file.ts';
import { KNOX_FAMILY_NAMES, narrowKey } from './narrow.ts';

const [path] = process.argv.slice(2);
if (!path) { console.error('usage: node src/deming/narrow-cli.ts <key.json> > narrowed.json'); process.exit(2); }
const k = loadKey(path);
if (k.kind === 'sealed') { console.error('a sealed key is not narrowed here; only the scorer reads it'); process.exit(2); }
const n = narrowKey(k, KNOX_FAMILY_NAMES, 'knox-families');
console.error(`${n.lines.length} of ${k.lines.length} lines kept, ${n.institutions.length} institutions`);
console.log(JSON.stringify(n, null, 1));
