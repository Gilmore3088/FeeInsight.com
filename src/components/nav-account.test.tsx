import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("./use-session-chrome", () => ({ useSessionChrome: () => ({ signedIn: false }) }));

import { NavAccount, NavPrimaryCtaTablet } from "./nav-account";

function renderHeaderCorner() {
  return render(
    <>
      <NavPrimaryCtaTablet />
      <NavAccount />
    </>,
  );
}

describe("the header's navy See plans button", () => {
  beforeEach(() => {
    route.pathname = "/";
  });

  it("should_show_see_plans_on_the_homepage", () => {
    renderHeaderCorner();
    const ctas = screen.getAllByRole("link", { name: "See plans" });
    expect(ctas).toHaveLength(2);
    for (const cta of ctas) expect(cta).toHaveAttribute("href", "/subscribe");
  });

  it.each(["/for-consumers", "/guides", "/guides/overdraft-fees"])("should_hide_see_plans_on_%s", (pathname) => {
    route.pathname = pathname;
    renderHeaderCorner();
    expect(screen.queryByRole("link", { name: "See plans" })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("should_keep_see_plans_on_the_bank_facing_pro_guides", () => {
    route.pathname = "/guides/pro/fee-benchmarking";
    renderHeaderCorner();
    expect(screen.getAllByRole("link", { name: "See plans" })).toHaveLength(2);
  });
});
