import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { countyCodeSpellings, sodCertNumber, sodCountyCodes } from "./sod-keys";

describe("Summary of Deposits keys", () => {
  it("keeps only the certs a text comparison could have matched", () => {
    expect(sodCertNumber("1234")).toBe(1234);
    expect(sodCertNumber("0")).toBe(0);
    for (const cert of [null, undefined, "", " 12", "0123", "12a", "-5", "1.0", "99999999999"]) {
      expect(sodCertNumber(cert)).toBeNull();
    }
  });

  it("turns stored county codes into integers and drops ones no row could match", () => {
    expect(sodCountyCodes(["12103", "6037", "06037", "x"])).toEqual([12103, 6037]);
  });

  it("lists every stored code that pads to the county", () => {
    expect(countyCodeSpellings(["12103"])).toEqual(["12103"]);
    expect(countyCodeSpellings(["01003", "00501"])).toEqual(["01003", "1003", "00501", "0501", "501"]);
    expect(countyCodeSpellings(["1003", "abcde"])).toEqual([]);
  });
});

/**
 * Guard for findings/2026-12-16-branch-reads-cast-past-their-indexes.md: the public data readers
 * compare the branch table's integer keys as integers, so the (cert, year) and
 * (county_fips, year) indexes apply.
 */
describe("branch reads use the branch table's indexes", () => {
  it("never compares cert or county_fips as text in a WHERE clause", () => {
    const dir = join(__dirname);
    const offenders: string[] = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts") || file === "sod-keys.ts") continue;
      const text = readFileSync(join(dir, file), "utf8");
      for (const pattern of [/\bcert::text\s*=/, /\bcounty_fips::text\s*=\s*ANY/, /LPAD\(geo_code, 5, '0'\)\s*=\s*ANY/]) {
        if (pattern.test(text)) offenders.push(`${file}: ${pattern}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
