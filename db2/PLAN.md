# Where DB2 stands

The plan of record is the Claude Doc "State of FeeInsight" (consultant-grade bar and phases).
This file is the running log, so any session can pick up from here. Keep it short.

## The bar (all seven, two weekly runs in a row)
Precision >= 97% and recall >= 85% on the sealed key; sealed key of >= 30 random institutions with
>= 20% checked by a person; every fee with a stored document, exact quote and fetch date; every
published fee from a document fetched in the last 90 days; >= 90% of a defined universe covered;
no weekly precision drop of more than 1 point.

## Oregon cross-schedule duplicates (#3109, draft)

Knox reconciles fees across schedules after reading each document. It preserves the source
record for the surviving fee and a receipt for each discarded copy. A fee with a missing account
needs source evidence for the same product on both sides or a unique fee row in identical source
text. See `docs/second-read-policy.md`.

| Oregon development key after Darwin | Previous 42 matched | Precision | Recall |
|---|---:|---:|---:|
| Original frozen run | 0 | 2,190/2,293 (95.51%) | 2,190/2,695 (81.26%) |
| Previous second read | 42 | 2,296/2,560 (89.69%) | 2,296/2,695 (85.19%) |
| Same Codex responses, revised duplicate rule | 42 | 2,296/2,539 (90.43%) | 2,296/2,695 (85.19%) |
| Fresh Codex second read, revised duplicate rule | 36 | 2,295/2,546 (90.14%) | 2,295/2,695 (85.16%) |

On the fresh read, 6 of the previous 42 fell out and 6 different fees from the original 114 matched. Among the previous 42, 36 passed the fee holds in the controlled replay and 33 passed in the fresh read. Including the six newly matched fees, 39 of the 114 passed the holds on the fresh read.
Neither arm reached the original precision of 2,190/2,293 (95.51% rounded).
The controlled comparison removed 21 net unmatched scored records, with all 2,296 previous
reference-price matches preserved. The fresh run produced 239 scored extras and 12 wrong-price
rows. Both used the same 60 frozen documents from 37 institutions and the same original first-read
records. The controlled pass reproduced the 266 prior Codex responses; the fresh one made
265 new calls. All new candidates reaching the scorer had independent Darwin decisions.
The examples and the per-fee outcomes are under `oregon/knox-schedule-dedupe-dec12/evaluation/`
in the private run directory.

## Oregon second read (2026-12-12, #3109, draft)

Knox now records which priced source lines it showed, which it resolved, and which still need a
read. Version 3 checks that the cited fee's quote covers its own price on the actual line.
The supplemental Codex run used the 60 frozen documents for the 37 affected institutions.
Of the 114 reference fees flagged by the historical reconstruction, 42 matched new rows at the
reference price and 72 were still missing. After the usual fee-specific holds, 36 of the 42 qualified.

| Oregon development key | Precision before → after | Recall before → after |
|---|---:|---:|
| Knox, all sources, 3,593 priced rows | 77.58% → 77.13% | 70.11% → 76.98% |
| After Darwin and source selection, 2,695 priced rows | 95.51% → 89.69% | 81.26% → 85.19% |

Key matches rose from 2,190 to 2,296, including 66 gains and two losses outside the target set.
Unmatched extras rose from 98 to 254. Coverage stayed at 78/86. With the previous institution
duplicate rule applied to the identical additions, 41 targets matched, precision was 93.58%, and
recall was 84.86%. The new duplicate rule needs more work before release. Darwin's separate
free-allowance regression is tracked in #1110.

The old first read used Claude. The supplemental Codex step could take up to five additional
calls per document and received only source material and saved candidates. This run measures
that combination on the Oregon development key. The usual reader shares five calls across both
passes. Five of six frozen cases passed the fresh Codex control. Knox read the $2 monthly fee
for declining eStatements but assigned the paper-statement family. Case C0005 expects monthly
maintenance. Precision fell and the PR stays in draft. The production catalog was untouched.
The report, target CSV, and receipts are under `oregon/knox-second-read-dec12-line-anchor/`
in the private DB2 run directory.

## The crew (James, 2026-11-30)
DB2 keeps the crew's names and roles (CLAUDE.md) but none of DB1's code or design. Each agent is new
code in `db2/src/<name>/`, one job each (plain-code checks such as the quote check and publish rule stay shared in `src/fees`), and the pipeline runs without a person except at the gates.

| Agent | Job | State |
|---|---|---|
| Atlas | Runs the weekly cycle under the spend cap; writes an issue draft when a gate or stage fails | built (`src/atlas`), plain code; drives Magellan, Rosetta, Knox, Darwin, Deming's score and casebook |
| Magellan | Finds each institution's fee schedule, fetches it, stores it with a fetch date, re-fetches past 90 days | built (`src/magellan`), not yet run on real sites |
| Rosetta | Turns every stored document into one standard text | built (`src/rosetta`); reads scanned pages with tesseract |
| Knox | Reads fees with exact quote, product, tier and audience | built (`src/knox`) |
| Darwin | Re-reads each Knox fee independently against the stored text; keeps it or rejects it with a reason | built (`src/darwin`), not yet scored |
| Deming | Owns the score and the casebook: every confirmed mistake becomes a permanent test | scorer and casebook built (`src/deming`, `casebook/`) |
| Hamilton | Publishes fees that pass every gate | built (`src/hamilton`), plain code; writes versioned files only, the site does not read them; cutover needs James |
| Hoovie | Loads public regulator and survey data | to build; timing not yet set |

The sealed key is not an agent: only James's confirmation session and a separate Deming scoring
session see it; neither ever builds or tunes an agent.

## Rules from DB1's mistakes
| DB1 mistake | DB2 rule |
|---|---|
| ~3,000 agent PRs, accuracy flat (James, 2026-11-29) | A change to how an agent reads or checks fees merges only if it raises the practice-key score beyond run-to-run noise or fixes a Deming casebook case, scored under the rule fixed in #3041. Other changes pass the frozen tests (CLAUDE.md). |
| 9.6% of fees shown at another price (no product or tier identity) | Every fee carries product, tier and audience from the first read. |
| 9.6% of good fees thrown out by verification | Darwin never drops silently: every rejection has a reason and Deming counts them. |
| 6.2% filed under the wrong fee type | Knox quotes the line that names the fee; Darwin checks the type against it. |
| Percentage fees kept off the site | Percentage fees are first-class rate fees. |
| Fees taken down after going live | Hamilton publishes only after Darwin and every gate pass. |
| Many lanes, state experts, growing instruction files | Eight agents, one job each, each under 1,500 lines of non-test code and DB2 under 10,000 (CLAUDE.md). |
| Runaway Vercel and Supabase cost (Vercel $506, 5 to 29 Nov 2026) | Every model call goes through the one capped wrapper; Atlas stops at the cap; nothing runs on Vercel cron. |
| Fixed mistakes came back | Deming keeps each confirmed mistake as a test that must pass forever. |
| Sealed key lost and rebuilt (2026-11-29) | The key lives outside any repo; a second copy and a real backup are still to do (this Mac has no Time Machine). |

Build order: Darwin, then Deming's casebook and Atlas, then the sealed-key score, then Magellan.

