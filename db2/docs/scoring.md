# How DB2 is scored

Deming owns the score. The scorer is plain code in `src/deming/score.ts`, with no model in it, and
it is the only scorer. It compares the fees a reader produced with the sealed answer key, one
institution at a time.

## The two numbers
- **Precision**: of the fees the reader produced, the share that are in the key with the same price.
  A fee that is the same printed line as a key line with no scorable price, and whose own price
  is one the key cannot score, is left out (see "What counts as what" below). Beside it the scorer
  prints the worst case: precision with every left-out fee counted as an error.
- **Recall**: of the priced fees in the key, the share the reader found with the same price.

Each number is reported with a 95% range (Wilson interval), so a small key cannot pass for a
precise one. Cutover needs 97% precision and 85% recall, and a result clearly better than today's
live fees scored on the same key.

## Coverage
The third number: of the key's institutions, the share for which the reader produced any fee at
all. It shows a reader that is precise only because it skips hard institutions.

## The command
```
npm run score -- --key <key.json> --fees <fees.json> [--by-institution] [--list-unscored]
```
The fees file is a JSON list of fee lines (`FeeLine` in `src/deming/score.ts`), or a list of
`{ family, record }` as Knox's records and Darwin's verdicts are written (only kept fees count). It prints
precision, recall and coverage with their 95% ranges, and whether each clears the gate. A number
passes cleanly only when its whole range is above the gate. It also prints how many fees were judged
against a key line with no scorable price, and the worst-case precision with every one of them
counted as an error; `--list-unscored` lists each with its key line. Atlas's score summary and run
log carry the same two numbers.

## How a reader fee is paired with a key line
The principle (#3041, decided before any sealed-key score): a reader fee and a key line are the
same fee when the facts that define a fee agree (institution, family, price and unit) and the
words show it is the same line of the document. Word likeness is evidence that it is the same
line; it is not the definition of a fee. So a key quote that runs on into the next table cell
no longer hides a right answer, and no looser wording can make a wrong answer count.

1. **Never paired, whatever the words say:**
   - a different institution;
   - a different **known** family (overdraft, NSF, monthly maintenance): both sides state one and
     they differ;
   - a different unit, when both sides state one (per item against per day, say). A statement
     cycle and a month are one unit; a unit of "other" or none is not stated. A unit difference is only a
     reading of one printed fee, not two fees, when both lines quote the same words and either
     both are free (no charge is no charge in any period) or the key's family, agreed by the
     reader, is charged once to an account (early closure, IRA closing or transfer, dormant or
     escheat) and the units are per item and one time. Any other unit difference never pairs.
2. **Same price** (the same kind of price and the same numbers to the cent). The pair is the same
   fee when either
   - the descriptions are alike: their fee names, or their quotes, are at least 60% alike; or
   - one line's fee name sits in the other line's quote: every word of the name, up to its first
     note (a bracket, colon, comma, bar or spaced dash), appears in the quote. This needs both
     families stated and equal, the two products (when both name one) to share a word, and a name
     that singles the fee out: at least two words beyond filler and the family's own words
     ("Return Item", "Overdraft Privilege"), or quotes at least 40% alike behind a shorter name
     ("low balance fee" against "A low balance fee of $6.95 will be imposed ..."). A one-word name
     such as "Club Fee" that only happens to sit in a long quote for another fee does not pass; or
   - the reader's fee name is generic (only its family's words and filler: "NSF Fee", "Maintenance
     Fee", "Stop Payment") and the two quotes are the same printed line (below). This also needs
     both families stated and equal and the products not different.
3. **Different price.** The pair is a wrong price only when the descriptions are alike (60%). The
   fee-name test never pairs a different price: a different price is never a match.
4. **One to one, closest first.** Each key line pairs with at most one reader fee and the other
   way round. Same-price pairs are made first, then wrong-price pairs; within each, the most alike
   pair first, ties in key then reader order (`pairUp` in `score.ts`). The scorer never trades a
   close pair for two looser ones to raise the count: with key lines "Overdraft Item Paid $30" and
   "Overdraft Item Returned $30" and reader fees "Overdraft Item Paid" and "Overdraft Paid Daily",
   the identical pair is made and the other two stay apart. Closest-first pairing also keeps a line
   that rule 1 kept from its counterpart from being paired with a near-alike line whenever that
   near-alike line has its own closer partner: four free lines "Non-sufficient Funds Fee – Item
   Paid / Returned" and "Overdraft Fee – Item Paid / Returned", filed one way by the key and the
   other by the reader, score 2 matched, 2 missed and 2 extra (a test pins this). There is no
   separate guard beyond that; the pairs added on the three practice runs were all checked by hand
   to be the same fee.

**Same printed line.** One quote sits inside the other: its words, in order, appear in the other
quote starting where a cell or row of it starts (the start of the quote, or after a bar, line
break, tab, semicolon, colon, run of leader dots, bullet or spaced dash). For a reader name whose
every word beyond its family's own words is in the key line's name, a row of a two-column
table read across also starts right after a price of the other column ("... $100.00 4x2 $50.00":
"4x2 $50.00" starts after "$100.00"); a quote that starts after a word still does not. Words are compared in one
form: lower case, apostrophes dropped, amounts as printed (`src/deming/same-line.ts`). The quote
that sits inside must also hold every word of the reader's fee name, so a key quote that is only
the price ("$30.00") proves nothing. A quote that is only a family label (a DB1 live fee with no
name, named from its fee key) was never printed and proves nothing. So "NSF Fee | $30.00" is the
same line as "NSF Fee | $30.00 per item ... | Stop Payment | $25"; "Overdraft Fee $30" is not the
same line as "Extended Overdraft Fee $30", because it starts inside another fee's name.

Likeness is twice the number of shared words, divided by the words in both. Fee names are compared
only when neither is a family label: a DB1 key line's name ("nsf") is its family, so otherwise every
reader fee called "NSF Fee" would be 100% alike every NSF key line at the same price. Dollar amounts,
percentages and words that say nothing about which fee it is ("fee", "charge", "per", "the" and the
like) are left out; a footnote number stuck to a word is dropped ("Fee6" is "fee"), two words
a document's text glued together are split ("KeyMarket Rate" is "key market rate"; "eChecking"
stays one word) and a plural is read as its singular.
So "NSF fee" is still not the same fee as "Safe deposit box NSF fee": a short name inside a longer,
different one is not alike, and the fee-name test does not apply because "safe deposit box NSF" is
not one of the families. If both name a product and the product names share no word, the likeness is
halved.

