import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { HamiltonClose } from "./hamilton-close";

describe("HamiltonClose", () => {
  it("names the competitor count and asks for access", () => {
    render(<HamiltonClose competitors={14} />);
    expect(screen.getByRole("heading", { name: "Track this market in Hamilton" })).toBeInTheDocument();
    expect(screen.getByText(/these 14 competitors/)).toBeInTheDocument();
    // Monitoring is claimed only as far as it ships (site v3 brief 03, Pillar 3).
    expect(screen.getByText(/once its schedule is re-read/)).toBeInTheDocument();
    expect(screen.queryByText(/as it is published/)).toBeNull();
    expect(screen.getByRole("link", { name: "Request access" })).toHaveAttribute("href", "/for-institutions#demo");
    expect(document.body.textContent).not.toMatch(/plan|price|\$/i);
  });

  it("asks for access with or without the report's own bank (no plans: James, 2026-11-30)", () => {
    render(<HamiltonClose competitors={14} institutionId={2945} />);
    expect(screen.getByRole("link", { name: "Request access" })).toHaveAttribute("href", "/for-institutions#demo");
  });
});
