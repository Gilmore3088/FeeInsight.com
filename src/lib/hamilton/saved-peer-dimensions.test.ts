import { describe, expect, it } from "vitest";

import { PEER_REGULATORS } from "@/lib/peer-set-dimensions";
import { defaultPeerSetName } from "./peer-set-name";
import {
  PEER_REGULATOR_LABELS,
  describeSavedPeerDimensions,
  hasSavedPeerDimensions,
  parseSavedPeerDimensions,
  parseSavedPeerDimensionsForm,
  storedSavedPeerDimensions,
} from "./saved-peer-dimensions";

const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
};

describe("saved peer group dimensions", () => {
  it("use the shared peer-set module's regulator list", () => {
    expect(PEER_REGULATOR_LABELS).toEqual(PEER_REGULATORS);
  });

  it("reads every stored dimension back", () => {
    const stored = {
      asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ", "fdic"], cu_charter: "federal",
      holding_company_rssd: "1234",
    };
    expect(parseSavedPeerDimensions(stored)).toEqual(stored);
    expect(parseSavedPeerDimensions(JSON.stringify(stored))).toEqual(stored);
  });

  it("leaves out malformed values and unknown keys instead of guessing", () => {
    expect(parseSavedPeerDimensions({
      asset_min: "500", asset_max: -1, regulators: ["occ", "cfpb", 7, "occ"], cu_charter: "national",
      holding_company_rssd: "12a", market_code: 19100, nearest: 10,
    })).toEqual({ regulators: ["occ"] });
    expect(parseSavedPeerDimensions({ asset_min: 9, asset_max: 3 })).toBeNull();
    expect(parseSavedPeerDimensions(null)).toBeNull();
    expect(parseSavedPeerDimensions("not json")).toBeNull();
    expect(parseSavedPeerDimensions([1, 2])).toBeNull();
    expect(hasSavedPeerDimensions({})).toBe(false);
  });

  it("never reads or stores the display name", () => {
    expect(parseSavedPeerDimensions({ holding_company_rssd: "1", holding_company_name: "Fake" })).toEqual({ holding_company_rssd: "1" });
    expect(storedSavedPeerDimensions({ holding_company_rssd: "1", holding_company_name: "Capital City Bank Group" }))
      .toEqual({ holding_company_rssd: "1" });
  });

  it("describes a group in plain words", () => {
    expect(describeSavedPeerDimensions({ asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["fed", "occ"] })).toEqual([
      "Total assets $500M to $2B",
      "Regulator: Federal Reserve, OCC",
    ]);
    expect(describeSavedPeerDimensions({ asset_min: 10_000_000_000 })).toEqual(["Total assets at least $10B"]);
    expect(describeSavedPeerDimensions({ cu_charter: "state" })).toEqual(["State-chartered credit unions"]);
    expect(describeSavedPeerDimensions({ holding_company_rssd: "1" })).toEqual(["Same holding company (name not on record)"]);
    expect(describeSavedPeerDimensions({ holding_company_rssd: "1", holding_company_name: "Capital City Bank Group" }))
      .toEqual(["Same holding company: Capital City Bank Group"]);
  });

  it("names an unnamed group from its wider dimensions too", () => {
    expect(defaultPeerSetName({ charter_type: "bank", advanced: { asset_max: 750_000_000, regulators: ["occ"] } }))
      .toBe("Banks · Total assets at most $750M · Regulator: OCC");
  });

  it("never cuts a long name mid-word", () => {
    const name = defaultPeerSetName({
      charter_type: "bank", states: ["GA", "FL", "AL"],
      advanced: { asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ", "fdic", "fed"], holding_company_rssd: "1" },
    });
    expect(name).toBe("Georgia, Florida, Alabama · Banks · Total assets $500M to $2B");
    expect(name.length).toBeLessThanOrEqual(100);
  });
});

describe("the form's wider dimensions", () => {
  it("reads $ millions as whole dollars and keeps blanks out", () => {
    expect(parseSavedPeerDimensionsForm(form([
      ["asset_min_m", "$500"], ["asset_max_m", "2,000"], ["regulators", "occ"], ["regulators", "fdic"], ["regulators", "occ"],
      ["cu_charter", ""], ["holding_company_rssd", "1234"],
    ]), "bank")).toEqual({
      ok: true,
      dims: { asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ", "fdic"], holding_company_rssd: "1234" },
    });
    expect(parseSavedPeerDimensionsForm(form([["asset_min_m", ""], ["cu_charter", ""]]), null)).toEqual({ ok: true, dims: null });
    expect(parseSavedPeerDimensionsForm(form([["cu_charter", "federal"]]), "credit_union"))
      .toEqual({ ok: true, dims: { cu_charter: "federal" } });
  });

  for (const [why, entries, charter, message, field] of [
    ["min above max", [["asset_min_m", "900"], ["asset_max_m", "100"]], null, "The lowest total assets can't be more than the highest.", "assets"],
    ["negative assets", [["asset_min_m", "-1"]], null, "Enter total assets as a number", "assets"],
    ["letters for assets", [["asset_max_m", "lots"]], null, "Enter total assets as a number", "assets"],
    ["an unknown regulator", [["regulators", "cfpb"]], null, "Choose regulators from the list.", "regulators"],
    ["the NCUA on banks", [["regulators", "ncua"]], "bank", "The NCUA regulates credit unions", "regulators"],
    ["an unknown CU charter", [["cu_charter", "national"]], null, "Choose a federal or state charter.", "cu_charter"],
    ["a CU charter on banks", [["cu_charter", "state"]], "bank", "applies only to credit unions", "cu_charter"],
    ["a malformed holding company", [["holding_company_rssd", "abc"]], null, "Clear the holding company box", "holding_company_rssd"],
  ] as [string, [string, string][], string | null, string, string][]) {
    it(`refuses ${why}`, () => {
      const result = parseSavedPeerDimensionsForm(form(entries), charter);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain(message);
        expect(result.field).toBe(field);
      }
    });
  }
});