**Families.** The families are the shared list in `src/fees/families.ts` (23 of them; Knox reads
and Darwin checks the same list). A reader fee's family is its `family` field (Knox's and Darwin's
files carry it; Atlas writes it into `knox-fees.json` and `darwin-fees.json`; `npm run score` also
takes Knox's records or Darwin's verdicts). A key line copied from DB1 names its family by DB1's
key name, mapped by `familyOfKeyName` (`KEY_NAMES_BY_FAMILY` in `narrow.ts`): "overdraft" and
"continuous od" are overdraft, "od protection transfer" is od_transfer, "minimum balance" is
minimum_balance, and so on. A key line may instead carry its own `family` field, with `feeName`
the name the document prints ("Courtesy Pay" as overdraft): the field wins (`keyLineFamily` in
`narrow.ts`), and narrowing and the step audit use it too. A name in no family has no known
family, so only the likeness test applies to it. Runs read before the 23 families (Knox prompt 5 and earlier) filed overdraft
transfers under overdraft and minimum-balance fees under monthly maintenance, so they lose those
matches when scored against the shared list.
A name that is only a family name ("nsf", "monthly maintenance") is not a printed fee name, so it
never passes the fee-name test, on either side: not a DB1 key line's name, and not a DB1 live fee's
name when DB1 had no name and `src/copy/db1.ts` made one from the fee key. So for the practice key
the test looks for the reader's name in the key's quote. DB1's live fees carry their fee key as their
family, so the DB1 baseline is scored by exactly the same rule.

**Which family is the reader's answer.** The family Knox gave the fee. When Darwin keeps a fee as
`disputed_type` and suggests another family, the suggestion is not used for the score: Darwin checks
fees, it does not re-file them, and a score must not depend on which of two agents' answers is picked
after the fact. If Knox's family is wrong, the fee is wrong.

`npm run score` warns when no fee in the file carries a family (the family rule and the fee-name test
then cannot apply). Atlas writes the family into its fee files. Darwin's own command (`src/darwin/cli.ts`)
still writes fee lines without it; score its `<out>.verdicts.json` instead.

**What this rule can no longer do (the guard against a looser rule inflating precision):**
- A different price never matches, however alike the words.
- A different known family never matches, even on the same quote, and a line kept from its
  counterpart that way is not paired with a near-alike line instead (rule 4). A fee filed under
  the wrong family is wrong; the old rule could pair an overdraft fee with an NSF key line at the
  same price.
- A different stated unit never matches (except rule 1's same-words cases: free lines, and per item
  against one time for a fee charged once to an account).
