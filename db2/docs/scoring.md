# How DB2 is scored

Deming owns the score. The scorer is plain code in `src/deming/score.ts`, with no model in it, and
it is the only scorer. It compares the fees a reader produced with the sealed answer key, one
institution at a time.

## The two numbers
- **Precision**: of the fees the reader produced, the share that are in the key with the same price.
- **Recall**: of the priced fees in the key, the share the reader found with the same price.

Each number is reported with a 95% range (Wilson interval), so a small key cannot pass for a
precise one. Cutover needs 97% precision and 85% recall, and a result clearly better than today's
live fees scored on the same key.

## Coverage
The third number: of the key's institutions, the share for which the reader produced any fee at
all. It shows a reader that is precise only because it skips hard institutions.

## The command
```
npm run score -- --key <key.json> --fees <fees.json> [--by-institution]
```
The fees file is a JSON list of fee lines (`FeeLine` in `src/deming/score.ts`), or a list of
`{ family, record }` as Knox's records and Darwin's verdicts are written (only kept fees count). It prints
precision, recall and coverage with their 95% ranges, and whether each clears the gate. A number
passes cleanly only when its whole range is above the gate.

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
     cycle and a month are one unit; a unit of "other" or none is not stated.
2. **Same price** (the same kind of price and the same numbers to the cent). The pair is the same
   fee when either
   - the descriptions are alike: their fee names, or their quotes, are at least 60% alike; or
   - one line's fee name sits in the other line's quote: every word of the name, up to its first
     note (a bracket, colon, comma, bar or spaced dash), appears in the quote. This needs both
     families stated and equal, and the two products (when both name one) to share a word.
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

Likeness is twice the number of shared words, divided by the words in both. Dollar amounts,
percentages and words that say nothing about which fee it is ("fee", "charge", "per", "the" and the
like) are left out; a footnote number stuck to a word is dropped ("Fee6" is "fee") and a plural is
read as its singular. So "NSF fee" is still not the same fee as "Safe deposit box NSF fee": a short
name inside a longer, different one is not alike, and the fee-name test does not apply because
"safe deposit box NSF" is not one of the families. If both name a product and the product names
share no word, the likeness is halved.

**Families.** A reader fee's family is its `family` field (Knox's and Darwin's files carry it; Atlas
writes it into `knox-fees.json` and `darwin-fees.json`; `npm run score` also takes Knox's records or
Darwin's verdicts). A key line copied from DB1 names its family as its fee name; Deming groups DB1's
names into the reader's families (`FAMILY_OF` in `score.ts`): overdraft, continuous od and od
protection transfer are overdraft; nsf is NSF; monthly maintenance and minimum balance are monthly
maintenance. A name outside that list has no known family, so only the likeness test applies to it.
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
- A different stated unit never matches.
- A line with no family, a name made only of filler words, or a name that is only a family name
  gets no fee-name test.
- A key quote that holds only the price, with no fee words, cannot be matched by the fee-name test;
  that is a key defect and is fixed in the key (`docs/practice-key-corrections.md`), not in the rule.

**Known limits.**
- The families are coarse: within overdraft, an overdraft-transfer key line can pair by name with
  the reader's overdraft fee at the same price and unit when the reader missed the transfer row and
  the key's quote holds the overdraft fee's name. When the reader has both rows, the one-to-one
  pairing gives the key line to the transfer row, which is more alike (pinned by a test in
  `match-rule.test.ts`).
- On the practice key the product and unit guards seldom act: every DB1 key line has no product,
  and 162 of its 349 three-family lines have unit "other" (not stated). They act fully only on a key
  that records products and units, as the sealed key is meant to.
- Knox files a fee whose family the model left out or misspelled as overdraft (`src/knox/read.ts`),
  and its output does not say so. Such a fee is scored as overdraft, fee-name test included. Deming
  cannot tell these apart until Knox marks them; that is a Knox change.
- Twin business and consumer rows are not decided here (#3041).

## What counts as what
| Case | Precision | Recall |
|---|---|---|
| Same fee, same price | counts for | counts for |
| Same fee, different price | counts against | counts against |
| Reader fee with no key line (a duplicate lands here) | counts against | no effect |
| Key line the reader did not find | no effect | counts against |

- Same price means the same kind of price (flat, rate, range, free) and the same numbers to the
  cent. A flat fee read as a range is a different price.
- Key lines with no stated amount ("varies", "at cost", penalties stated in days of interest) are
  not scored for recall. A reader fee is always counted, whatever its kind.
- On pairs that match, the scorer also counts consumer-against-business mix-ups and unit
  differences. These are reported beside the two numbers. The target for mix-ups is zero.
- Category is not scored yet. It joins the score when the fee record format (piece 12) fixes the
  category list.

## What the scorer never does
- It never reads reader code or prompts, and reader code never reads the `sealed` schema.
- It has no switches and no per-bank rules. A rule change here is a change to this page and the
  tests in `src/deming/score.test.ts` in the same pull request.
