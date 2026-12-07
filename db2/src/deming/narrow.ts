// Narrow a key to some fee families, so a reader built for those families gets a fair recall
// number. Plain code, no model. Every institution stays in the key, so coverage and precision
// still count fees read for an institution that has no line in those families.

import type { KeyFile } from './key-file.ts';
import { FAMILIES, type Family } from '../fees/families.ts';

/** DB1's fee names (as `keyName` writes them) for each family: the practice key's own categories
 * (docs/families.md has the line counts). Daily caps are limits, not fees, and loan, mortgage,
 * credit card and other names outside the families are on no list. */
export const KEY_NAMES_BY_FAMILY: Record<Family, readonly string[]> = {
  overdraft: ['overdraft', 'continuous od'],
  nsf: ['nsf'],
  od_transfer: ['od protection transfer'],
  monthly_maintenance: ['monthly maintenance'],
  minimum_balance: ['minimum balance'],
  dormant: ['dormant account'],
  early_closure: ['early closure'],
  paper_statement: ['paper statement', 'estatement fee'],
  stop_payment: ['stop payment'],
  atm: ['atm non network', 'atm international', 'balance inquiry'],
  wire: ['wire domestic outgoing', 'wire domestic incoming', 'wire intl outgoing', 'wire intl incoming'],
  official_check: ['cashiers check', 'money order'],
  counter_check: ['counter check', 'check printing'],
  card_replacement: ['card replacement', 'rush card'],
  foreign_transaction: ['card foreign txn'],
  deposited_item_return: ['deposited item return'],
  research_copy: ['account research', 'document reproduction', 'check image', 'account verification', 'returned mail'],
  safe_deposit_box: ['safe deposit box'],
  check_cashing: ['check cashing'],
  legal_process: ['garnishment levy', 'legal process'],
  notary: ['notary fee'],
  bill_pay: ['bill pay'],
  coin_counting: ['coin counting'],
  ira: ['ira termination', 'ira distribution', 'ira administration'],
  ach: ['ach origination', 'ach return'],
  // DB1 filed most night depository bags as "unmapped", a name with no meaning of its own, so it is
  // on no list: those lines stay outside every family by name (docs/families.md).
  night_deposit: ['night deposit'],
  gift_card: ['gift card purchase', 'prepaid card reload'],
  courier: ['courier delivery'],
  mobile_deposit: ['mobile deposit'],
};

/** The three-family key of milestone 2, kept as it was so its runs stay comparable. */
export const KNOX_FAMILY_NAMES = ['overdraft', 'continuous od', 'od protection transfer', 'nsf',
  'monthly maintenance', 'minimum balance'] as const;

/** DB1's key names for the given families, in family order. */
export function keyNames(families: readonly Family[]): string[] {
  return families.flatMap((f) => KEY_NAMES_BY_FAMILY[f]);
}

/** The family a key line's name belongs to, or null when it is in none. */
export function familyOfKeyName(name: string): Family | null {
  const n = name.toLowerCase();
  return FAMILIES.find((f) => KEY_NAMES_BY_FAMILY[f].includes(n)) ?? null;
}

/** A key line's family: its `family` field when set, else the family its key name belongs to. */
export function keyLineFamily(l: { feeName: string; family?: string | null }): Family | null {
  if (l.family) return FAMILIES.find((f) => f === l.family) ?? null;
  return familyOfKeyName(l.feeName);
}

/** How many key lines fall in each family, and how many in none ("outside"). */
export function linesByFamily(k: KeyFile): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of k.lines) {
    const f = keyLineFamily(l) ?? 'outside';
    out[f] = (out[f] ?? 0) + 1;
  }
  return out;
}

export function narrowKey(k: KeyFile, names: readonly string[], label: string): KeyFile {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  // A line named as printed keeps its family field; it is kept when a wanted name is of that family.
  const wantedFamilies = new Set(names.map((n) => familyOfKeyName(n)).filter((f) => f != null));
  const newIndex = new Map<number, number>();
  const lines = k.lines.filter((l, i) => {
    const keep = l.family ? wantedFamilies.has(keyLineFamily(l)!) : wanted.has(l.feeName.toLowerCase());
    if (!keep) return false;
    newIndex.set(i, newIndex.size);
    return true;
  });
  const confirmations = k.confirmations
    .filter((c) => c.lineIndex == null || newIndex.has(c.lineIndex))
    .map((c) => ({ ...c, lineIndex: c.lineIndex == null ? null : newIndex.get(c.lineIndex)! }));
  return { ...k, name: `${k.name}-${label}`, drawRule: `${k.drawRule} Narrowed to: ${names.join(', ')}.`, lines, confirmations };
}
