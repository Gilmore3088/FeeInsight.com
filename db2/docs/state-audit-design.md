# One-state audit: design

Status: draft for James, 2026-12-07. Nothing here is built yet.

## Why
James will not put Fee Insight in front of a banker until he trusts the fee data (2026-12-07).
Until then the site, traffic and Hamilton cannot earn revenue: in the 30 days to Dec 7 no bank or
credit union buyer asked for a report. The plan agreed in conversation the same day: narrow to one
market, make it completely true, sell there (the Competitive Fee Position Report, then Hamilton),
and repeat state by state.

This document says how DB2 makes one state completely true, how we prove it, how we write down
what we find, and how the same method runs again on the next state.

## First state: Oregon (James, 2026-12-07)
Texas was picked first, then dropped the same day for its size: 456 banks and 472 credit unions
with a branch there, so one full run would cost far more than the spend left under the cap.
Oregon has 33 banks with an Oregon branch (FDIC BankFind branch data, read 2026-12-07) and 60
credit unions with an Oregon branch (NCUA call report branch file, June 2026), 93 in all; the frozen list in step 0 is the count of record. No institution is
left out (James, 2026-12-07): Frost Bank and Space Coast Credit Union, once excluded, are audited
like any other wherever they have a branch.

## James's bar for "trustworthy" (his words, 2026-12-07)
1. Every fee matches the bank's own schedule.
2. The national and regional data is accurate.
3. The peer set and benchmarking data are accurate.

A state audit proves 1 and the regional half of 2 for that state, and prepares 3. National
accuracy is proved by the sealed random key (`docs/answer-key.md`), not by state audits.

## Goals
- **G1 Every fee checked.** Every fee DB2 would publish for every institution in the state's
  universe is checked against that institution's own current fee schedule, and has a verdict.
- **G2 Every printed fee accounted for.** Every fee line the state's schedules print is either
  published or has a recorded reason it is not, traced to the step that lost it.
- **G3 Findings written down.** A findings report in a fixed format (below). Every confirmed DB2
  mistake becomes a Deming casebook case; every key mistake is corrected in the key with a record.
- **G4 Regional figures shown accurate.** For each fee family with enough institutions, the
  state's median from published fees is compared with the median from the key.
- **G5 Repeatable.** Running the audit on the next state is the same commands with a different
  state code; time, model spend and James's hours per state are measured.
- **G6 Peer set (second phase).** Each institution's peer set is built by a stated rule and the
  benchmark math is proven by tests. Depends on Hoovie and the read layer (below).

