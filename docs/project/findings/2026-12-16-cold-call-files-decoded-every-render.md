# 2026-12-16: every institution page downloaded and unzipped two whole call-report quarters

**What happened:** after PRs #3112 and #3113 the institution page still used about 1.5 s of processor
time per render at the median (Vercel's active CPU for `/institution/[id]`, Dec 16 03:00 to 05:45 UTC),
about three quarters of the site's function CPU over the day. A local render with 9,000 sample
institutions spent most of its time waiting, not computing, so the cost had to be in something the
local copy lacked. Vercel's outgoing-request metrics showed it: about 3,000 downloads an hour from the
document vault's R2 bucket, all of them the two archived FFIEC call-report quarters
(`public-data-cold/institution_call_report_items/ffiec/2023-03-31…` and `…/2023-06-30…`), about
1 MB each, about 2.9 GB an hour.

**Cause:** `getInstitutionCallItemHistory` (institution-quarterly.ts) reads one bank's five overview
lines. Since those two quarters were pruned to cold files (#1870), it also calls `readColdCallRows`,
which downloaded each file, checked its SHA-256, unzipped it whole and scanned every line, on every
call. The page reads it through `cachedPublicRead`, but that only helps on a cache hit: each
institution's first render of the day misses, and a credit union's answer is empty, which is never
cached, so every credit union render paid it again. Unzipping and scanning a 1 MB file takes about
200 ms of processor time (measured on a sample file of the same size), about 0.4 s a render for the
two.

**Fix:** a cold file never changes under its checksum, so `readColdCallRows` now downloads, checks and
decodes each file once per server, keeps the rows for the asked line items grouped by institution
(at most 16 files and line-item sets), and answers later calls from them. Concurrent calls share one
download; a failed download or check is not kept, so the next call tries again. Each caller gets its
own copy of the rows. Results are the same rows in the same order as before. A file checked once on a server
is trusted there until the server restarts (its checksum pins its bytes); a server that has not
checked it yet still refuses a damaged or missing file.

**Still open:** the decode accounts for about 0.4 s of the 1.5 s; the rest is not yet located.
Vercel's figure for one invocation may also count other renders running on the same instance.

**Lesson:** a read from an archive file that never changes is decoded once per server, not once per
call; a per-call download hides behind a page cache until the cache misses, and an empty answer
misses every time.

**Guard:** `src/lib/data-catalog/cold-reads.test.ts` ("downloads and decodes a file once per server, and tries a failed download again")
