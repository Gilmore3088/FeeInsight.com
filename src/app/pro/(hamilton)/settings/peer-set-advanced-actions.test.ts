import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  savedPeers: {
    getSavedPeerSets: vi.fn(),
    savePeerSet: vi.fn(),
    deletePeerSet: vi.fn(),
    updatePeerSet: vi.fn(),
    setDefaultPeerSet: vi.fn(),
    getPeerSetWorkspace: vi.fn(),
    getPeerInstitutionNames: vi.fn(),
  },
  getPeerGroupCounts: vi.fn(),
  resolvePeerInstitutionIds: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/data-store/connection", () => ({ sql: vi.fn(), withTransaction: vi.fn() }));
vi.mock("@/lib/email/workspace-invite", () => ({ sendWorkspaceInviteEmail: vi.fn() }));
vi.mock("@/lib/hamilton/institution-context", () => ({ getHamiltonInstitutionContext: vi.fn() }));
vi.mock("@/lib/hamilton/workspace-context", () => ({ setHamiltonWorkspaceContext: vi.fn() }));
vi.mock("@/lib/hamilton/adopt-institution", () => ({ adoptInstitution: vi.fn() }));
vi.mock("@/lib/hamilton/institution-membership", () => ({
  getActiveInstitutionMembership: vi.fn(),
  createInstitutionWorkspaceInvitation: vi.fn(),
  grantInstitutionWorkspaceMembership: vi.fn(),
  revokeInstitutionWorkspaceInvitation: vi.fn(),
  revokeInstitutionWorkspaceMembership: vi.fn(),
}));
vi.mock("@/lib/data-store/saved-peers", () => mocks.savedPeers);
vi.mock("@/lib/data-store/fee-index", () => ({ getPeerGroupCounts: mocks.getPeerGroupCounts }));
vi.mock("@/lib/data-store/peer-sets", () => ({ resolvePeerInstitutionIds: mocks.resolvePeerInstitutionIds }));

import { createPeerSet, editPeerSet } from "./actions";

const pro = { id: 7, role: "premium", subscription_status: "active" };
const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
};
const saved = (call = 0) => mocks.savedPeers.savePeerSet.mock.calls[call];

describe("peer groups on the wider dimensions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getCurrentUser.mockResolvedValue(pro);
    mocks.savedPeers.getSavedPeerSets.mockResolvedValue([]);
    mocks.savedPeers.getPeerSetWorkspace.mockResolvedValue(null);
    mocks.savedPeers.savePeerSet.mockResolvedValue(3);
    mocks.savedPeers.getPeerInstitutionNames.mockResolvedValue(new Map());
    mocks.getPeerGroupCounts.mockResolvedValue([{ institutions: 2, publishing: 2 }]);
    mocks.resolvePeerInstitutionIds.mockResolvedValue([5, 21]);
  });

  it("saves the asset range in dollars, regulators and holding company, and names an unnamed group", async () => {
    const result = await createPeerSet(form([
      ["name", ""],
      ["charter_type", "bank"],
      ["states", "FL"],
      ["asset_min_m", "500"],
      ["asset_max_m", "2,000"],
      ["regulators", "occ"],
      ["regulators", "fdic"],
      ["holding_company_rssd", "1234"],
    ]));
    expect(result.success).toBe(true);
    const [name, filters] = saved();
    expect(filters).toEqual({
      charter_type: "bank", asset_tiers: [], fed_districts: [], states: ["FL"],
      advanced: { asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ", "fdic"], holding_company_rssd: "1234" },
    });
    // The holding company part would pass 100 characters, so the name keeps the parts that fit whole.
    expect(name).toBe("Florida · Banks · Total assets $500M to $2B · Regulator: OCC, FDIC");
    // The membership check reads the same definition charts resolve.
    expect(mocks.resolvePeerInstitutionIds).toHaveBeenCalledWith({
      charter_type: "bank", states: ["FL"],
      asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ", "fdic"], holding_company_rssd: "1234",
    }, null);
  });

  it("keeps a typed name and saves a credit union charter", async () => {
    await createPeerSet(form([["name", "Federal CUs"], ["charter_type", "credit_union"], ["cu_charter", "federal"]]));
    expect(saved()[0]).toBe("Federal CUs");
    expect(saved()[1].advanced).toEqual({ cu_charter: "federal" });
  });

  it("keeps a basic group exactly as before, with no lookup", async () => {
    await createPeerSet(form([["name", "Southeast"], ["states", "GA"], ["asset_min_m", ""], ["cu_charter", ""]]));
    expect(saved()).toEqual(["Southeast", { charter_type: undefined, asset_tiers: [], fed_districts: [], states: ["GA"] }, "7", null]);
    expect(mocks.resolvePeerInstitutionIds).not.toHaveBeenCalled();
  });

  it("refuses a group no institution meets", async () => {
    mocks.resolvePeerInstitutionIds.mockResolvedValue([]);
    const result = await createPeerSet(form([["name", "X"], ["asset_min_m", "999999999"]]));
    expect(result).toMatchObject({ success: false, error: "No institution meets every filter in this group. Widen the asset range or clear a filter." });
    expect(mocks.savedPeers.savePeerSet).not.toHaveBeenCalled();
  });

  it("refuses to save when the membership check fails, rather than guessing", async () => {
    mocks.resolvePeerInstitutionIds.mockRejectedValue(new Error("db down"));
    const result = await createPeerSet(form([["name", "X"], ["regulators", "occ"]]));
    expect(result).toMatchObject({ success: false, error: "Could not check this peer group right now. Try saving again." });
    expect(mocks.savedPeers.savePeerSet).not.toHaveBeenCalled();
  });

  it("refuses invalid wider filters before saving", async () => {
    const result = await createPeerSet(form([["name", "X"], ["charter_type", "bank"], ["cu_charter", "state"]]));
    expect(result.success).toBe(false);
    expect(result.error).toContain("applies only to credit unions");
    expect(mocks.savedPeers.savePeerSet).not.toHaveBeenCalled();
  });

  it("does not keep wider dimensions with hand-picked institutions", async () => {
    await createPeerSet(form([["name", "Rivals"], ["mode", "institutions"], ["institution_ids", "5"], ["regulators", "occ"]]));
    expect(saved()[1]).toEqual({ institution_ids: [5] });
  });

  it("counts a saved group through the membership charts use", async () => {
    const group = {
      id: 3, name: "Big OCC banks", institution_ids: null, states: null, tiers: null, districts: null, charter_type: "bank",
      institution_id: null, is_default: false, created_by: "7", created_at: "", advanced: { regulators: ["occ"] },
    };
    mocks.savedPeers.getSavedPeerSets.mockResolvedValueOnce([]).mockResolvedValueOnce([group]);
    const result = await createPeerSet(form([["name", "Big OCC banks"], ["charter_type", "bank"], ["regulators", "occ"]]));
    expect(mocks.getPeerGroupCounts).toHaveBeenCalledWith([{ institutionIds: [5, 21] }], null);
    expect(result).toMatchObject({ success: true, count: { institutions: 2, publishing: 2 } });
  });

  it("edits a group's wider dimensions", async () => {
    mocks.savedPeers.updatePeerSet.mockResolvedValue(true);
    await editPeerSet(4, form([["name", "Big"], ["asset_min_m", "10000"]]));
    expect(mocks.savedPeers.updatePeerSet).toHaveBeenCalledWith(
      4, "Big", { charter_type: undefined, asset_tiers: [], fed_districts: [], states: [], advanced: { asset_min: 10_000_000_000 } }, "7",
    );
  });
});