## Non-goals
- Proving national accuracy (the sealed key does that).
- Switching the site to DB2 (cutover stays James's call).
- Fixing DB1.
- Contacting bankers (outreach stays parked until James says otherwise).

## Anti-goals: what would make this a failure even if every number looked good
- **Grading on the test we tuned on.** The state key will be used to find and fix mistakes, so
  after fixes its score is a practice score. The honest number is the first run on a state
  nobody has tuned on (see "How it scales").
- **Fixing the output instead of the agent.** No fee is corrected by hand. A wrong fee is fixed by
  changing the agent that made it, re-running, and checking; until then it is held, never edited.
- **Quietly shrinking the universe.** An institution that blocks automated visitors, or has no
  schedule we can find, stays on the list as "not covered" with its reason. Coverage is reported
  against the whole universe.
- **A key built from DB2's own output.** Key builders never see DB2's fees, as for the rebuilt
  practice key.
- **Spending past the cap without James's yes** (`docs/model-wrapper.md`).

## Constraints (from `db2/CLAUDE.md`)
- No DB1 code. DB1 data only through a read-only copy.
- Size: each agent under 1,500 non-test lines, DB2 under 10,000. New code here is small.
- The quote check, publish rule and score stay plain code. Deming owns the score.
- Sites that refuse automated visitors are not fetched; a person may supply their PDFs by hand.
- No on/off switches or dry-run modes.
- Every model call through the one capped wrapper.

## Approaches considered
- **A. Full state key (picked for the first state).** Build an independent key for every
  institution in the state, run DB2 on all of them, and compare line by line. The only approach
  that meets "every fee matches" and measures what DB2 misses. Costs the most: key building for
  every institution, and James's spot-check time.
- **B. Check each DB2 fee against its own quote only.** Cheap, but it gives precision only, and
  the quote check proves a quote exists in the text, not that it is the right fee, product or
  price for that line. Used inside A as the first pass, not on its own.
- **C. Random sample of the state.** Draw about 30 institutions, key only those, report rates with
  95% ranges. Cheapest, but it cannot say every fee is right. Used for later states once DB2 has
  proven itself (graduation rule below).

## An end-to-end audit: every step and its output (James, 2026-12-07)
The audit checks each step of the pipeline on its own output, then the final production data, not
only the fees at the end. Each check compares a step's output with something that step did not
make. The step audit (`src/deming-audit`) already places every lost key line at the first step that
lost it; the checks below add what it cannot see: documents never found and text never extracted.

| Step | Its output | Checked against | Measures |
|---|---|---|---|
| Universe (Hoovie, first piece) | the state list | FDIC and NCUA lists, each home page opened | every institution present; home page right |
| Find (Magellan) | each institution's fee documents | an independent search of the institution's own site by the key builder, who never sees Magellan's list | current schedule found; fee documents missed; wrong ones kept (old, another bank, loan); partial sources labelled right |
| Fetch rules (Magellan) | fetches, blocks, review list | robots.txt and each site's answer | no blocked site fetched; every block on the review list with its reason; nothing dropped silently; every file dated within 90 days |
| Supplied files (Atlas) | PDFs a person saves for blocked sites | the files themselves | each goes through the same steps, labelled person-supplied |
| Text (Rosetta) | the standard text | the document itself, page by page | fee lines missing or garbled; table columns kept together; scanned pages read |
| Read (Knox) | fees read | the key | key lines in the text but not read; fees read that match no line; wrong price, product, audience, family or unit |
| Quote check (plain code) | pass or fail per fee | the stored text | a right fee failed (spacing, symbols); a fee passed whose quote is real but whose price belongs to another line |
| Families, units and rates (plain code) | each fee's family, unit, and rate fees kept apart | the key | wrong family; per-item read as per-month; a percentage pooled with dollars |
| Verify (Darwin) | kept, flagged and rejected fees | the key | right fees rejected; wrong fees kept; each reason right |
| Twins (plain code) | fees joined as one | the key | two different fees joined; one fee left as two |
| Publish (Hamilton) | publishing documents (schedules first), published fees, holds | the key and the publish rules | the schedules found and published; every published fee matches; each hold justified; documents over 90 days expired |
| Version safety (Hamilton) | the new version against the last | the last version | fees of institutions not in the run carried, not removed; a version removing too many fees refused for James |
| Scorer (Deming) | precision, recall, coverage | a hand check of a random sample of matches and misses | matches that are wrong; misses that are right (the 2026-12-07 review found about 30 such) |
| Casebook (Deming) | every past mistake as a test | its own cases | all pass on the state run |
| Run control (Atlas) | run record, gates, issue drafts | the stage outputs and the ledger | every institution and document counted; every failure kept; gates and drop check right; an issue drafted for each failed gate |
| Spend (wrapper) | the ledger | the provider's own usage | every call written; cap and pause held; cost per institution |
| Final production data | DB2's published file, and the fees the live site shows today for the state (DB1, read-only copy) | the key | precision, recall and medians of each: DB2 against what bankers see now |
| Repeat | a second full run, unchanged | the first run | run-to-run noise; no score drop past 1 point; a second run re-fetches nothing still fresh |

Not in DB2 yet, so not testable in this audit: the read layer the site and reports would use, the
peer set and benchmark math (second phase), and cutover. Each is listed as "not built" in the report.

Each step gets its own numbers in the findings report, with examples, so a loss is fixed at the step
that caused it. Because the key builder finds documents on their own, a document Magellan never
found still shows up as a miss.

## What "audited" means for a state (the pass bar)
Measured by Deming, written in the findings report:
1. **Coverage:** at least 90% of the universe has a current fee document (fetched within 90
   days). Every other institution is listed with its reason.
2. **First-run score** (DB2 before any change made for this state): precision and recall against
   the state key, with 95% ranges. Reported, not gated: it is the honest measure of DB2.
3. **Published-state precision:** after fixes and re-runs, every fee Hamilton publishes for the
   state matches a key line. How a fee that does not match is kept off the site is open decision 1
   below; either way it is never edited. Target 100% of published fees.
4. **Published-state recall:** at least 85% of the key's priced lines are published.
5. **Regional medians:** for each family with at least 10 institutions in the state, the median
   from published fees is within a tolerance of the median from the key. Proposed tolerance:
   $1 or 5%, whichever is larger. James to confirm.
6. **James's check:** a person spot-checks a random sample of key institutions, line by line,
   against the documents, and the key passes the 98% agreement rule in `docs/answer-key.md`.

## The audit, step by step (the runbook)
Each step names who does it. "Claude" means a session that does not build or tune the reader.

0. **Pick the state and freeze its universe** (James picks; Claude builds the list). The universe
   is every open bank and credit union with at least one branch in the state, dated:
   - banks: FDIC BankFind branch data (`/banks/locations`, state = the state) for the bank list,
     and its institution data for name, web address and home state; open means listed on the day
     it is read;
   - credit unions: the latest NCUA quarterly call report, its branch file ("Credit Union Branch
     Information", the branch's physical state), with `FOICU` for the home state and `FS220D`
     account 891 for the web address; open means in that quarter's report.
   Ids: a bank's FDIC cert; a credit union's NCUA charter number plus 10,000,000, so the two never
   meet. These are not DB1's ids; the final-production check maps DB1's institutions to them by
   cert and charter number. Which universe institutions are in the sealed key is marked in step 0
   by the Deming scoring session (the only one that opens sealed files), through the same cert and
   charter mapping; the list it returns names institutions only, never key lines. Each home page is opened once in step 0; one that does not answer, or
   is missing, is listed for a person to fill in before step 1. Institutions in the sealed key stay in the universe but are never put
   in the state key or used for fixes (no one tunes on a sealed institution); the report lists them
   as "judged by the sealed key". The loader is the first piece of Hoovie, in plain code like Atlas
   and Hamilton, and it loads branches by county, which the second phase needs anyway. Branches, not headquarters, because a report compares a bank with the
   competitors in its own counties, national banks included. A national bank is keyed once and
   reused by every later state. Written to `state-audits/<state>/universe.json` (id, name, charter,
   regulator id, home page, home state, branch counties). The repository is public: the universe
   file and findings reports (which quote only public fee schedules) live there; keys never do.
1. **Find and fetch** (Magellan, through Atlas with `--institutions`). This is a live run from a
   machine that can reach bank websites (James's Mac; the 2026-11-21 key was built where that was
   not possible, from DB1's stored copies). The first step of the run confirms it can fetch; if it
   cannot, the audit stops rather than falling back to DB1's older files. Blocked institutions go on
   the review list. Their sources come, in order, from the institution's own document on a host
   that does not block us, then from a person (`--supplied-files`; a person's own browser through
   Claude in Chrome counts, method in `docs/project/findings/2026-12-08-blocked-sites-readable-in-a-browser.md`),
   and only then is an institution "not covered", when it publishes no fee document.
2. **Standard text** (Rosetta), including scanned pages.
3. **Build the state key** (Claude key builders, as for the rebuilt practice key of 2026-12-07).
   Each builder transcribes every fee line on every current fee document of the institution (consumer and business schedules, fee pages), from the document itself, not Rosetta's
   text (so a line Rosetta loses still counts), never seeing DB2's fees. Builders key every current fee document; the final score then uses the lines from the documents
   Hamilton publishes from (its schedules, or its pages when it has none; chosen from labels, never from DB2's
   fees), and the whole key stays the yardstick for `score.allSources`. A national bank's documents are keyed once and reused; a schedule printed for one state
   only is keyed in that state. An independent Claude checker re-does a random 20% of institutions
   and disagreements are settled against the document; this is drafting, not confirmation. Only a
   person confirms lines (`docs/answer-key.md`); how many is open decision 2. Key kind `state`,
   stored outside the repository like other keys.
   Builders first search the institution's own site for its fee documents without seeing
   Magellan's list, then key what they find, so a document Magellan missed still counts.
4. **First run, frozen** (Atlas). One full run of the current DB2 on the state before any change,
   scored once before anyone reads a miss or an extra. The step audit is changed here, before the
   run, to accept `state` keys.
   Deming scores it and runs the step audit (`src/deming-audit`), which puts every lost key line
   at the first step that lost it and every extra fee at the step it came from.
5. **Review the misses and extras** (independent Claude reviewers, as for the 273 extras of
   2026-12-07). Each unmatched fee and missed line is classed: reader error, key error, scorer
   limit, source problem (blocked, old document, scanned page), out of scope.
6. **Write the findings report** (template below).
7. **Fix causes, not fees.** Each reader error class becomes a casebook case and a fix to the
   agent that caused it, merged only under DB2's rule (it raises the practice score beyond
   run-to-run noise or fixes a casebook case). Key errors are corrected in the key with a record.
   One outcome per PR.
8. **Re-run and publish.** Atlas runs again; Hamilton publishes only fees that pass every gate;
   unmatched fees are held with `audit_unmatched`. Deming reports the pass bar.
9. **Regional medians** (Deming, plain code): published median against key median per family.
10. **Sign-off** (James): the findings report, plus (second phase) his 10-minute check of one
    Competitive Fee Position Report for a real institution in the state.

## What the state key is
Before step 5 the state key is unseen, so the first-run score is out of sample. From step 5 on,
reviewers read its lines to fix the reader, so it becomes practice data, like DB1's practice key
(`docs/answer-key.md`: a key is retired as proof once its results change the reader). So:
- Kind `state`. The step audit (`src/deming-audit`), which today refuses anything but the
  practice key, also accepts `state` keys; it still refuses sealed keys.
- Step 7's merge rule ("raises the practice score") is scored on all practice data together: DB1's
  practice key plus every state key already reviewed. A fix that helps one state and hurts another
  does not merge.
- The next state's key is unseen until its own first run, which is why that run is the honest
  number.

## The findings report
One file per state run: `state-audits/<state>/findings-<date>.md`, in plain words, with:
- Universe: institutions, banks and credit unions, covered and not covered (with reasons).
- First-run score, and the score after fixes, with 95% ranges.
- Loss funnel: lines lost at each step (from the step audit).
- Error classes: count, two or three examples with quotes, cause, fix PR or "open".
- Key defects found and corrected.
- Regional medians: per family, published against key, inside or outside tolerance.
- Cost: model spend per run, key-building sessions, James's hours.
- What changes for the next state.

## How it scales to more states
- **Same commands, different list.** Everything is driven by the universe file; no state names in
  agent code (DB2 rule).
- **Each new state tests the last state's fixes.** The first run on a new state is out of sample
  for every fix made on earlier states, so it is the number James can trust.
- **Institutions are keyed once.** A national or multi-state bank keyed in one state is reused,
  and re-keyed only when its document's hash changes.
- **Graduation to sampling.** Once two new states in a row pass 97% precision and 85% recall on
  their first run, later states use approach C (a random draw of about 30 institutions per state)
  instead of a full key, cutting key building and James's hours to a fixed amount per state.
- **Freshness.** Magellan re-fetches past 90 days; only changed documents are re-read and
  re-keyed.

## Second phase: peer set and benchmarks (James's test 3)
Needs two things DB2 does not have yet: Hoovie (FDIC and NCUA data: branches by county, assets,
charter) and a read layer the report reads. The rule to build then: competitors are the
institutions with a branch in the subject's counties, grouped by charter and asset band, listed by
name in the report; medians and ranges come only from published fees; the math is covered by
tests on fixed fixtures. Not designed further here.

## New code (small)
- Universe loader for one state from the FDIC and NCUA public lists (Hoovie's job; plain code).
- Key kind `state`, and reporting by state in Deming.
- The step audit accepting `state` keys.
- Whatever open decision 1 picks for keeping unmatched fees off the site.
- Regional median comparison in Deming (plain code).
- The findings template.

## Left to the builder
File and function names, the universe file's exact fields, how key builders are batched, and the
report's layout, within the rules above.

## Open decisions for James
1. **What keeps a wrong fee off the site in an audited state.** (a) The key is a publish gate:
   Deming hands Hamilton the list of fees that match no key line, and Hamilton holds them
   (`audit_unmatched`). Every published fee then matches by construction, but the guarantee comes
   from the key, not from DB2; it needs re-keying whenever a document changes, and it does not
   exist in sampled states. (b) DB2 alone decides: the audit measures precision, every wrong fee
   found is fixed in the agent and re-run, and the bar is a precision number (for example 99%), not
   100%. Recommended: (a), with no switch: the gate is data, applying to an institution exactly
   when a `state` key exists for its current document. A newer document than the keyed one holds
   that institution's fees until it is re-keyed. Institutions in the sealed key have no state key,
   so they fall under (b) and are reported apart from the 100% target. Under (a), sampled states
   keep the gate only for the institutions drawn.
2. **How many institutions a person confirms in the state key.** The key rule says a key counts
   only once a person has checked 20% of its institutions: about 19 for Oregon, line by line. A smaller fixed sample (say 10) cuts his hours but makes the key a weaker
   yardstick.
3. The median tolerance ($1 or 5% proposed).
4. Spend: James raised the cap to $500 for Oregon (2026-12-07), then to $550 (2026-12-08) for a second run that reads every recorded document, then to $620 (2026-12-10) for a full third run. Past runs cost about $0.50 per
   institution: the six practice-key Atlas runs of 2026-12-01 to 2026-12-07 cost $28.43 to $33.50
   each in the shared ledger (`feeinsight-db2-runs/ledger.jsonl`), for 60 to 62 institutions, which puts two Oregon runs near $90;
   that is an estimate until step 1 shows how many documents each institution has. The other DB2
   work spends from the same cap, so the remaining money is shared.
