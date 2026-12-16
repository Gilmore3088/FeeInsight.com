/**
 * Keys for matching Summary of Deposits rows by their integer columns.
 *
 * `institution_branch_deposits.cert` and `.county_fips` are integers with indexes on
 * (cert, year) and (county_fips, year). A query that compares them as text
 * (`b.cert::text = $1`, `b.county_fips::text = ANY($1)`) cannot use either index and reads every
 * branch of the year instead (findings/2026-12-16-branch-reads-cast-past-their-indexes.md).
 * These turn the text keys callers hold into integers, keeping only the values the old text
 * comparison could have matched: an integer's own text, with no sign, spaces or leading zeros.
 */

function canonicalInteger(value: string): number | null {
  if (!/^(0|[1-9][0-9]*)$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= 2147483647 ? n : null;
}

/** An FDIC cert held as text, as the integer the branch rows store, or null when no row could match it. */
export function sodCertNumber(cert: string | null | undefined): number | null {
  return cert == null ? null : canonicalInteger(cert);
}

/** County codes held as text ("12103"), as the integers the branch rows store. */
export function sodCountyCodes(countyFips: readonly string[]): number[] {
  return countyFips.map(canonicalInteger).filter((n): n is number => n !== null);
}

/**
 * Every stored code that pads to one of these five-digit county codes ("01003" and "1003"), so a
 * lookup can compare the stored code directly (and use its index) where it used to pad every
 * stored row first (`LPAD(geo_code, 5, '0') = ANY(...)`). A code that is not five digits padded
 * to nothing before either, so it is left out.
 */
export function countyCodeSpellings(countyFips: readonly string[]): string[] {
  const out = new Set<string>();
  for (const fips of countyFips) {
    if (!/^[0-9]{5}$/.test(fips)) continue;
    for (let code = fips; code.length > 0; code = code.slice(1)) {
      out.add(code);
      if (code[0] !== "0") break;
    }
  }
  return [...out];
}
