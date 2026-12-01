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

describe("the header's navy Request access button", () => {
  beforeEach(() => {
    route.pathname = "/";
  });

  it("should_show_request_access_on_the_homepage", () => {
    renderHeaderCorner();
    const ctas = screen.getAllByRole("link", { name: "Request access" });
    expect(ctas).toHaveLength(2);
    for (const cta of ctas) expect(cta).toHaveAttribute("href", "/for-institutions#demo");
  });

  it.each(["/for-consumers", "/guides", "/guides/overdraft-fees"])("should_hide_see_plans_on_%s", (pathname) => {
    route.pathname = pathname;
    renderHeaderCorner();
    expect(screen.queryByRole("link", { name: "Request access" })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("should_keep_request_access_on_the_bank_facing_pro_guides", () => {
    route.pathname = "/guides/pro/fee-benchmarking";
    renderHeaderCorner();
    expect(screen.getAllByRole("link", { name: "Request access" })).toHaveLength(2);
  });
});
