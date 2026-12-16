# 2026-12-16: the branch footprint was the institution page's one uncached public record, and the slowest read

**What happened:** the per-read timing from PR #3112 went live on Dec 16 04:16 UTC. The deploy emptied
the page cache, and about 980 institution pages were rebuilt in the next 25 minutes (about 10 in five
minutes before it). 38 renders took over 8 s and logged their slowest reads. The branch footprint was
the slowest read in 34 of them, at 6 to 15 s; the peer sets came next, at 5 to 10 s. Four renders
missed the 15 s budget and lost one to four sections; the branch footprint was among them in all four.

**Cause:** `getBranchFootprint` (registry-profile.ts) was read directly by the page, unlike its
neighbours (call-report lines, financial history), which go through `cachedPublicRead`. It runs about
a dozen queries in up to twelve rounds: offices by year, then states and top metros, then office
points, then the metro deposit shares (three queries in turn) and, only after those, the zoomed map
(other offices in view, the local market's members in four queries in turn, then its county name). Each round waits for a free
connection in the server's pool, so under a burst of renders it waited at every step. FDIC publishes
these figures once a year, so none of it needed reading per render.

**Fix:** the page reads `getBranchFootprintCached` (`institution-branch-footprint-v1`, the shared
public read cache with its one-day ceiling and takedown tag), and the metro shares and the zoomed map,
which need nothing from each other, are read together (up to nine rounds on a cache miss).

**Still open:** the peer sets read (5 to 10 s in the same renders) is already cached; why its entries
were slow after the deploy is not yet known.

**Lesson:** every public-record read on a cached public page goes through `cachedPublicRead`; a direct
read runs its whole query chain on every render, and under a burst it is the read that misses the
budget.

**Guard:** `src/app/(public)/institution/[id]/page-deadline.test.tsx` (the page's registry mock no longer provides `getBranchFootprint`, so a direct read fails the test; the branch footprint comes from `getBranchFootprintCached`)