- A line with no family, a name made only of filler words, or a name that is only a family name
  gets no fee-name test. A generic name pairs only when the quotes are the same printed line (from
  the start of a cell), and a quote that starts inside another fee's name is not.
- Open (2026-12-08): the older fee-name test pairs a two-word name found anywhere in a run-on key
  quote at the same price and family, so "Domestic Outgoing" pairs with a key line "Domestic
  Incoming Wire" whose quote runs on into the outgoing row. Not changed yet.
- Same-line-2 (2026-12-08): besides a generic name, a fragment name cut from a two-column row
  ("4x2", "Overnight") pairs on the same printed line at the same price and family when every word
  of it beyond the family's own is in the key line's name. A fragment of a different fee at the
  same price ("Returned" beside "Paid", "Outgoing" beside "Incoming", "Business" beside "Consumer",
  "5x5" beside "3x5") holds a word the key's name lacks and stays an extra (`sameLineFragment` in `score.ts`).
- A fee judged against a key line with no scorable price is never a match and never adds to
  recall; it only leaves the precision count.
- A key quote that holds only the price, with no fee words, cannot be matched by the fee-name test;
  that is a key defect and is fixed in the key (`docs/practice-key-corrections.md`), not in the rule.

**Known limits.**
- Fixed (#3041 follow-up, branch `db2/scorer-limits`): a reader fee with a generic name ("NSF Fee")
  used to be an extra even when its quote was the key line's quote, because its name does not single
  the fee out and a key quote that runs on is under 40% alike. It now pairs when the quotes are the
  same printed line. On the latest whole-key run this adds 14 pairs (#3055 lists them).
- Fixed (same branch): a reader fee on a key line with no scorable price used to count as an
  extra even when the key could not have scored its price either. It is now left out of precision
  and listed separately when the reader also says varies, or when it is a percent fee whose
  percentage is printed in the key's own quote (86 fees on the latest whole-key run). It still does
  not count as a match. A flat, free or range price facing a varies key line stays an extra, even
  when the reader is right and the key is wrong (a printed price recorded as varies); those are
  fixed in the key, not here.
- A key quote that runs on from the row before can take the fee printed on that row. Key line for
  the Extended Overdraft Fee, quote "Overdraft Fee | $30 | Extended Overdraft Fee ... | $30": a
  reader fee "Overdraft Fee $30" sits at the start of it, so the generic name pairs with it at the
  same price. Pinned by a test in `scorer-limits.test.ts`. Cutting run-on quotes in the key fixes it.
- Same printed line cannot tell two rows apart when the document prints identical words twice
  (a "Domestic ... $20" row under both an outgoing and an incoming heading). Closest-first pairing
  and the family and price rules still apply.
- Same price first plus the fee-name test can turn a misread price into a match with a different
  fee. When a key line's quote runs on into the next row ("NSF Fee | $30 ... | Returned Item |
  $25") and the reader misreads Returned Item as $30, the misread fee matches the NSF line by name
  at $30; the old rule called it a wrong price on the Returned Item line. The misread fee then
  counts for precision instead of against it, and the NSF line for recall although the reader may
  never have read it. This can inflate both numbers. Pinned by a test in `match-rule.test.ts`. The key corrections that cut
  run-on quotes reduce it.
- An overdraft fee and an overdraft transfer are different families, so they never pair (pinned by
  a test).
- On the practice key the product and unit guards seldom act: every DB1 key line has no product,
  and 162 of its 349 three-family lines have unit "other" (not stated). They act fully only on a key
  that records products and units, as the sealed key is meant to.
- Runs from Knox prompt 5 and earlier could file a fee with a missing or misspelled family as
  overdraft without saying so. Knox now sends such a fee back (#3052), so new runs do not have this.
- Twin business and consumer rows (#3041), decided by James on 2026-12-07: the same fee at the
  same price and unit printed for both is one line with audience "both", in the key and from Knox.
  A number of free uses of a priced fee ("first 3 free") is that fee's condition, not a line.

## One fee per institution in the final score
The final score cuts the key to the documents an institution publishes from (`src/deming/scope.ts`).
It then counts a fee once per institution: a key line that repeats a line of another of the
institution's documents is folded into the first. Repeats have the same type and price, and the same
quote or the same name and product. The run record counts them in
`publishSources.keyRepeatsFolded`. This is the same test Knox uses to keep a fee once
(`src/knox/read.ts` `dedupe`), and Hamilton publishes the fee once. Without it, a stop payment fee
printed in both the consumer and the business schedule was two key lines against one published fee,
so it always counted one miss. Two lines of one document (a consumer and a business column at
different prices, say) stay as the key has them. The key file itself still records the fee once per
document. Decided 2026-12-10; James delegated the product call.

The type is the one the scorer reads (a key line with no `family` takes it from its name), and the
line on the lowest document id stays. Key lines carry no rate minimum or maximum, so two rate lines
that differ only there would fold.

On Oregon run 2 (`atlas-2026-12-08T16-28-27-091Z`) against `oregon/key/oregon-key.json` (2026-12-08),
the final score moved from P 85.2 / R 73.2 to P 84.0 / R 81.3 (`scripts/schedules-rescore.ts`), with
299 repeats folded. Precision drops because fees the run published twice, under different wording,
no longer each find a key line of their own.

## What counts as what
| Case | Precision | Recall |
|---|---|---|
| Same fee, same price | counts for | counts for |
| Same fee, different price | counts against | counts against |
| Reader fee with no key line (a duplicate lands here) | counts against | no effect |
| Reader fee that is the same printed line as a key line with no scorable price | left out | no effect |
| Key line the reader did not find | no effect | counts against |

- Same price means the same kind of price (flat, rate, range, free) and the same numbers to the
  cent. A flat fee read as a range is a different price.
- Key lines with no stated amount ("varies", "at cost", penalties stated in days of interest) are
  not scored for recall. A reader fee is counted, whatever its kind, unless it is the same printed
  line as one of those key lines (same institution and family, no clash of stated unit or product,
  and the quotes are the same printed line or the fee-name test passes) **and** the key cannot score
  its kind of price: the reader also says varies, or it is a percent fee whose percentage (".2%"
  included) is printed in the key line's own quote. A key quote that stops at the fee name does
  not qualify. Then it is neither a match nor an extra: it is left out of precision and listed.
  Any flat, free or range price facing a varies key line stays an extra: the key cannot confirm it. Only a fee left unpaired by the scored key
  lines can be judged this way, one fee per key line, the most alike first; a second copy stays an
  extra.
- DB1's live fees (the baseline, `db1LiveFees`) go through exactly the same code. Two differences
  follow from DB1's data, not from the rule. DB1 stores no quote, so a DB1 fee's quote is its name
  with no price: the same-line test can only find that name inside a key quote, never a price, and
  it can only add pairs, so it can only raise DB1's numbers. DB1's live fees are always flat or
  free, so none is ever left out on an unscored key line.
- On pairs that match, the scorer also counts consumer-against-business mix-ups and unit
  differences. These are reported beside the two numbers. The target for mix-ups is zero.
- Category is not scored yet. It joins the score when the fee record format (piece 12) fixes the
  category list.

## Precision by source document (measurement only)
The practice key was recorded from one document per institution, so a fee read from any other
document (a product page, a newer schedule, a disclosure booklet) has no key line to match even
when it is a real fee. Deming reports the score split by where each final fee came from
(`src/deming/by-source.ts`), in the run record (`score.final.bySource`), in the Deming stage's
counts (`ownDocumentFees`, `otherDocumentFees`) and in the step audit (`bySource` in audit.json, a
table in audit.md). Two readings of "the key's own document":
- **URL**: the document's address is the key's source address for that institution (scheme,
  `www.`, fragment and end slash ignored; the host and path in lower case; the query is kept as
  written, its keys sorted, except cache-busting and tracking keys: `utm_*`, `cb`, `sfvrsn`, and
  `v`, `ver`, `t` when the value is a version, timestamp or hash), or it is the key's own stored text
  (same text id; a stored file's id is never in a stored text's range).
- **Content**: a URL match, or the document prints at least half of the institution's key quotes
  (the audit's `locate`, whole or with its cells side by side, in a readable page): the same
  schedule at a new address or in a newer version.

Under each reading the final fees from own documents are scored alone against the whole key, then
the fees from other documents alone. It is a measurement only: the headline precision and recall,
the gates, `barPassed` and the step numbers are unchanged, and the split is never compared from run
to run. On `atlas-2026-12-01T06-33-21-340Z` (Magellan's files): headline P 67.4%, R 66.7%; URL
reading, own documents P 82.7% (R 49.1%, 1,326 fees), other documents P 49.6% (872 fees); content
reading, own P 78.9% (R 60.9%, 1,724 fees), other P 33.3% (474 fees). Own plus other is every
scored fee (2,198) under both readings.

## What the scorer never does
- It never reads reader code or prompts, and reader code never reads the `sealed` schema.
- It has no switches and no per-bank rules. A rule change here is a change to this page and the
  tests in `src/deming/score.test.ts` in the same pull request.
