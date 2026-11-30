// Narrow a key to some fee families, so a reader built for those families gets a fair recall
// number. Plain code, no model. Every institution stays in the key, so coverage and precision
// still count fees read for an institution that has no line in those families.

import type { KeyFile } from './key-file.ts';

/** DB1's fee names (as `keyName` writes them) for Knox's three families. Daily caps are limits,
 * not fees, so they are not on the list. */
export const KNOX_FAMILY_NAMES = ['overdraft', 'continuous od', 'od protection transfer', 'nsf',
  'monthly maintenance', 'minimum balance'] as const;

export function narrowKey(k: KeyFile, names: readonly string[], label: string): KeyFile {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const newIndex = new Map<number, number>();
  const lines = k.lines.filter((l, i) => {
    if (!wanted.has(l.feeName.toLowerCase())) return false;
    newIndex.set(i, newIndex.size);
    return true;
  });
  const confirmations = k.confirmations
    .filter((c) => c.lineIndex == null || newIndex.has(c.lineIndex))
    .map((c) => ({ ...c, lineIndex: c.lineIndex == null ? null : newIndex.get(c.lineIndex)! }));
  return { ...k, name: `${k.name}-${label}`, drawRule: `${k.drawRule} Narrowed to: ${names.join(', ')}.`, lines, confirmations };
}
