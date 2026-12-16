import { afterEach, describe, expect, it } from "vitest";
import {
  NON_INSTITUTION_TIER,
  PRO_ANNUAL_RANGE_LABEL,
  PRO_TIERS,
  annualPerMonthLabel,
  assetsDetail,
  callReportLabel,
  isProPlan,
  proPriceEnvVar,
  proPriceId,
  proTier,
  reportedAssetsLabel,
  tierForAssets,
  tierPriceLabel,
  tierPriceUsd,
} from "./pro-tiers";

describe("Pro tiers", () => {
  afterEach(() => {
    delete process.env.STRIPE_PRO_SMALL_ANNUAL_PRICE_ID;
  });

  it("prices by total assets in thousands: under $500M, $500M to under $2B, $2B and over", () => {
    expect(tierForAssets(0)).toBe("small");
    expect(tierForAssets(499_999)).toBe("small");
    expect(tierForAssets(500_000)).toBe("mid");
    expect(tierForAssets(1_999_999)).toBe("mid");
    expect(tierForAssets(2_000_000)).toBe("large");
    expect(tierForAssets(4_091_315_000)).toBe("large");
  });

  it("labels each tier the way it is charged, so exactly $500M and exactly $2B read as the higher tier", () => {
    expect(proTier(tierForAssets(500_000)!).assetsLabel).toBe("$500M to under $2B in assets");
    expect(proTier(tierForAssets(2_000_000)!).assetsLabel).toBe("$2B and over in assets");
    expect(proTier(tierForAssets(499_999)!).assetsLabel).toBe("Under $500M in assets");
  });

  it("has no tier when assets are unknown", () => {
    expect(tierForAssets(null)).toBeNull();
    expect(tierForAssets(undefined)).toBeNull();
    expect(tierForAssets(Number.NaN)).toBeNull();
    expect(tierForAssets(-1)).toBeNull();
  });

  it("shows James's yearly prices (sold annually only, Oct 26)", () => {
    expect(tierPriceLabel("small")).toBe("$1,500/yr");
    expect(tierPriceLabel("mid")).toBe("$3,000/yr");
    expect(tierPriceLabel("large")).toBe("$5,000/yr");
    expect(PRO_ANNUAL_RANGE_LABEL).toBe("$1,500 to $5,000 a year");
  });

  it("still prices the old monthly plans, so Stripe recognises subscriptions started before Oct 26", () => {
    expect(PRO_TIERS.map((tier) => tierPriceUsd(tier.key, "monthly"))).toEqual([150, 300, 500]);
    expect(PRO_TIERS.map((tier) => tierPriceUsd(tier.key))).toEqual([1_500, 3_000, 5_000]);
  });

  it("puts consultants and other organizations on the middle tier", () => {
    expect(NON_INSTITUTION_TIER).toBe("mid");
  });

  it("reads each tier's Stripe price from its own variable, closed until set", () => {
    expect(proPriceEnvVar("small", "annual")).toBe("STRIPE_PRO_SMALL_ANNUAL_PRICE_ID");
    expect(proPriceId("small", "annual")).toBeNull();
    process.env.STRIPE_PRO_SMALL_ANNUAL_PRICE_ID = " price_small_annual ";
    expect(proPriceId("small", "annual")).toBe("price_small_annual");
  });

  it("only accepts the plan on sale, so an old monthly link reads as no plan", () => {
    expect(isProPlan("monthly")).toBe(false);
    expect(isProPlan("annual")).toBe(true);
    expect(isProPlan("weekly")).toBe(false);
    expect(isProPlan(undefined)).toBe(false);
  });

  it("states the annual plan as a monthly figure", () => {
    expect(annualPerMonthLabel("small")).toBe("$125");
    expect(annualPerMonthLabel("mid")).toBe("$250");
    expect(annualPerMonthLabel("large")).toBe("$416.67");
  });
});

describe("the figures behind an institution's price", () => {
  it("states total assets without rounding across a tier's start", () => {
    expect(reportedAssetsLabel(4_447_362)).toBe("$4.44B");
    expect(reportedAssetsLabel(705_554_946)).toBe("$705.55B");
    expect(reportedAssetsLabel(1_999_999)).toBe("$1.99B");
    expect(reportedAssetsLabel(499_999)).toBe("$499M");
    expect(tierForAssets(1_999_999)).toBe("mid");
  });

  it("names the quarter and regulator of the call report", () => {
    expect(callReportLabel("2026-06-30", "fdic")).toBe("Q2 2026 FDIC call report");
    expect(callReportLabel("2025-12-31", "ncua")).toBe("Q4 2025 NCUA call report");
    expect(callReportLabel("2026-03-31", "other")).toBe("Q1 2026 call report");
    expect(callReportLabel("unknown", "fdic")).toBeNull();
  });

  it("puts the figure and its filing beside the tier", () => {
    expect(assetsDetail("$2B and over in assets", 4_447_362, { reportDate: "2026-06-30", source: "fdic" })).toBe(
      "$2B and over in assets: $4.44B reported in its Q2 2026 FDIC call report",
    );
    expect(assetsDetail("Under $500M in assets", 120_500, null)).toBe("Under $500M in assets: $120M in total assets on file");
  });
});
