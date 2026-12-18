# 2026-12-18: the institution page's peer sets read the database in about eight rounds, twice over

**What happened:** on Dec 17 between 07:50 and 10:00 UTC, about 40 different institution pages were
built within seconds of each other, and production logged 122 peer-set reads that missed the page's
15 s read deadline, second only to the branch footprint (157). The slow-render logs named the peer
sets among the slowest reads. The pages still rendered, without the peer
choices.

**Cause:** the peer choices were resolved one step at a time. For the metro choices the page read
the subject, then the latest Summary of Deposits year, then the home metro (one query for a bank, a
second for a credit union), then the year again, the metro's name and its members, and only then the
peers: about eight trips to the database in turn. The "metro" and "banks in the metro" choices each
did all of the metro steps on their own, so a page made them twice. Each trip is quick alone, but a
server holds five database connections, and when a burst of page builds starts about fifteen reads
each, every trip waits its turn for a connection. Eight waits in a row is what ran past the deadline.

**Fix:** the latest year is a subquery inside each metro read, `(SELECT MAX(year) FROM
institution_branch_deposits)`, which the `(year)` index answers at once, not a read of its own. The
home metro is one query for banks and credit unions alike, and a metro's name and members are one
query. The page starts the home-metro read beside the subject read, and the two metro choices share
one home metro and one member list (`peerLookups`). The peer explorer's metro reads get the same
single queries. A metro set now takes about four rounds, and the second metro choice adds none.

**Still true:** five connections per server is still the limit a burst queues on; this and the
branch footprint fix (#3122) only make each page hold them for fewer turns. Raising the pool size,
slowing crawlers that request many pages at once, or capping concurrent builds are production
changes for James to decide.

**Lesson:** a page section that resolves a chain of lookups runs them as one query or side by side,
and two sections that need the same lookup share one promise, because under load every extra round
is another wait for a connection.

**Guard:** `src/lib/data-store/peer-markets.db.test.ts` (each metro read is one query and chooses what
the step-by-step reads chose), `src/lib/data-store/public-peer-sets.test.ts` (the two metro choices
make one home-metro lookup and one member-list read)