## Milestones
| # | Milestone | Done when | State |
|---|---|---|---|
| 1 | The yardstick | `npm run score` prints precision, recall, coverage; sealed key drafted; DB1 baseline written down | merged (`src/deming`); sealed key waits on James's 20% check |
| 2 | Fee reader, one family | overdraft, NSF and monthly maintenance read end to end, >= 97% precision on the sealed key | reader merged (`src/knox`, #3031); practice key 82 to 85% precision across runs (three families), sealed key not run |
| 3 | All core families | >= 97% precision, >= 85% recall on the sealed key | Knox and Darwin cover 29 families; first 29-family run P 83.3%, R 76.7% on the practice key; Knox second look (db2/knox-misses) not yet run |
| 4 | Scale and freshness | >= 90% of the universe, nothing older than 90 days | |
| 5 | Cutover | the site reads DB2 and the score stays above the gate | needs James |

## Baselines (DB1's live fees, published_fee_catalog, copied 2026-11-21)
| Key | Precision | Recall | Coverage |
|---|---|---|---|
| Practice key (DB1's 62 confirmed institutions, 2,147 scored lines) | 70.3% (68.2 to 72.4) | 59.2% (57.1 to 61.3) | 100% |
| Sealed key `key-2026-11-21` (30 random institutions, 1,456 scored lines; not yet confirmed by a person) | 87.9% (85.4 to 90.0) | 46.4% (43.9 to 49.0) | 100% |

Both were scored under the rule before #3041 and are not yet rescored under the current rule: DB1's live
fees are not in any local file (`node src/copy/db1-cli.ts live-fees <export>` needs a fresh read-only copy).

## Where DB1 loses accuracy (2026-11-21 review)
Traced on the practice key: of 2,305 key fees, 64.7% are live at the right price. Losses: 9.6% thrown out by verification, 9.6% shown only at another price for the same fee type (no product or tier identity), 6.2% filed under the wrong fee type, 5% percentage fees kept off the site, 3.0% taken down after going live, 3.4% never read, about 1% not in stored text. Full write-up: the Claude Doc "How the FeeInsight pipeline works and where it loses accuracy". DB2 must carry product and tier identity, keep percentage fees, and never drop a quoted fee silently.

## Milestone 2: Knox's reader (2026-11-29, branch db2/m2-knox-reader)
Built in `src/knox/` (330 non-test lines): a model with one job (`prompt.ts`), its own plain-code
tools (`tools.ts`: pick the lines that mention the three families, search the text, run the quote
check), a budget of 5 model calls per document, and every call through the wrapper with a $400 cap
and a $200 pause (approved by James 2026-11-29). Text comes from Rosetta (`storedTextSource`).
Knox hands in fees; the quote check answers; Knox fixes or drops what it rejects. Only fees that
pass are kept (status `checked`), in the `FeeLine` shape; rejected ones are listed in a report
file, never dropped silently. Percent fees stay rate fees; product, audience and conditions are
carried. `src/model/file-ledger.ts` keeps spending in a file so the cap holds across runs.

Run: `node src/knox/cli.ts --texts <texts.json> --out out/knox-fees.json --ledger out/ledger.jsonl
--model <id> --input-price <n> --output-price <n> --budget-usd <n>`, then
`npm run score -- --key <practice key> --fees out/knox-fees.json`. `out/` is gitignored.
`texts.json` maps a stored text id to `{ institutionId, text, pageStarts }`.

**Practice-key score (2026-11-29, prompt `knox-prompt-3`, model `claude-sonnet-5-5`, one run each).**
The three-family key is the practice key narrowed with `node src/deming/narrow-cli.ts` to DB1's
overdraft, continuous od, od protection transfer, nsf, monthly maintenance and minimum balance lines
(349 scored lines; daily caps are left out because they are limits, not fees). All 62 institutions
stay in it.

| Run | Key | Precision | Recall | Coverage |
|---|---|---|---|---|
| prompt 1 | three families | 76.0% (71.1 to 80.4) | 69.9% (64.9 to 74.5) | 95.2% (59 of 62) |
| prompt 2 | three families | 83.8% (78.9 to 87.8) | 63.9% (58.7 to 68.8) | 93.5% (58 of 62) |
| prompt 3 | three families | **85.1% (80.5 to 88.8)** | **68.8% (63.7 to 73.4)** | **96.8% (60 of 62)** |
| prompt 3 | whole key (2,147 lines) | 87.6% (83.3 to 91.0) | 11.6% (10.3 to 13.0) | 96.8% (60 of 62) |

Ranges are 95%. Recall on the whole key is low by design: Knox reads only three families.
Changes between runs: two fees on one line become two rows; the same fee at the same price is kept
once; quotes run from the fee's name to its price; interest rates, deposited-item returns and daily
caps are left out; account tables give one row per account; a last-turn notice so Knox always submits.
Prompt 3: 283 fees kept; 37 match no key line. Reading those 37 by hand: about 8 are real fees
whose DB1 key quote runs on into the next table cell, so the scorer's word overlap falls under 60%;
others are business-only fees, a "$0/$25" cell read as a range, and price disagreements with the key.
This is far from the 97% gate. Spend for all runs: $6.82 (486 calls, ledger in `out/ledger.jsonl`).

**Prompt 4 (2026-11-29).** Changes: a "$0/$25" cell is two prices, never a range (the prompt says
so, and `splitSlashPrices` in `read.ts` splits a slash cell handed in as a range); business fees are
kept with audience "business", because the key records every fee line on the document and the
practice key holds business lines (dropping them on prompt 3's output gave precision 86.2% but
recall 61.0%); paper statement, dormant account and service or equipment fees are not monthly
maintenance; Knox's tools send back a quote that holds under half of the fee name (the tail of a
row). The shared quote check and the scorer are unchanged.

| Run | Key | Precision | Recall | Coverage |
|---|---|---|---|---|
| prompt 4, without the tail rule | three families | 83.7% (79.0 to 87.5) | 69.3% (64.3 to 73.9) | 98.4% |
| prompt 4, final, run A | three families | 82.3% (77.5 to 86.3) | 66.8% (61.7 to 71.5) | 98.4% |
| prompt 4, final, run B | three families | 84.2% (79.4 to 88.0) | 67.0% (62.0 to 71.8) | 96.8% |

Two runs of one version differ by about 2 points, inside the 95% ranges, so prompt 3's single
85.1% and prompt 4 cannot be told apart: these changes did not move precision measurably. Of run
B's 44 unmatched fees, about 19 are the same fee at the same price as a key line but under the
scorer's 60% word overlap (the key quote runs into the next table cell, or holds only the price);
about 10 are a second Knox row whose key line was taken by a twin row; about 6 are prices the key
has wrong against the text or misses; about 9 are fees outside the families or not in the key.
Spend: $7.18 for these three runs, $14.00 in all.

## Darwin: the independent fee checker (2026-11-30, branch db2/darwin)
Built in `src/darwin/`, not yet run on a real model. Darwin takes each fee Knox kept and the stored
text of its document and decides keep or reject on its own. It sees the fee record (type, name,
quote, page, price, unit, conditions, product, audience) and the text, never Knox's prompt, turns
or reasons. Plain code runs the shared quote check first (`src/fees`); a fee that fails is rejected
with no model call. The rest go to the model, up to 20 fees per conversation and 3 model calls per
conversation, every call through the wrapper (same $400 cap, $200 pause, same ledger file as Knox).
Every fee leaves with `kept` or `rejected` and one reason from a fixed list; a fee with no verdict
in the budget is rejected as `not_checked`, never dropped. Darwin may suggest a corrected type,
product or audience, kept only when the text prints it, and never adds a fee. Rules:
`docs/darwin.md`.

Run (after a Knox run, which now also writes `<out>.records.json`):
`node src/darwin/cli.ts --fees out/knox-fees.json.records.json --texts <texts.json>
--out out/darwin-fees.json --ledger out/ledger.jsonl --model <id> --input-price <n>
--output-price <n> --budget-usd <n>`, then
`npm run score -- --key <practice key> --fees out/darwin-fees.json`. Compare with Knox's score on the
same key: Darwin earns its place only if precision rises beyond run-to-run noise without recall
falling by more. Rejections are in `out/darwin-fees.json.report.json`; Deming counts them.

**First practice-key run (Atlas, 2026-11-30, prompt `darwin-prompt-1`).** Darwin rejected 42 of
Knox's fees, 37 of them practice-key matches: precision 85.5% to 85.0%, recall 69.1% to 58.5%.
DB1's mistake again: good fees thrown out by verification. 29 were `wrong_product`, 28 of them on
a fee with no product at all (a price in one column of a multi-column table, a fee under an
account heading); 4 `wrong_audience` (all matches; 2 on an unknown audience, 2 where the text did
not say); 5 `wrong_fee_type` (4 matches: 3 "paid NSF" fees filed between overdraft and NSF, and
one Courtesy Pay rejected with a note saying it was right; the miss was a returned deposited item,
a right rejection); 2 `not_a_fee` (both matches, both free entries); 2 `wrong_price` (1 match).

**Fix (prompt `darwin-prompt-2`, branch db2/darwin-keep-incomplete).** An empty field is never a
rejection: a fee with no product, an unknown audience, or a line that fits another of the three
types is kept and flagged (`incomplete_product`, `incomplete_audience`, `disputed_type`), with the
printed product or type as the suggestion. Plain code enforces it. Rejection on product or
audience needs a named value the text contradicts; a named audience is never turned into a flag,
and a type rejection that names another known type is asked about once before it is kept as
disputed. The prompt adds that a free fee is a fee and
that a fee passing every check is kept. Applying only the plain-code rule to the run's own
verdicts (no new model call) keeps 33 of the 42 (30 key matches, 3 not): precision 85.7%, recall
67.0%, against Knox's 85.5% and 69.1%, scored the same way. The 2 rejections of a named consumer
audience where the text did not say are left rejected here; in a run they are asked again. This is
an estimate from old verdicts; a real run with prompt 2 is next. Casebook case C0003.

## Extras review (2026-11-30, branch db2/precision-extras)
The final fees of Atlas run `atlas-2026-11-30T16-53-08-269Z` (P 85.1%, R 68.8%) held 36 extras and
6 wrong prices. Each was traced to the text with Deming's own pairing rule:

| Cause | Extras | Wrong price | Changed here |
|---|---|---|---|
| (a) same fee and price as a key line, under the scorer's 60% overlap or paired away by it (#3041) | 22 | 1 | no |
| (b) practice-key error or omission (#3041) | 2 | 4 | no |
| (c) twin: one account's monthly fee printed on its page and in the fee table | 2 | 0 | yes (1 of 2 on this run) |
| (c) twin: business-section line the key leaves out (#3041, business/consumer twins) | 4 | 0 | no |
| (d) outside the families: a monthly fee on a gift or prepaid card | 1 | 1 | yes, by prompt (paid run) |
| (e) wrong price read by Knox | 0 | 0 | none found |
| (f) a separate "returned check" line beside the NSF fee (4), a credit-line advance at no fee (1): the text does not settle the family | 5 | 0 | no |

Changes: one account's monthly maintenance fee at one price is one fee: Darwin's plain-code `twin`
reason (`src/fees/twins.ts`), joining only rows that record the same product and do not name
different audiences, in document order; Knox still drops only exact reprints, so every twin is
reported. A monthly fee on a card is not monthly maintenance: Knox prompt 5, Darwin prompt 3, and a
plain rule in Darwin's `settle` on a recorded product that is plainly a card. Applied to the run's
own verdicts with no model call: P 85.4% (80.8 to 89.1), R 68.8%, matched 240 unchanged, extras 35,
wrong price 6. Only the Restart Checking twin is caught here: the Value Plus twin and both card
fees had no recorded product (Darwin only suggested one), and suggested products never trigger a
rule. This is inside run-to-run noise (about 2 points); what the prompt lines do (Knox leaving card
fees out, or recording the product) can only be measured by a paid run. No casebook case: no repo
fixture holds this text (written down in `docs/casebook.md`).

## Deming's casebook (2026-11-30, branch db2/deming-casebook)
Every confirmed mistake becomes a case in `casebook/` (one JSON file each) that must pass forever.
A case holds its text (an excerpt, until DB2's stored texts are reachable), what the pipeline must
or must not keep from that text, the agent that caused it, the cause, and who confirmed it and
when. `casebook/INDEX.json` lists every id ever given, so no case is lost or renumbered. Cases are
matched to a run by text id. `npm run casebook` checks the files (CI runs it); with `-- --fees <knox records.json> --report <report.json>` it checks a Knox run, and with
`-- --verdicts <darwin verdicts.json>` a Darwin run; it exits 1 if any case fails. Plain code, no
model (`docs/casebook.md`). A fee Darwin never checked fails its cases rather than passing.
Seed cases, from the practice-key review above: C0001 (a "$0/$25" cell read as a range) and C0002
(a dormant fee filed as monthly maintenance), both on repo fixture text. Paper statement, service
or equipment fees and tail-only quotes are written down in the doc but wait for the practice
document's text. Not yet run on a real Knox run of the casebook texts (that costs model calls).

## Magellan: the source finder (2026-11-30, branch db2/magellan)
Built in `src/magellan/` (1,069 non-test lines; rules in `docs/magellan.md`). A model with one job
(`prompt.ts`): choose which public links are an institution's fee sources and label each one. Its
tools are plain code: fetch under robots.txt with an honest User-Agent, 2 s or the Crawl-delay
between requests to one host, read links and site maps, store each file once by SHA-256 with its
fetch date, address, type and labels. Budget per institution: 6 model calls and 25 fetches, every
call through the wrapper ($400 cap, run budget as the pause point). A refusal (401, 403, 429, a bot
check) by its own site marks the institution `blocked_for_automation` at once; it is never retried and sits on the
review list. Sources over 90 days old are re-fetched. Output rows fit `source_documents` and
`institutions` as they are, so no migration. Tested only with a fake web and a fake model: no real
site fetched, no money spent, so the find rate is unknown.

Run: `node src/magellan/cli.ts --institutions <list.json> --out out/magellan --ledger out/ledger.jsonl
--contact <email or web address> --model <id> --input-price <n> --output-price <n> --budget-usd <n>`.

## Atlas: the run orchestrator (2026-11-30, branch db2/atlas)
Built in `src/atlas/` (plain code, no model call of its own; rules in `docs/atlas.md`), not yet
run on a real model. One command runs Magellan (when an institution list is given), Rosetta, Knox,
Darwin, Deming's score on the practice key and Deming's casebook, through one capped wrapper and one ledger file, with a cycle budget that is a
lower pause point on that wrapper. The casebook's own texts are read in the same cycle, so every
case is tested every run; fees from case texts are never scored and go to their own files.
Magellan's current stored files for every listed institution go to Rosetta; `--contact` names the
operator in its User-Agent. At the cap or pause it stops cleanly and records the stage it stopped in.
It writes `out/atlas/runs/<run id>.json` (every stage, input, output, count, spend per stage, both
scores and every failure), compares the final score with the gates (precision 97, recall 85,
coverage 90; `gatesPassed`) and with the last complete run on the same key (a drop of more than 1
point sets `barPassed` false), and writes issue drafts to `out/atlas/issues/` when a stage fails or
stops, a gate is not passed, a case fails or the score drops. It never calls GitHub or any network;
filing drafts is a later step. It refuses any key but a practice (`dev`) key. The command exits 1 on
a stop, a failed stage or a failed gate; a drop alone does not fail it yet, because two runs of one
version differ by about 2 points: James decides when a drop becomes a hard fail.

Run: `node src/atlas/cli.ts --texts <texts.json> --key <practice key> --ledger out/ledger.jsonl
--model <id> --input-price <n> --output-price <n> --budget-usd <n>`.

## Milestone 3: all families (2026-11-30, branch db2/all-families)
Knox read three families, so its recall on the whole practice key was 11.6%. Now Knox reads, and
Darwin checks, 23 families taken from the practice key's own categories (`docs/families.md`):
overdraft, nsf, od_transfer, monthly_maintenance, minimum_balance, dormant, early_closure,
paper_statement, stop_payment, atm, wire, official_check, counter_check, card_replacement,
foreign_transaction, deposited_item_return, research_copy, safe_deposit_box, check_cashing,
legal_process, notary, bill_pay, coin_counting. They hold 1,891 of the key's 2,147 priced lines
(88%); the rest are loans, daily caps, card purchases and small groups, listed in the doc.

- One list, `src/fees/families.ts`: each family's meaning, shared by Knox's prompt (prompt 6)
  and Darwin's type meanings (prompt 4), like the shared quote check.
- Knox: a definition per family in the prompt; the quote check, product, tier and audience and
  percent fees as rates are unchanged. Its line picker has fee-context words for every family
  (`FAMILY_WORDS`; on the practice texts 1,472 of 1,497 key lines found in the text land in the
  first message, `docs/families.md`). A fee printed as "varies" or "at cost" is handed in as
  priceKind `varies`, no longer left out (Deming does not score those for recall). A fee handed in under a family not on the list is sent back, no longer filed
  as overdraft. The call budget stays 5 calls a document. The reply size goes from 6,000 to
  16,000 tokens, because every submit is the whole list and a document holds up to about 70 key
  lines (about 100 tokens each); fields that are null may now be left out of a fee.
- Darwin: type meanings for every family; the settle and misfit rules were already general. The
  card rule now covers every fee on the deposit account itself (monthly maintenance, minimum
  balance, dormant, early closure), not card replacement.
- Deming: no scorer change (#3041). `KEY_NAMES_BY_FAMILY` maps key names to families;
  `narrow-cli` takes family ids or `all`, and with none writes the same three-family key as before
  (checked byte for byte). The casebook refuses a family not on the list. No new case: no
  confirmed mistake on the new families yet.
- Atlas: takes the whole key as it did; the run record now counts the key's lines by family.

Known gap for #3041: the key records all 37 foreign transaction lines and 20 of 24 coin counting
lines as `varies` (DB1 kept percent fees off the site), so Knox's rate fees there count against
precision on today's scorer.

Practice key files (outside the repo, `~/Code/active/feeinsight-db2-runs/`): `practice-key.json`
(the whole key, 2,305 lines, copied from an earlier worktree's `out/`), `practice-key-families.json`
(all families, 2,025 lines), `practice-key-knox.json` (three families, 349 lines, unchanged).

Expected cost of one whole-key Atlas run (estimate, not measured): about $12 (range $8 to $18).
From the ledger, a Knox call has cost $0.0144 on average (3,600 tokens in, 720 out, at $2 and $10
per million) and a Darwin call $0.0133. With every family the first message is about 8,900
characters a document instead of the three-family excerpt, the prompt about 2,000 tokens, and a
submit about 3,000 tokens out: about $0.045 a Knox call, about 3 calls for each of 65 documents
($9), plus about 150 Darwin calls for about 2,000 fees ($2 to $3). A three-family run cost $3.33.

## Whole-key extras, wrong prices and misses (2026-11-30, branch db2/allfam-extras)
Atlas run `atlas-2026-11-30T19-00-34-246Z` (Knox prompt 6, all families), scored on the whole
practice key: P 79.1%, R 65.6%, matched 1,408, wrong price 14, extra 357, missed 725. Every extra
and wrong price, and 182 of the 474 misses in a family (spread across families), were traced to
the text with Deming's pairing rule. The other 251 misses are key lines outside the 23 families.

| Cause | Extras | Wrong price | Misses (sample of 182) |
|---|---|---|---|
| (a) scorer: key quote runs on or a generic name (41), Knox "varies" fees against unscored key lines (42), percent fees the key records as varies (56) | 139 | 5 | 18 |
| (b) key: quote with no fee name or only a price (63), fee in the text the key leaves out (83), key's family (8), key's unit (1) | 155 | 9 | 47 |
| (c) twin: business row the key leaves out, product rows, key lines repeated | 13 | 0 | 5 |
| (d) Knox's family ("paid NSF" as nsf, interim statement as paper_statement) 4; outside the families (own-network or non-customer ATM, card dispute) 7 | 11 | 0 | 3 |
| (e) Knox misread: unit (one_time for a drilled box or replacement card, per_statement for a statement copy) blocks the pair; price misreads none | 33 | 0 | 11 |
| (f) Knox missed a fee in its excerpt (escheat, club withdrawal, free entries, business monthly fees) | 0 | 0 | 34 |
| (g) fee not in Knox's excerpt (price past blank lines, past 60,000 characters, box sizes with "×") | 0 | 0 | 33 |
| (h) other: stored text with columns split apart, so no quote holds name and price (21); free allowances ("first 3 free") the key records as their own line (13); 3 unclear | 6 | 0 | 31 |

"Unit differences 612": 553 are a key line with unit `other` (not stated) against a stated Knox
unit, which the scorer counts but never uses; 59 are a key unit against Knox's `other`. The unit
rule matters elsewhere: 39 same-fee pairs never form because the units clash, and in about 31
Knox is wrong (a fee charged each time read as `one_time`, a statement copy read as
`per_statement`). Fixed on principle (`docs/fee-record.md`, `src/fees/units.ts`).

Changes, reader side only (scorer and keys untouched): Knox prompt 7 defines each unit, and plain
code settles `one_time` without a word of "once" and a statement copy at `per_statement` to
`per_item`; the line picker counts only lines with words as context, ranks priced parts first past
the limit (cutting a part too big to fit, never skipping it), and knows "×"/"″" sizes, escheat
and club withdrawals (`docs/families.md`: key lines shown with name and price 1,329 to 1,397 of
1,403); family meanings (shared by Knox and Darwin
prompt 5): a paid NSF item is overdraft, escheat is dormant, a club early withdrawal is
early_closure, an interim or extra statement is research_copy.

Effect without a model call: the unit rule applied to the run's own verdicts gives P 80.7% (78.8
to 82.4), R 66.8%, matched 1,435, extra 330 (55 units changed; dormant, inactive and
"after N months" fees keep `one_time`). Inside run-to-run noise (about 2
points) but the same verdicts, so the 27 added pairs are the rule alone. The prompt, family and
line-picking changes can only be measured by a paid run; the misses they address are at most
about 34 (f) and 33 (g) in the sample of 182, so roughly 80 to 150 key lines on the whole key if
Knox reads them. No casebook case: no repo fixture holds these texts (`docs/casebook.md`).

## Hamilton: the publisher (2026-11-30, branch db2/hamilton)
Built in `src/hamilton/` (plain code, no model, no database, no network; rules in
`docs/hamilton.md`). Atlas's last stage, skipped with a reason unless the run is complete and its
gates passed; also `npm run hamilton -- --run <run record>`. A fee publishes only when Darwin kept
it, it passed today's quote check, and its document was fetched within 90 days (unknown fetch
date: held and listed). `disputed_type` is held until James decides (`HELD_FLAGS`, one line;
`incomplete_audience` came off on 2026-12-07); `incomplete_product` publishes with the product unknown. Dollar fees go
to `catalog.json`, rate fees to `rate-catalog.json`, with `held.json`, `diff.json` (added,
removed, price changed against the last version) and `summary.json`, in
`out/hamilton/<run id>/`; `latest.json` points at the newest. A version is never edited; an
older run never replaces a newer one; an empty version is not written. Institutions a run did not
cover keep their previous rows (carried forward); a version that would remove more than 10% of a
covered institution's fees, or all of them, is refused and listed for James
(`out/hamilton/refused/`) until James approves it in `out/hamilton/approvals.json`, a file only a
person edits. Rows over 90 days old are expired, not removed, and the read layer drops them at read
time. Fee identity across versions depends on Knox's wording; the first multi-run check will
measure how much churn that causes. `read.ts` reads the latest
catalog by institution, by family and as a peer median per unit. Atlas now writes
`documents.json` (fetch date and origin per document); stored texts carry a fetch date only if the
read-only copy gives one, so today such fees are held as `fetch_date_unknown`. No run has passed
the gates yet, so nothing has been published.

## Scoring rule proposal (#3041, 2026-11-30, branch db2/scoring-proposal, draft PR)
Deming's pairing rule, decided on principle (`docs/scoring.md`): a reader fee and a key line are
the same fee when institution, family (the shared 23), price and stated unit agree and either the
words are 60% alike or the reader's printed fee name sits in the key's quote and singles the fee
out; different price, known family or stated unit never pair; family labels are never compared as
names; pairs are made one to one, same price first, then the most alike first. Rescoring the last
three Atlas runs' final (Darwin) fees on the three-family key, no model call (precision / recall):

| Run | Old rule | New rule, runs' own 3 families | New rule, shared 23 families |
|---|---|---|---|
| atlas-2026-11-30T16-27-24-782Z | 85.0% / 58.5% | 87.9% (83.2 to 91.5) / 60.5% | 72.1% / 49.6% |
| atlas-2026-11-30T16-53-08-269Z | 85.1% / 68.8% | 86.5% (82.0 to 90.0) / 69.9% | 70.6% / 57.0% |
| atlas-2026-11-30T17-30-35-124Z | 86.4% / 69.1% | 88.9% (84.7 to 92.1) / 71.1% | 72.8% / 58.2% |

These runs were read with Knox prompt 5, which filed overdraft transfers under overdraft and
minimum-balance fees under monthly maintenance. Against the shared list (od_transfer and
minimum_balance are their own families) those fees no longer match, so the last column is a
filing-convention change, not a reading change; the middle column scores the runs on the family
list they were read with (scratch key only, never in the repo). A run with Knox prompt 6 is
needed for a real number.

Practice-key corrections (separate commit): 11 proposed in `docs/practice-key-corrections.md`
(3 wrong prices, 2 missing second prices, 6 quotes that name no fee), each with the stored text's
words, applied only when James accepts it line by line (`npm run key:correct`). With all 11, on
the runs' own families: 91.3% / 62.4%, 89.4% / 71.8%, 91.4% (87.5 to 94.2) / 72.6%.

Batch 2 (`docs/practice-key-corrections-2.md`, K0012 to K0162, same JSON file): 151 more, found
from the key-caused extras and misses of `atlas-2026-11-30T19-55-38-139Z` on the whole key. 60
quotes extended to the fee's printed name, 14 fees the key leaves out, 5 wrong prices, 58 percent
prices the key records as "varies", 14 units or families against the key's own rules. Decided
2026-12-02 by delegation from James: 159 accepted, 3 rejected (K0123, K0139, K0162). If all were accepted (scratch copy only): P 79.7% to 86.5%, R 71.0% to 74.5% on that run;
with batch 1 too, 86.9% / 74.9%. Same-run numbers, so a new run will gain less.

DB1's baseline must be rescored by the same rule before any comparison: DB1's live fees
(`node src/copy/db1-cli.ts live-fees <export>`) are not in any local file, so that number is
not yet known. Waiting on James's decision.

## Scorer: two known limits refined (#3041 follow-up, 2026-11-30, branch db2/scorer-limits)
Two limits of the merged rule, each decided on principle (`docs/scoring.md`, "Same printed line"):
- **Generic names.** A reader fee whose name is only its family's words ("NSF Fee", "Stop Payment")
  now pairs with a key line of the same institution, family, price and stated unit when the two
  quotes are the same printed line: one sits inside the other from the start of a cell, and the
  part that sits inside holds the fee's name. Closest-first pairing is unchanged.
- **Unscored key lines.** A reader fee that is the same printed line as a key line with no scorable
  price is no longer an extra when the key could not score its price either: the reader also says
  varies, or it is a percent fee whose percentage is printed in the key's quote. It is left out of
  precision and listed (`npm run score -- ... --list-unscored`), and never a match. A flat, free or
  range price beside a varies key line stays an extra. The score also prints worst-case precision
  (every left-out fee counted as an error), and Atlas logs it.
Both apply to DB1's live fees by the same code (DB1's fees are flat or free, so none is left out).
No paid model call; the key is not changed.

Rescored final (Darwin) fees, old rule then new rule (precision / recall):

| Run | Key | Old rule | New rule | New pairs | Left out |
|---|---|---|---|---|---|
| atlas-2026-11-30T19-55-38-139Z | whole | 79.7% (77.8 to 81.4) / 71.0% | 84.2% (82.4 to 85.8) / 71.6%; worst case 80.4% | 14 | 86 |
| atlas-2026-11-30T19-00-34-246Z | whole | 79.1% (77.2 to 81.0) / 65.6% | 83.7% (81.9 to 85.4) / 66.3%; worst case 80.0% | 15 | 79 |
| atlas-2026-11-30T16-27-24-782Z | three families | 72.1% / 49.6% | 72.1% / 49.6% | 0 | 0 |
| atlas-2026-11-30T16-53-08-269Z | three families | 70.6% / 57.0% | 70.9% / 57.3% | 1 | 0 |
| atlas-2026-11-30T17-30-35-124Z | three families | 72.8% / 58.2% | 72.8% / 58.2% | 0 | 0 |

The three-family runs are scored on the shared 23 families (the last column of the table above);
the three-family key has no unscored lines. No existing pair was lost on any run. Every new pair
was a fee the old rule called an extra, and each was read by hand: the same printed line at the same
price. The precision gain on the whole key is mostly the 86 fees left out (check printing "varies",
percent coin-counting, check-cashing and foreign-transaction fees). Three fees where the reader is
right and the key is wrong (a printed price recorded as varies) stay extras and go to the
key-corrections batch: inst 69 "Rushed Debit Card Request | $30", inst 69 "Personal Checks | $0",
inst 7526 "Foreign Item Returned | $40–$100/item". The PR lists every new pair and every fee left out with its key line.
DB1's baseline (70.3% / 59.2%) is not rescored: its live fees are not in any local file.

## Six more families (2026-11-30, branch db2/formulas-families)
Reader side only; the scorer and the keys are unchanged, and no model was called. Knox's prompt
(`knox-prompt-8`) and Darwin's (`darwin-prompt-6`) read the new meanings and no longer call IRA,
night deposit or buying a gift card "in no family". A rate's minimum and maximum charge are a
separate piece (branch db2/rate-limits); the quote check stays `quote-check-2`.
- **29 families.** `ira` (18 key lines), `ach` (28), `night_deposit` (5, plus 29 bags DB1 filed
  as "unmapped"), `gift_card` (26), `courier` (9, 7 priced), `mobile_deposit` (8). Recall ceiling
  on the practice key: 1,891 to 1,983 of 2,147 priced lines (88.1% to 92.4%; 93.7% counting the
  unmapped bags). No key line shown in Knox's first message before drops out
  (`docs/families.md`). Not yet scored on a model run.

## A rate's minimum and maximum charge (2026-11-30, branch db2/rate-limits)
Reader side only; the scorer and the keys are unchanged, and no model was called. A percent fee
keeps its dollar minimum and maximum as `rateMinUsd` and `rateMaxUsd` ("1.5%, $3 minimum",
"greater of 2% or $15") instead of words in the conditions; only a rate holds them (table columns:
`0005_rate_limits.sql`). The quote check (`quote-check-3`, `src/fees/rate-limits.ts`) keeps one
only when it is the limit of the fee's own percent with its word right next to it, or a formula;
thresholds ("minimum $100 balance", "maximum of $2,500 per day", "up to $500") are refused. Knox
(`knox-prompt-9`) reads them; Darwin (`darwin-prompt-7`) sees them and calls a misplaced one a
wrong price. Hamilton holds fees checked under `quote-check-2` until they are checked again, and
does not publish or diff the two limits yet (follow-up).

## Rosetta reads scanned pages (2026-11-30, branch db2/rosetta-ocr)
Pages marked for image reading are now read with tesseract on this machine (`src/rosetta/ocr.ts`,
method `ocr_tesseract`, converter `rosetta-convert-2`); no model and no paid call. Each page has a
confidence, the confidence of every price character, and a second reading at another resolution,
and is cached by file, page, tool versions and language data. The quote check (`quote-check-4`)
takes no price from a page under 80, needs the whole quote in the second reading, and needs each
quoted figure's characters read at 97 or more. Hamilton holds every fee from a scanned page
(`ocr_unconfirmed`) until a person confirms it in `out/hamilton/ocr-confirmations.json`. Knox and
Darwin see these pages labelled `scanned, read by OCR`. Columns: `0006_ocr_pages.sql` (apply after
merge).

Measured on the 53 pages the first Magellan cycle marked (atlas-2026-11-30T21-21-01-844Z, files
kept local): all 53 read, none failed; 36 now have text (17 are blank or a page number); mean
confidence 95.5 on the 36; 4 pages under 80, all with 14 characters or fewer. Of 285 priced cells
(each quoted with the cell before it), 266 pass the quote check's scan rules (93%) and then wait
for a person. Ten price lines checked by eye against the images: 9 right on the right line, 1 cell
split over two lines lost its dollar sign. No model run yet, so no score change is known;
practice-key texts have no scanned pages, so its score cannot move.

## Why Knox misses fees in its documents (2026-11-30, branch db2/knox-misses)
Atlas run `atlas-2026-11-30T22-09-37-702Z` (Knox prompt 9, 29 families) on the whole practice key:
P 83.3%, R 76.7%, matched 1,647, wrong price 14, extra 317, missed 486. Of the 500 key lines not
matched (missed plus wrong price), 135 are outside the 29 families. Each of the other 365 was traced
by plain code (scratch script, no model) against the stored text, Knox's first message, Knox's kept
fees, Darwin's verdicts and Deming's pairing; the 13 wrong prices were read by hand.

| Family | (a) | (b) | (c) | (d) | (e) | (f) | (g) | (h) | Total |
|---|---|---|---|---|---|---|---|---|---|
| research_copy | 0 | 8 | 0 | 10 | 1 | 6 | 15 | 7 | 47 |
| monthly_maintenance | 4 | 30 | 0 | 2 | 0 | 7 | 3 | 0 | 46 |
| official_check | 0 | 8 | 0 | 4 | 1 | 7 | 6 | 1 | 27 |
| atm | 2 | 10 | 0 | 5 | 0 | 4 | 5 | 0 | 26 |
| wire | 2 | 2 | 0 | 0 | 0 | 3 | 11 | 3 | 21 |
| legal_process | 0 | 2 | 0 | 3 | 0 | 2 | 9 | 2 | 18 |
| bill_pay | 0 | 8 | 0 | 2 | 0 | 0 | 8 | 0 | 18 |
| paper_statement | 0 | 7 | 0 | 7 | 0 | 0 | 2 | 1 | 17 |
| safe_deposit_box | 0 | 0 | 0 | 2 | 0 | 4 | 4 | 7 | 17 |
| dormant | 0 | 0 | 0 | 5 | 0 | 4 | 2 | 4 | 15 |
| card_replacement | 0 | 5 | 0 | 1 | 0 | 0 | 8 | 1 | 15 |
| check_cashing | 0 | 10 | 0 | 0 | 0 | 1 | 1 | 2 | 14 |
| deposited_item_return | 0 | 4 | 0 | 3 | 0 | 0 | 4 | 1 | 12 |
| stop_payment | 0 | 2 | 0 | 0 | 0 | 3 | 4 | 1 | 10 |
| overdraft | 0 | 0 | 0 | 1 | 0 | 3 | 3 | 2 | 9 |
| early_closure | 0 | 2 | 0 | 4 | 0 | 0 | 2 | 1 | 9 |
| nsf | 0 | 2 | 0 | 1 | 0 | 1 | 3 | 1 | 8 |
| minimum_balance | 0 | 0 | 0 | 3 | 1 | 0 | 3 | 1 | 8 |
| counter_check | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 1 | 5 |
| notary | 0 | 2 | 0 | 1 | 0 | 1 | 1 | 0 | 5 |
| ach | 0 | 3 | 0 | 0 | 0 | 0 | 1 | 0 | 4 |
| od_transfer | 0 | 1 | 0 | 0 | 0 | 1 | 1 | 1 | 4 |
| ira | 0 | 0 | 0 | 2 | 0 | 1 | 0 | 0 | 3 |
| mobile_deposit | 0 | 2 | 0 | 0 | 0 | 1 | 0 | 0 | 3 |
| coin_counting | 0 | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 2 |
| gift_card | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | 2 |
| **all 29** | **8** | **108** | **0** | **61** | **3** | **51** | **97** | **37** | **365** |

- (a) not in Knox's first message, and no fee of Knox's on it: 8 (account rows of a table with no
  family word, "Check account balances ... FREE" under an online-services heading). Knox's searches
  were not logged, so whether it searched is unknown; they are logged now.
- (b) in the first message, and Knox reported nothing on that printed line: 108 (105, plus 3 wrong
  prices that paired with a neighbour). Examples: a table of accounts each with "FREE" or "No
  Maintenance Fee", "Lost Card | $10.00", "Rush Fee | $25.00 2nd day", "Return Check Fee | $25.00",
  "Foreign Check/Item Deposit | $20.00 per item". About a third are free entries or balance tiers
  ("Accounts w/average daily balance of $500 | Free") that the key records as their own line.
- (c) dropped by the quote check: 0 on the final submit. A fee rejected earlier and then left off
  the list was not recorded, so those would sit in (b); they are recorded now.
- (d) reported on the same line but filed so it could not pair: 61. Unit 18 (an early closure,
  escheat or IRA closing read `per_item` against the key's `one_time`; a paper statement fee
  `per_statement` against `per_item`); family 21 (returned statement filed `research_copy` as our
  family list says, the key says `paper_statement`; a balance-below fee filed `monthly_maintenance`;
  an overnight bill payment filed `courier`); a free allowance or second price on the line
  ("3 free per month, then $1.50") that Knox puts in conditions and the key records as a free line
  20; price 2.
- (e) Darwin rejected Knox's matching fee: 3 (a minimum charge read as a price, a product, a type).
- (f) scorer: Knox's fee is the same fee at the same price on the same line but the 60% / name
  rule does not pair it 37, or the key line's twin took it 12, or Knox quoted the same fee's other
  printing 2.
- (g) key: quote holds only a price or no fee name 44, a loan, mortgage or credit-card fee filed in
  a deposit family 19 (subordination, lien release, loan document copies), quote not in the stored
  text 15, quote joins separate cells 11, price from another version of the document 8.
- (h) other: the stored text prints the names and the prices apart (columns split), so no quote
  can hold both: 37.

Changes, reader side only (scorer, keys and `src/rosetta` untouched; no model called):
- **Second look** for (b) and (a): `src/knox/second-look.ts`, rules in `docs/families.md`. Once the
  list passes the check, plain code shows Knox the priced lines near a family's words whose price
  no kept quote covers, on every page, and Knox adds only what it left out (`"action":"add"`),
  each through the same quote check. Budget unchanged (5 calls a document). Knox prompt 10.
- **Whole tables** for (a): a family line that is a table row keeps its table (40 rows either side).
- **Unit** for (d): an early closure or IRA fee whose words say the account is closed, cancelled
  or terminated, or a dormant fee that also says escheat or unclaimed, read `per_item`, is
  `one_time`, unless its words say it repeats or is charged per event (per item, each, per notice,
  per transfer, a transaction...) (`settleUnit`, `docs/fee-record.md`); Knox's prompt says so too.
  The prompt also asks for the fee table's row, not a sentence, when one fee is printed twice.
- **Visible**: Knox's report now lists its searches, the second look (lines shown, fees added) and
  every fee rejected and then left off the list.

Not changed: a free allowance as its own line. Applied to the run's verdicts it gave 10 pairs and
9 extras (19 added; 9 and 12 of 21 on run `21-21-01`): the key records allowances unevenly, so it
waits on James's call on whether "first 3 free" is a fee line (with #3041's key corrections). A
balance-below fee refiled as `minimum_balance` by plain code gained 2 on this run and lost 3 on
`21-21-01`, so it is left to the family meanings.

Effect without a model call: the unit rule on the run's own verdicts gives P 83.7%, R 77.1%,
matched 1,655 (+8), extra 309 (-8), no pair lost (21 units changed; on `21-21-01` +7, on
`19-55-38` +11). The second
look can only be measured by a paid run. What plain code can say: it shows 79 of the 105 (b) lines
and 2 of the 8 (a) lines; if Knox adds half to three quarters of them, recall rises by about 40 to
60 lines (2 to 3 points, to about 79% to 80%), and precision moves by whatever else Knox adds from
the roughly 1,600 characters a document it is shown (unknown until a run). Lines in (f), (g) and
(h), 185 of the 365, are not reachable by the reader on today's key and scorer: with every (a) to
(e) line found, recall would be (1,647 + 180) / 2,147 = 85.1%, just over the gate, so the key
corrections (#3041, batches 1 and 2) matter as much as the reader from here.

Cost: the second look is one more Knox call a document on the conversation it already has (the
document, the passed list, about 450 tokens of lines). From the ledger's own token counts for this
run (34 one-call documents matched exactly: 6,288 tokens in, 3,866 out on average; $2 and $10 per
million), about $2.3 a run, plus about $0.2 for added fees sent back once and about $0.4 for Darwin
to check the added fees: a whole-key run from $12.02 to about $14.9 (range about $14.3 to $15.6).

## Darwin and Knox's extras (2026-11-30, branch db2/darwin-extras)
The step audit (#3062) on run `atlas-2026-11-30T23-03-30-248Z` says Darwin keeps 99.6% of the
fees that match the key and rejects none of Knox's 328 extras. Every extra was read against its
stored text (not the key) to ask whether it is a reader error Darwin could catch:

| Class (judged from the stored text) | Extras | Example |
|---|---|---|
| Real error: a service's monthly fee filed as an account's monthly maintenance | 1 | "Private ATM Monthly Maintenance $150.00/month" |
| Real fee at the right price and type, but its name is a fragment of a wrapped line | 4 | "per presentment ..$30.00", "opening ..$25.00", "(Series) $35.00", "Additional $3" |
| The same printed fee as a key line the scorer cannot pair (the key quotes only the price, or another printing) | 75 | key "$35.00" against reader "3" x 5" \| $35.00" |
| A different fee at the same price as a key line (the key leaves it out) | 41 | "Special Statement Cut Off Fee, monthly ..$12" beside "Duplicate Statement, monthly ..$12" |
| A printed fee with no key line (the key leaves it out) | 111 | "Return Mail ..$15", "Wire Transfer Return Fee ..$25.00 ea." |
| A business fee the key leaves out | 20 | "Non-Customer ATM Transactions \| $3.50" |
| A second fee on a line or row the key holds as one (two prices, two rows merged) | 17 | "$15.00 (online) $20.00 (in person or by phone)" |
| Scorer: the key line exists, the name test fails | 25 | "Incoming \| $ 15.00" under a wire heading |
| Type differs from the key, both defensible under the family list | 12 | "Return Statement \| $10.00": research_copy against the key's paper_statement |
| Unit differs from the key, price right | 6 | "Late Payment: $5.00/month" |
| The key's line is wrong or priced as varies | 16 | "Rushed Debit Card Request \| $30 \| $30" keyed as varies |

None of the classes asked about turned up: no wrong fee on a line, no condition read as a fee, no
limit or threshold read as a price, no price from a neighbouring cell and no duplicate of a kept
fee from a second document (each institution has one stored text on this run). So Darwin's 0% is
right for about 99% of these extras: they are correct fees the key leaves out or cannot pair,
the same finding as the whole-key review above. Precision on this key is now set mostly by the
key (#3041), not by Knox or Darwin.

What changed, for the classes that are real and for the ones asked about:
- Plain code, before the model: a flat price printed in its quote only as a threshold ("over
  $5,000", "falls below $600", "balance is $500 or less", "$1,500 minimum balance", "$2,000 daily
  limit") is `wrong_price` with no model call (`src/darwin/rules.ts`). Prices beside such words
  go to the model: "$15 minimum balance fee", "minimum of $10", "$10 or more pages".
- Plain code, after the model: a fee printed again in another document with the same type, price,
  name (digits kept, so box sizes differ) and product, and no clashing audience, is `twin`
  (`reprintsOf`, `src/fees/twins.ts`). A group never holds two rows of one document, and fees on
  the account itself are left out (each account prints its own "Maintenance Fee"). The row kept is
  the one whose quote prints the fee's whole name (a table row over a sentence), then the shorter
  quote, then document order.
- Prompt `darwin-prompt-8`: thresholds, the neighbouring cell of a two-fee row, a service's
  monthly fee is not monthly maintenance (disputed_type, or wrong_fee_type when no type fits), and
  a list of look-alikes that are fees of their own (a second price on the line, the business and
  consumer copies, a fee next to another at the same price, a free entry), with "never reject a
  fee for looking like another fee". A name fragment is not a rejection: the fee is right.

Effect without a model call (the plain rules on stored verdicts, scored on the practice key):
- This run: no threshold and no reprint fires. P 83.2%, R 78.8%, matched 1,691, extra 328 before
  and after; no matched fee rejected.
- Run `21-21-01` (Magellan's documents, several per institution): 11 reprints rejected, 10 of them
  extras. P 69.5% to 69.9%, R 60.6% to 60.5%, extra 560 to 550, matched 1,301 to 1,300. The one
  pair lost is the key recording one printed line twice ("Money Orders & TCFCU Checks $2.00" as
  both money order and cashier's check).
- All eight stored runs: the threshold rule fires on none of 10,754 Darwin verdicts or Knox
  records, so it is a guard for now.
What only a paid run can show: whether the prompt lines make the model reject a service fee filed
as monthly maintenance, and that it does not start rejecting the correct look-alikes.

## Deming's step audit: a loss funnel every cycle (2026-11-30, branch db2/step-audit)
Plain code, no model (`src/deming-audit/`, rules in `docs/audit.md`); Atlas runs it as the `audit`
stage after the score. It does by code what the cause tables above did by hand: every key line goes
to the first step that lost it (scope, key, Magellan, Rosetta, Knox's excerpt, Knox's read, Darwin,
Deming's pairing) and every extra to the step it came from. `audit.json` and `audit.md` go in the
run folder; the run record carries one number per step, and Atlas flags a step that drops by more
than 1 point since the last complete run that read the same kind of input (issue draft, not a
fail). The audit only reports: a failure in it is recorded and never changes the run's status or
blocks Hamilton. Scorer rule and keys unchanged. The audit is its own module with its own
1,500-line limit (James, 2026-11-30).

| Step number | 23-03-30 (stored texts) | 21-21-01 (Magellan's files) |
|---|---|---|
| Magellan fetch coverage | 100% (Magellan not run) | 86.1% |
| Rosetta text coverage | 97.7% | 95.4% |
| Knox excerpt coverage | 99.8% | 99.7% |
| Knox read recall | 92.5% | 87.3% |
| Quote check pass | 95.3% | 99.5% |
| Darwin: matching fees kept | 99.6% | 99.8% |
| Darwin: Knox's extras rejected | 0.0% | 1.2% |
| Scorer-limit losses | 37 | 34 |
| Out of scope (no family, loan material; a property of the key) | 178 | 178 |
| Key defects | 80 | 106 |

Out of scope is counted for every scored key line, matched or not, so it is the same on any run of
one key; an out-of-scope line leaves the funnel there and is in no later step's count.

Against the hand table of #3060 (run 22-09-37, the 365 lines in the families; the same 135
outside), automated / hand: (a) 4 / 8, (b) 135 / 108, (c) 0 / 0, (d) 41 / 61, (e) 1 / 3, (f) 40 /
51, (g) 95 / 97 (81 key defects and 14 loan lines), (h) 49 / 37. A Knox fee on the line counts as a
misreading (d) only when its name names the key line's fee (every word of the key's own name, and
no word beyond the families' own); otherwise the line is "nothing reported" (b), so the audit is
stricter than the hand count about what was a misreading. The hand table's lines are not
listed, so the differences cannot be matched line by line. Where they likely come from: the audit
names Knox's family, unit or price before the scorer whenever a fee on the line differs in one of
them ((f) down 11); a name and price on one page but far apart count as columns split ((h) up 12).
Today's picker rebuilds Knox's first message, so (a) is an estimate for a run read with an older one.

What it shows. Darwin keeps nearly every right fee but rejects almost none of Knox's extras (none
on 23-03-30, 1.2% on 21-21-01), so precision is decided by Knox. On the best run (23-03-30) the biggest step
loss is Knox's read, 138 lines: 56 were shown again in the second look and still not added, 25 more
were never reported. On Magellan's files, 259 lines are lost before any reading: 150 lines
from 6 institutions that refuse automated visitors, 109 lines from 7 institutions whose stored
documents do not print the line; 63 more sit only in scanned pages not yet read (Rosetta OCR, #3059).

## Knox reads only the pages with prices (2026-11-30, branch db2/fee-pages)
Cost, not accuracy: Atlas run `atlas-2026-12-01T04-30-45-134Z` spent $24.92 on Knox for 246
documents ($15.56 input, $9.36 output); 65 documents gave no fee ($5.86). Plain code, no model
(`src/knox/fee-pages.ts`, version `knox-fee-pages-2`; `-1` was the first detector, before it reused
the quote check's price reading, and one paid stored-text run used it): before the first message is built, a document
of 4,000 characters or more keeps only its priced lines, 3 lines with words above and 2 below, and the nearest
heading above; each gap is marked `[... N lines skipped ...]`. Page numbers and the OCR label stay.
A priced line is first whatever the quote check itself reads as a price (`figuresIn` and
`FREE_PHRASE`, exported from `src/fees/quote-check.ts`: dollars, cents, percents, free, included,
none...), so the two cannot drift; on top of that OCR's "S25.00", "dollars", "varies" or "at cost",
and a "-" or "N/A" cell. A document with no priced line is not read (`no printed prices; not read`,
zero cost, counted as `notReadNoPrices`); one with no readable page gets its own note and is not
counted there. Deming's audit rebuilds the first message by the run's `versions.knoxFeePages`
(whole text when `off` or missing) and says so when that version is not today's. The quote check, searches, the second look and Darwin still read the whole
text. Knox's report gives lines in and kept per document; prompt `knox-prompt-11` (first-message
wording only). The `--no-fee-pages` switch that turned it off for one comparison is gone
(2026-12-06): Knox always sees the fee pages.

Offline proof (`node scripts/fee-pages-proof.ts`, no model): key lines with a price printed in the
full text, still in the selected text: stored texts 1,972 of 1,973 (99.95%), Magellan files 1,645
of 1,646 (99.94%); the one lost line is a key quote with no price ("Business Select"). First-message
characters: stored texts 599,939 to 408,086 (32% cut), Magellan files 2,947,495 to 1,434,440 (51%
cut). 9 of 243 Magellan documents print no price (all gave 0 fees; $0.18 in that run). Spend saved
is not measured: only a paid run can show it, and whether recall holds.

## Free "No X fee" lines, and precision by source document (2026-12-01, branch db2/free-lines-split-precision)
From the offline end-to-end study (`e2e-study-2026-12-01.md` in the runs folder), two plain-code
changes, no model call.
- Quote check `quote-check-5`: a quote that is only a "No <X> Fee/Charge" cell, X naming the fee,
  plus at most one bare label of the same fee, with no price above zero, is a printed free price
  ("No Maintenance Fee", "Maintenance Fee: No maintenance fee"). Any other word anywhere (a
  condition, a footnote mark, a bracket) refuses it; rules in `docs/fee-record.md`. Of the 11 key
  lines run 06-33-21 lost to the free rule, the dropped Knox fees on 7 (all institution 458) now
  pass; the other 4 are run-on cells ("Bill Payment No monthly charge"), "No Cost" and "...underFree".
  Bare "no fee"/"no charge" is unchanged; held to the same rule it would drop 38 of 219 kept free
  fees on that run (P 67.4 to 67.9, R 66.7 to 66.0): James's call. Hamilton holds `quote-check-4`
  runs until re-checked (by design). `FREE_PHRASE` and Knox's fee pages are unchanged.
- Deming reports precision split by source document (`src/deming/by-source.ts`, docs/scoring.md):
  fees from the key's own document (by address, and by content: the file prints at least half the
  institution's key quotes) against fees from other documents. In `score.final.bySource`, the
  Deming stage counts and the step audit. Measurement only: headline score, gates and step numbers
  unchanged. Rescored offline on `atlas-2026-12-01T06-33-21-340Z`: headline P 67.4% R 66.7%; own
  document by address P 82.7% (R 49.1%), other documents P 49.6%; by content P 78.9% (R 60.9%),
  other P 33.3%. The 17-point end-to-end drop is mostly fees from documents the one-document key
  does not hold.

## Magellan reaches more fee schedules (2026-12-01, branch db2/magellan-coverage)
From the end-to-end study of 2026-12-01 (fetch coverage 84.4%; report in the runs folder,
`atlas/e2e-study-2026-12-01.md`). Plain code, no new model calls or budgets.
1. A refusal blocks an institution only when its home host refuses (`homeHosts`). Any other host,
   a subdomain included, is skipped on its own, never asked again, and listed for review. Texas
   Capital Bank (69) was blocked because `b-dev.` answered 403 to robots.txt. Ceiling about +0.7
   to +1.1 recall.
2. When no fee schedule is stored, a deeper same-site search (`deeper.ts`): up to 6 more site map
   files and 3 unopened pages, and links held in `data-href` or `onclick` everywhere; new fee
   document links go back to the model in the same conversation and turn budget. Targets 1390
   and 61, ceiling +1.4 to +3.1 recall.
3. Atlas takes files a person supplied for blocked institutions (`--supplied-files <dir>`, with a
   manifest of source address and date), labelled `person_supplied`, read and published with no
   special trust. Ceiling about +6.9 recall once the 6 blocked institutions' files are supplied.
Live check (polite fetcher, contact hello@feeinsight.com, a scripted stand-in for the model, so no
spend): 69 is no longer blocked (`b-dev.` and `b-stage.` skipped alone) and the deeper search
surfaced its "Personal-Banking-Fee-Schedule.pdf"; 1390's "Loan and Deposit Products" file on the
CRA page surfaced; 61's "Schedule of Fees" link was still not found (its forms page gave no
fee-document link; why is not yet known, possibly a script-built list, tier 3). The real model's choice and the score change wait on a paid run.
Not changed: noindex handling (needs James), the quote check, Deming.

## One source per institution (2026-12-06, branch db2/one-source-per-institution; replaced 2026-12-08 by schedules first, below)
James's decision of 2026-12-06: publish fees from one source per institution, "but not all
institutions have a fee schedule. some just have a fee web page". Hamilton's `main-source.ts`,
plain code after Darwin: the document that would publish the most fees today (held fees do not
count), then most kept fees, then more fee families, then Magellan's primary label, then the lower
id; never the practice key, never the format. The choice is made before Darwin's twin and reprint
rule, which then runs on what is kept, so a reprinted fee stays on the main source. Other
documents' kept fees are set aside as `not_main_source` and listed; held fees on a document that
would win once confirmed stay in `held.json` as `main_source_once_confirmed`, so a person is still
asked. `main-sources.json` ranks every candidate with its counts. `score.final` and the gates
score the main source's kept fees (holds not applied); `score.allSources` keeps the old score
beside it. Magellan's label now rides on each file and in `documents.json`. Free re-score of
`atlas-2026-12-01T08-04-24-666Z` (`scripts/main-source-rescore.ts`; saved `twin` verdicts read back
as kept, labels from Magellan's state today, holds at the run's start): all sources P 66.4% R 67.2%
C 90.3%; main source only P 78.4% R 61.6% C 90.3%; 56 institutions, 46 with more than one source;
508 fees set aside, 78 of them waiting in `held.json` (58 OCR, 20 incomplete audience; 408, 7346
and 8565 chose a smaller document whose fees publish); institutions with a published fee 56 either way. The first publish will need
James's approval of removals over the 10% limit (`approvals.json`).

## Waiting on James
- Check 20% of the sealed key (6 institutions) so it can be sealed. Done in a separate
  session with James supervising and confirming each line; never in a session that builds agents.
- Decide the scoring rule and practice-key fixes (#3041) before any sealed-key score.
- Access to the DB2 Supabase project: the connector here sees only DB1's project.
- Hamilton: whether `disputed_type` fees may publish (`HELD_FLAGS`; `incomplete_audience` publishes
  since 2026-12-07),
  whether a score drop (`barPassed` false) should block publishing, and the cutover itself.
- Freeze of DB1 (auto-merge, lanes, feature work): a change to the live system, so his call.

## Magellan searches again when its find method changes (2026-12-06)
The Dec 1 end-to-end run reused every saved search, because Magellan only went back after 90 days,
so #3066's better search (home-host blocking, the deeper search, the home site map) never ran.
Each search now stamps the institution with its find method (prompt and search code versions,
`magellan-prompt-2 magellan-find-2`). A run searches again, whatever the date, an institution
whose last search came up short (blocked, nothing found, or only partial sources) under a
different method. Found fee schedules stay on the 90-day rule. On the 62 practice institutions
that is 14 visited again: 10 real new searches (the 8 with partial sources, plus 69, blocked by
another host, and 1552, blocked by robots.txt) and 4 refused by their own home host (80, 1175,
7229, 7815), which stay blocked at once with no fetch, since a refusal is respected. The other 48
are left as they are. A search again that keeps less than before leaves the earlier sources current.

## First full run on one source, and the 273 extras (2026-12-07, branch db2/key-corrections-batch-3)
Run `atlas-2026-12-06T19-51-56-606Z` (main f730311dc, $30.44) scored on the main source only: P 78.3%
R 60.6% C 91.9% on the old key; with batches 1 and 2 applied (#3067, merged befe7e09f) P 83.3%
R 63.6%. Gates still fail; Hamilton did not publish. Three independent reviewers checked each of
the 273 extras against its source: 106 real fees the key lacks, 57 real fees from a newer or other
document than the key used, about 30 correct fees the scorer cannot pair because the key's quote
is only a price, about 35 with a wrong name, family or unit, 23 read twice, 10 not fees, 8 unsure.
So most of the precision gap is the key, not the reader. A scorer pass that paired on family and
price alone was tried and dropped: it would pair different fees ("Overdraft Paid Daily" with
"Overdraft Item Returned"), and `docs/scoring.md` already says a price-only key quote is fixed in
the key. Batch 3 (`docs/practice-key-corrections-3.md`) proposes 59 of the missing lines, the ones
the tool can check against the key's stored texts; undecided, for James. Accepting all moves P to
86.8% and R to 64.5%. Recall is the larger gap: 605 fees set aside as not the main source, 135
waiting in `held.json`, the four blocked home hosts, and the key's own older documents.

## The practice key rebuilt from current documents (2026-12-07)
James: "yes rebuild" the practice key, then "agree" to the spot-check, and "resolve the issues the
way an intelligent web site builder and expert data guru would". Six key builders (Claude, never
the reader's output or the old key) transcribed each institution's main current fee document from
`current-texts.json` (Rosetta's text of Magellan's files). A seventh redid Brazos. 33 gaps an
independent extras review confirmed in the key's own documents were added. An independent second
check of the 6 random spot-check banks found 1 error in 195 lines (fixed); James agreed. Key lines
may now carry `family` with the printed name (#3076). Two rules decided for #3041 and applied to
key and Knox (knox-prompt-12): a fee at one price and unit for both personal and business is one
line, audience "both"; a number of free uses of a priced fee is that fee's condition. Today's run
(atlas-2026-12-07T14-32-58-455Z) against the rebuilt key, before the two rules: P 91.2% R 84.5%
C 98.3%. Ameris (80) and Liberty (1175) still need their PDFs saved by hand.

## Oregon state audit (2026-12-07 to 08; design `docs/state-audit-design.md`, #3084)
James: narrow to one state, make it completely true, then sell there. Texas (928 institutions) was
dropped for cost; Oregon first. Cap and pause raised to $500 for Oregon's two baseline runs (#3084), then to $550 on 2026-12-08 so run 2 reads all 752 documents (#3098), then to $620 on 2026-12-10 for run 3 (#3102).
No institution is left out (Frost and Space Coast exclusion lifted). The audit checks every
pipeline step's output against something that step did not make, then the final data.

- **Step 0, done:** `state-audits/or/universe.json` (Hoovie's first piece, #3085): 33 banks with an
  Oregon branch (FDIC BankFind, 2026-12-08) and 60 credit unions (NCUA call report, June 2026).
  Ids: FDIC cert; NCUA charter + 10,000,000 (not DB1 ids). Person corrections with source in
  `state-audits/or/corrections.json` (#3089): Zions -> tcboregon.com (unconfirmed); OPC FCU and
  Radio Cab CU not covered (no website); Davidson Trust not covered (trust, out of scope).
  Still to do: the Deming scoring session marks which institutions are in the sealed key.
- **Step 1, fetch:** run folder `~/code/active/feeinsight-db2-runs/oregon/` (institutions.json,
  magellan/, magellan-run-*.log). Run 1 ($2.63): 66 of 93 with documents (317: 115 PDF, 202 pages;
  38 with a real fee schedule as main source), 18 blocked, 4 down, 2 none found. Fixes from it
  (#3088): 429 is busy; a 401/403 on robots.txt means no rules (RFC 9309, James 2026-12-08), the
  page decides. Run 2 (after #3088, #3089; $1.47): 68 of 93 with documents (372: 120 PDF, 252
  pages; 38 with a fee schedule as main source), but Zions' only one is a CRA page, so 67 really.
  Gaps (22 + Zions): 17 blocked (Bank of Eastern Oregon, Columbia Bank, KeyBank, Inroads, South
  Coast ILWU, Castparts, Sunset, Ironworkers, Machinists-Boilermakers, Northwest Adventist, OE
  Federal, Gateway, MAPS, Valley, Oregon State, 44 North, Teamsters #37); 4 busy (BMO, PenFed,
  First Tech: robots.txt timed out; Columbia Community); 1 none found (Umatilla: its menu links
  were not offered as numbered links). None of run 1's 11 robots-only sites became readable: 6
  got past robots.txt and then the home page answered 403; OE Federal, MAPS and Valley serve a
  bot challenge on robots.txt; Castparts and Sunset were not asked again (below).
  Defects found in run 2: `refusedHosts` keeps refusals made under the old rules
  (castpartsfcu.org, sunsetcu.com, cdn.prod.website-files.com for Willamette Valley Bank, and
  columbiacu.org's 429), because `standingRefusal` does not re-check an entry against today's
  rules; and the run-wide `fetcher.refusedHosts` records a refusal against whichever institution
  is running at the time (www.castpartsfcu.org, www.sspfcu.com under Teamsters #37). Zions:
  tcboregon.com redirects to tcbnw.com, which returns an Incapsula block page with no links.
  The other coverage session (desktop-d0, 2026-12-08) took the gaps from here.
  Findings for the step-by-step report: Zions' FDIC address is the holding company (a CRA page
  was stored; run 2 found nothing at tcboregon.com, not yet looked at); Bank of America stored
  only product pages, missing its fee schedule.
- **Supplied (2026-12-08):** run 3 (#3093; $1.4) recovered none. At James's request Claude in
  Chrome opened every gap site in his own browser and saved 28 files for 19 institutions to
  `oregon/supplied/` (manifest with source address and date; `loadSuppliedFiles` reads all 28,
  0 failures, 4 flagged because the source is the institution's newer domain: Sunset ->
  sunsetcu.com, Zions -> tcbnw.com, where it trades as The Commerce Bank Northwest). Saved: Columbia
  Bank, KeyBank (page), Inroads, South Coast ILWU (2022 file), Castparts, Sunset, Machinists-
  Boilermakers (page), Gateway (2023), MAPS (page, effective 2026-12-01), Valley (2023), Oregon
  State (page), 44 North, Teamsters #37 (rates page: card fees and CD penalties only), Zions, BMO
  (3 product disclosures), PenFed, First Tech, Columbia Community, Umatilla (schedule is an image).
  Publish no fee document: Bank of Eastern Oregon, Northwest Adventist, OE Federal, Ironworkers
  USA ("not covered" unless a person gets one by phone). Policy and method: DECISIONS 2026-12-08,
  `docs/project/findings/2026-12-08-blocked-sites-readable-in-a-browser.md`.
- **First full run (2026-12-08, `atlas-2026-12-08T06-21-34-660Z`, $40.39):** gates failed.
  Final precision 94.5%, recall 57.3%, coverage 95.3%; all sources 84.6% / 72.6%. The one-source
  rule set aside 800 kept fees: 65 of 82 institutions have fees on more than one document
  (business schedules, a second consumer schedule or page, product pages, rate sheets, other
  supplied files), and the rule chose by fee count where Magellan had no primary (Consolidated
  Community: a rate sheet; Red Canoe: the business schedule).
- **Schedules first (2026-12-08, James; branch feat/db2-schedule-sources):** Magellan looks for
  every fee source and labels one primary per audience (consumer and business schedule, or one
  combined); Hamilton publishes from the schedules, or from every page when there is none, chosen
  from labels alone; the final score uses the key cut to the same documents; supplied files take a
  `contentKind`. Re-scored on the run above with its old labels (`scripts/schedules-rescore.ts`):
  final precision 91.1%, recall 76.3%, coverage 89.5% on the key as of 2026-12-08 evening (coverage falls where the old primary was
  not a fee schedule; the relabelling run fixes the labels). Decision in DECISIONS 2026-12-08.
- **Next:** Magellan run under the new method (re-finds and relabels all 90, about $1); label the
  supplied manifest; Atlas run 2 and its scores; a real browser for pages built by scripts
  (`js_page`, tier 3, not built: 15 Oregon files); Hoovie corrections for Sunset's and Zions'
  current domains; Magellan: embedded viewers, image schedules, nameless download links,
  unnumbered menu links, rebranded home domains (finding 2026-12-08); the step audit accepts
  `state` keys (not yet built).
- **Open for James:** key as publish gate or not (design decision 1); how many institutions a
  person confirms (decision 2); median tolerance.
- **Parked (outreach):** James, 2026-12-08: once production ready, a campaign to institutions
  without a fetchable schedule: submit your fee schedule PDF, get a free report and 7 days' access.
