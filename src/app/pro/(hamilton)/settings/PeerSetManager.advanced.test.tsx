// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ create: vi.fn(), edit: vi.fn(), remove: vi.fn(), defaults: vi.fn() }));
vi.mock("./actions", () => ({ createPeerSet: actions.create, editPeerSet: actions.edit, removePeerSet: actions.remove, setPeerSetForAllCharts: actions.defaults }));
vi.mock("@/components/hamilton/InstitutionPicker", () => ({ InstitutionPicker: () => null }));
import { PeerSetManager } from "./PeerSetManager";

beforeEach(() => { vi.resetAllMocks(); actions.create.mockResolvedValue({ success: true, id: 8 }); actions.edit.mockResolvedValue({ success: true, id: 4 }); });
afterEach(cleanup);

const savedGroup = {
  id: 4, name: "Big OCC banks", tiers: null, districts: null, charter_type: "bank",
  created_by: "7", created_at: "2026-11-01", institution_ids: null, states: null,
  institution_id: null, is_default: false,
  advanced: { asset_min: 10_000_000_000, regulators: ["occ" as const], holding_company_rssd: "1234", holding_company_name: "Capital City Bank Group" },
};

describe("the wider peer-group filters", () => {
  it("sends the asset range, regulators, CU charter and holding company, and names the group from them", async () => {
    render(<PeerSetManager initialPeerSets={[]} currentUserId="7" minPeers={5} holdingCompany={{ rssd: "1234", name: "Capital City Bank Group" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a peer group" }));
    expect(screen.getByText(/More filters: total assets/).closest("details")?.open).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Lowest total assets, in $ millions" }), { target: { value: "500" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Highest total assets, in $ millions" }), { target: { value: "2,000" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "FDIC" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Only institutions in the same holding company: Capital City Bank Group" }));
    fireEvent.click(screen.getByRole("button", { name: "Save peer group" }));
    await waitFor(() => expect(actions.create).toHaveBeenCalledTimes(1));
    const submitted = actions.create.mock.calls[0][0] as FormData;
    expect(submitted.get("asset_min_m")).toBe("500");
    expect(submitted.get("asset_max_m")).toBe("2,000");
    expect(submitted.getAll("regulators")).toEqual(["fdic"]);
    expect(submitted.get("cu_charter")).toBe("");
    expect(submitted.get("holding_company_rssd")).toBe("1234");
    // Over 100 characters with the holding company, so the name keeps the parts that fit whole.
    expect(submitted.get("name")).toBe("Institutions · Total assets $500M to $2B · Regulator: FDIC");
  });

  it("names a group by the research institution's holding company", async () => {
    render(<PeerSetManager initialPeerSets={[]} currentUserId="7" minPeers={5} holdingCompany={{ rssd: "1234", name: "Capital City Bank Group" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a peer group" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Only institutions in the same holding company: Capital City Bank Group" }));
    fireEvent.click(screen.getByRole("button", { name: "Save peer group" }));
    await waitFor(() => expect(actions.create).toHaveBeenCalledTimes(1));
    expect((actions.create.mock.calls[0][0] as FormData).get("name")).toBe("Institutions · Same holding company: Capital City Bank Group");
  });

  it("offers no holding company box when the research institution has none on record", () => {
    render(<PeerSetManager initialPeerSets={[]} currentUserId="7" minPeers={5} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a peer group" }));
    expect(screen.queryByRole("checkbox", { name: /same holding company/ })).toBeNull();
  });

  it("summarises a saved group's wider filters and keeps them when edited", async () => {
    render(<PeerSetManager initialPeerSets={[savedGroup]} currentUserId="7" minPeers={5} />);
    expect(screen.getByText("Total assets at least $10B")).toBeTruthy();
    expect(screen.getByText("Regulator: OCC")).toBeTruthy();
    expect(screen.getByText("Same holding company: Capital City Bank Group")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByText(/More filters: total assets/).closest("details")?.open).toBe(true);
    expect((screen.getByRole("textbox", { name: "Lowest total assets, in $ millions" }) as HTMLInputElement).value).toBe("10000");
    expect((screen.getByRole("checkbox", { name: "OCC" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /same holding company: Capital City Bank Group/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.edit).toHaveBeenCalledTimes(1));
    const submitted = actions.edit.mock.calls[0][1] as FormData;
    expect(submitted.get("holding_company_rssd")).toBe("1234");
    expect(submitted.getAll("regulators")).toEqual(["occ"]);
  });
});
