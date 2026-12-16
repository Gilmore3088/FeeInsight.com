# 2026-12-16: an open bank counted as closed, so the Sunday email asked for a decision already made

**What happened:** James's Sunday email of Dec 13 listed "Decide on 16 live fees at 1 closed
institution (#1200)", and the Data room's "Live fees at closed institutions" pile said they "stay
live until James picks a takedown or a catalog filter". The one institution was Stock Yards Bank &
Trust (Louisville, KY; 16 live fees on production, Dec 16). The FDIC's BankFind lists it as open
and FDIC-insured (cert 258, 87 locations, data as of 12/11/2026). No closed institution had live
fees.

**Cause:** two rules for "closed". Hamilton's takedown (#1230, decided Oct 13 as #1200 option (a))
selects `status = 'inactive' OR closed_date IS NOT NULL` and leaves 'dormant' alone on purpose: it
marks a bank whose website stopped answering (Stock Yards' syb.com refused our fetches), not a
closed one. The Data room count, which the Sunday email reads, used `status <> 'active'`, so it
counted dormant banks too. Its way-out text was also never updated after the Oct 13 decision.

**Fix:** the count uses the takedown's own predicate (`closedInstitutionSql`), the pile names the
takedown as its way out, and the Sunday line asks whether to run the takedown, since the decision
itself was made. A takedown of Stock Yards' fees would have removed an open bank's verified fees.
No data changes.

**Still true:** the takedown runs only in Hamilton's publish step, part of the old pipeline that is
paused until DB2 takes over. A bank that closes meanwhile keeps its live fees on its institution
page until that step runs; public medians and counts already leave it out (`activeInstitutionFilter`,
#2144). The Sunday line is what flags it.

**Lesson:** a count that reports a pile must select with the same predicate as the step that
clears it, or the report and the remedy disagree about what is in the pile.

**Guard:** `src/lib/admin-data-room.test.ts` (the closed count's SQL contains `closedInstitutionSql("inst")`)
