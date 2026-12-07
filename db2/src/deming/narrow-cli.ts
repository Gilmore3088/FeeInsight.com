// node src/deming/narrow-cli.ts <key.json> [family ...] > narrowed.json
// With no family named, writes the dev key narrowed to milestone 2's three families (overdraft,
// NSF, monthly maintenance), as before. With family ids (src/fees/families.ts), narrows to those;
// "all" means every family, which leaves out only lines in no family (loans and the like).

import { loadKey } from './key-file.ts';
import { KNOX_FAMILY_NAMES, keyNames, narrowKey } from './narrow.ts';
import { FAMILIES, isFamily, type Family } from '../fees/families.ts';

const [path, ...asked] = process.argv.slice(2);
if (!path) { console.error('usage: node src/deming/narrow-cli.ts <key.json> [family ... | all] > narrowed.json'); process.exit(2); }
const unknown = asked.filter((a) => a !== 'all' && !isFamily(a));
if (unknown.length) { console.error(`not a family: ${unknown.join(', ')}; families: ${FAMILIES.join(', ')}`); process.exit(2); }
const k = loadKey(path);
if (k.kind === 'sealed') { console.error('a sealed key is not narrowed here; only the scorer reads it'); process.exit(2); }
const families: Family[] = asked.includes('all') ? [...FAMILIES] : (asked as Family[]);
const n = families.length
  ? narrowKey(k, keyNames(families), asked.includes('all') ? 'all-families' : families.join('-'))
  : narrowKey(k, KNOX_FAMILY_NAMES, 'knox-families');
console.error(`${n.lines.length} of ${k.lines.length} lines kept, ${n.institutions.length} institutions`);
console.log(JSON.stringify(n, null, 1));
