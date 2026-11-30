import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPeerIndex: vi.fn(),
  getPeerIndexes: vi.fn(),
  getNationalIndexCached: vi.fn(),
  getInstitutionOwnFees: vi.fn(),
  resolvePeerInstitutionIds: vi.fn(),
  savedPeers: { getSavedPeerSetById: vi.fn(), getDefaultPeerSets: vi.fn() },
}));

const stamp = { id: "live", mode: "live" };
vi.mock("@/lib/data-store/fee-index", () => ({
  getInstitutionOwnFees: (id: number) => mocks.getInstitutionOwnFees(id),
  getPeerIndexStamped: async (filters: unknown) => ({ entries: await mocks.getPeerIndex(filters), stamp }),
  getPeerIndexesStamped: async (sets: unknown[]) =>
    ((await mocks.getPeerIndexes(sets)) as unknown[]).map((entries) => ({ entries, stamp })),
  getNationalIndexStamped: async () => ({ entries: [], stamp }),
  getNationalIndexCachedStamped: async () => ({ entries: await mocks.getNationalIndexCached(), stamp }),
}));
vi.mock("@/lib/data-store/saved-peers", () => mocks.savedPeers);
vi.mock("@/lib/data-store/peer-sets", () => ({ resolvePeerInstitutionIds: mocks.resolvePeerInstitutionIds }));

import { getActivePeerSet, resolveHamiltonPeerIndex, savedPeerSetFilters } from "./peer-index";

const usable = ["overdraft", "c2", "c3"].map((c) => ({ fee_category: c, median_amount: 30, institution_count: 12 }));

const group = (over: Record<string, unknown> = {}) => ({
  id: 9, name: "OCC banks $500M to $2B", tiers: null, districts: null, charter_type: "bank", states: ["GA"],
  institution_ids: null, institution_id: 2945, is_default: true, created_by: "7", created_at: "",
  advanced: { asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ" as const] },
  ...over,
});

describe("saved groups on the wider dimensions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getInstitutionOwnFees.mockResolvedValue(new Map());
    mocks.getNationalIndexCached.mockResolvedValue([]);
    mocks.getPeerIndexes.mockImplementation(async (sets: unknown[]) => sets.map(() => usable));
  });

  it("resolve into exactly the institutions that meet every dimension", async () => {
    mocks.resolvePeerInstitutionIds.mockResolvedValue([5, 21]);
    await expect(savedPeerSetFilters(group())).resolves.toEqual({ institutionIds: [5, 21] });
    expect(mocks.resolvePeerInstitutionIds).toHaveBeenCalledWith({
      charter_type: "bank", states: ["GA"], asset_min: 500_000_000, asset_max: 2_000_000_000, regulators: ["occ"],
    }, null);
  });

  it("leave a basic group to its filters, with no lookup", async () => {
    await expect(savedPeerSetFilters(group({ advanced: null }))).resolves.toEqual({ charter_type: "bank", states: ["GA"] });
    expect(mocks.resolvePeerInstitutionIds).not.toHaveBeenCalled();
  });

  it("are empty, never the basic filters, when no institution meets them", async () => {
    mocks.resolvePeerInstitutionIds.mockResolvedValue([]);
    await expect(savedPeerSetFilters(group())).resolves.toBeNull();
  });

  it("charts read the default group's resolved members", async () => {
    mocks.savedPeers.getDefaultPeerSets.mockResolvedValue([group()]);
    mocks.resolvePeerInstitutionIds.mockResolvedValue([5, 21]);
    const active = await getActivePeerSet({ userId: "7", institutionId: 2945 });
    expect(active).toMatchObject({ id: 9, label: "OCC banks $500M to $2B", filters: { institutionIds: [5, 21] } });
  });

  it("an empty default group widens, as main's rule does for a thin one, and says why", async () => {
    mocks.savedPeers.getDefaultPeerSets.mockResolvedValue([group()]);
    mocks.resolvePeerInstitutionIds.mockResolvedValue([]);
    const result = await resolveHamiltonPeerIndex({
      userId: "7",
      institutionId: 2945,
      selectedInstitution: { id: 2945, institution_name: "Example Bank", state_code: "GA", charter_type: "bank", asset_size_tier: "community_mid", fed_district: 6 },
    });
    expect(result.source).toBe("selected-institution-default");
    expect(result.fallbackReason).toBe(
      'No institution meets every filter in your peer group "OCC banks $500M to $2B" right now, so Hamilton widened to the next group.',
    );
    expect(mocks.getPeerIndex).not.toHaveBeenCalled();
  });

  it("a usable default group is used as saved", async () => {
    mocks.savedPeers.getDefaultPeerSets.mockResolvedValue([group()]);
    mocks.resolvePeerInstitutionIds.mockResolvedValue([5, 21]);
    mocks.getPeerIndex.mockResolvedValue(usable);
    const result = await resolveHamiltonPeerIndex({ userId: "7", institutionId: 2945 });
    expect(mocks.getPeerIndex).toHaveBeenCalledWith({ institutionIds: [5, 21] });
    expect(result).toMatchObject({ source: "saved-peer-set", peerSetId: "9", label: "OCC banks $500M to $2B" });
  });

  it("a chosen group whose lookup fails falls back with its reason, never to the basic filters", async () => {
    mocks.savedPeers.getSavedPeerSetById.mockResolvedValue(group());
    mocks.resolvePeerInstitutionIds.mockRejectedValue(new Error("db down"));
    const result = await resolveHamiltonPeerIndex({ userId: "7", peerSetId: "9" });
    expect(mocks.getPeerIndex).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      source: "national",
      fallbackReason: 'Hamilton could not read who is in saved peer set "OCC banks $500M to $2B", so it used the verified national index.',
    });
  });

  it("a chosen group no institution meets is too sparse, as a thin one is", async () => {
    mocks.savedPeers.getSavedPeerSetById.mockResolvedValue(group());
    mocks.resolvePeerInstitutionIds.mockResolvedValue([]);
    const result = await resolveHamiltonPeerIndex({ userId: "7", peerSetId: "9" });
    expect(result).toMatchObject({ source: "national", fallbackReason: 'Saved peer set "OCC banks $500M to $2B" is too sparse for this analysis.' });
  });
});
