import { getPeerGroupCounts, type PeerGroupCount } from "@/lib/data-store/fee-index";
import type { SavedPeerSet } from "@/lib/data-store/saved-peers";
import { savedPeerSetFilters, type HamiltonPeerFilters } from "./peer-index";

const NO_MEMBERS: PeerGroupCount = { institutions: 0, publishing: 0 };

/**
 * Real counts of the institutions each saved group holds, from the same membership charts
 * read (savedPeerSetFilters). A group no institution meets counts zero; a group whose lookup
 * failed has no count (undefined), so Settings says the count is not available rather than
 * showing a wrong one.
 */
export async function countSavedPeerSets(
  sets: SavedPeerSet[],
  subjectId: number | null,
): Promise<(PeerGroupCount | undefined)[]> {
  const resolved = await Promise.all(
    sets.map((set) => savedPeerSetFilters(set).catch((): HamiltonPeerFilters | null | undefined => undefined)),
  );
  const countable = resolved.flatMap((filters, i) => (filters ? [{ i, filters }] : []));
  const rows = countable.length
    ? await getPeerGroupCounts(countable.map((entry) => entry.filters), subjectId).catch((): PeerGroupCount[] => [])
    : [];
  const byIndex = new Map(countable.map((entry, at) => [entry.i, rows[at]]));
  return resolved.map((filters, i) => (filters === null ? NO_MEMBERS : byIndex.get(i)));
}
