# 2026-12-16: the branch section's market reads compared integer keys as text and skipped their indexes

**What happened:** after #3113 cached the branch footprint, it was still the slowest read on most
slow institution renders: 8 to 11.5 s in the slow-render log lines of Dec 16, 05:34 to 05:45 UTC,
and 52 renders in the last day dropped the section after it missed the page's 15 s budget
(Vercel runtime errors, "branch footprint read missed its 15000 ms deadline"). The cache only helps
from an institution's second render, so a burst of first renders (a crawler, or the cache emptied
by a deploy) waits on the database every time.

**Cause:** the footprint runs about ten queries one after another (the office counts, then the
office points, then the local map's other offices, then the local market: the institution, its
city spellings, its market counties, the headquarters places, the market members, the county
names). Four of them compared an indexed column through a cast, which no index can serve:
`b.cert::text = $1` (index on `(cert, year)`), `b.county_fips::text = ANY($1)` twice (index on
`(county_fips, year)`, added by `20270108000000` for exactly these market reads) and
`LPAD(geo_code, 5, '0') = ANY($1)` (index on `(source, geo_type, geo_code, …)`). Each read every
branch of the year (about 80,000 rows) or every county row of a source instead of a handful. On a
copy with 2.1 million branch rows the cert read took 85 ms against 0.5 ms with the index, the
county read 23 ms against 0.3 ms, the county names 4.8 ms against 0.1 ms; on a busy database every
row read waits behind the other renders.

**Fix:** the keys are compared as the integers the rows store (`sod-keys.ts`: only values the text
comparison could have matched are kept), and county names are found by every stored spelling of the
five-digit code. The footprint's first four reads go together in one round (each finds the latest
year itself; the office points are read only when the zoomed map will be drawn), and the market read
starts beside the map's own read. On that copy, the footprint and market members of 44 institutions,
read one after another, took 10.8 s before and 3.7 s after, with identical results.

**Still open:** the zoomed map's other-offices read (`otherOfficesIn`) still reads every branch of
the year for its box, because no index covers latitude and longitude; an index on
`institution_branch_deposits (year, latitude)` and one on `credit_union_branches (latitude)` would
serve it, and they wait for James because they change the live database. `merger-screen.ts` pads
`county_fips` in the same way for an admin screen.

**Lesson:** an indexed column is compared as its own type; a cast or a function on the column
side turns an indexed lookup into a scan, and the index added for that read never gets used.

**Guard:** `src/lib/data-store/sod-keys.test.ts` ("never compares cert or county_fips as text in a WHERE clause")
