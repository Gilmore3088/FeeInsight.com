import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/public-stats", () => ({
  getPublicStatsSummary: vi.fn(async () => ({
    categories: 40,
    categoriesLabel: "40",
    observationsLabel: "1,000",
    institutionsLabel: "100",
  })),
}));

const headerPath = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => {
    if (headerPath.value === null) throw new Error("outside a request");
    return new Headers({ "x-pathname": headerPath.value });
  }),
}));

import { gateReturnPath, UpgradeGate } from "./upgrade-gate";

describe("UpgradeGate", () => {
  it("speaks to consumers without selling exports or district data", async () => {
    render(await UpgradeGate({ audience: "consumer", message: "Overdraft by charter, asset size and state" }));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Everything above stays free");
    expect(text).toContain("Hamilton, the Fee Insight workspace");
    expect(text).not.toMatch(/Fee Insight Pro|Hamilton Pro/);
    expect(text).not.toMatch(/CSV|district|API/i);
    expect(screen.getByRole("link", { name: /Request access/ })).toHaveAttribute("href", "/for-institutions#demo");
  });

  it("keeps the professional pitch by default", async () => {
    render(await UpgradeGate({}));
    expect(document.body.textContent).toContain("CSV exports");
  });

  it("asks for access rather than showing plans (James, 2026-11-30)", async () => {
    headerPath.value = "/research/market-concentration";
    render(await UpgradeGate({ message: "Market concentration" }));
    expect(screen.getByRole("link", { name: /Request access/ })).toHaveAttribute("href", "/for-institutions#demo");
    expect(document.body.textContent).not.toMatch(/plan|price|\$/i);
    headerPath.value = null;
  });

  it("prefers an explicit from and says what is locked", async () => {
    render(await UpgradeGate({ from: "/fees/overdraft", locked: "Overdraft by asset size." }));
    expect(document.body.textContent).toContain("Overdraft by asset size.");
    expect(document.body.textContent).not.toContain("CSV exports");
    expect(screen.getByRole("link", { name: /Request access/ })).toHaveAttribute("href", "/for-institutions#demo");
  });
});

describe("UpgradeGate links", () => {
  it("uses the caller's own internal link when one is given", async () => {
    headerPath.value = "/institution/8109";
    render(await UpgradeGate({ href: "/for-institutions#hamilton" }));
    expect(screen.getByRole("link", { name: /Request access/ })).toHaveAttribute("href", "/for-institutions#hamilton");
    headerPath.value = null;
  });

  it("ignores an outside link and keeps the default", async () => {
    render(await UpgradeGate({ href: "https://evil.example", from: "/fees" }));
    expect(screen.getByRole("link", { name: /Request access/ })).toHaveAttribute("href", "/for-institutions#demo");
  });

  it("compact: names Hamilton in full and shows the access link underlined at rest", async () => {
    render(await UpgradeGate({ compact: true, message: "Overdraft by state", from: "/fees/overdraft" }));
    expect(document.body.textContent).toContain("Overdraft by state with Hamilton, the Fee Insight workspace");
    const link = screen.getByRole("link", { name: /Request access/ });
    expect(link).toHaveAttribute("href", "/for-institutions#demo");
    expect(link.className.split(" ")).toContain("underline");
  });
});

describe("gateReturnPath", () => {
  it("allows only internal paths", () => {
    expect(gateReturnPath("/fees")).toBe("/fees");
    expect(gateReturnPath("//evil.example")).toBeNull();
    expect(gateReturnPath("https://evil.example")).toBeNull();
    expect(gateReturnPath(null)).toBeNull();
  });
});
