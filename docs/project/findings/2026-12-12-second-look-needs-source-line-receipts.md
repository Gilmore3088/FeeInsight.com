# A passing quote check did not make Knox's second look complete

**What happened:** Source-only review of DB2's second-read code under Knox tracker #1092 found
that a valid `add` reply ended the second look even when priced lines remained unread. The old
6,000-character excerpt could end partway through a line. A broad quote covered every price
inside it, even if the read contained only one of them. Deming rebuilt the purported second look
from the final kept quotes and today's picker; it did not have the actual request.

**Root cause:** The process treated a successful submitted list as evidence of completeness.
It recorded the number of lines shown, without retaining the source lines or per-line decisions.
A later change to the kept list could therefore change the reconstructed evidence of what the
reader had seen.

**Change:** The normal reader delegates to a bounded source-line queue after its first valid
submission. The replayable entry point accepts only the stored source and its saved read. It
retains successful candidates, validates line decisions and fee references, records source-bound
shown batches, and leaves unresolved or oversized lines pending. Deming distinguishes those
observed contexts from historical reconstructions. Model failures remain visible while partial
valid candidates survive.

**Evidence:** `db2/src/knox/completeness.test.ts` reproduces the broad-quote second-price miss,
duplicate-baseline suppression, failed later calls, budget exhaustion and changing final quotes.
These are deterministic mock regressions. Independent source-only replay and scoring are separate
work; no model accuracy or complete dataset improvement is claimed by these tests.

**DB2 model lesson:** Knox's `source-line-completeness` instruction in
`db2/src/knox/role-lessons.ts`: verify completeness line by line and leave uncertainty unresolved.
The model-facing completion step sends that instruction; deterministic source selection does not
claim to understand it.

**Guard:** `db2/src/knox/completeness.test.ts`, `db2/src/atlas/atlas.test.ts`, and the DB2 CI test,
casebook and size checks. A reader change still needs the measured improvement or confirmed
casebook repair required by `db2/PLAN.md` before merge.
