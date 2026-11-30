# Practice-key corrections (#3041)

DB1's practice key (`db1-practice-confirmed`, the 62 institutions a person confirmed in DB1) has
lines that the stored text contradicts. A reader that reads the text right is then scored wrong.
This page lists each proposed correction with the key line as it is, the stored text's own words,
and the fix. **Nothing here is applied until James accepts it, line by line.** The sealed key is
never touched: the tool refuses any key that is not a practice (`dev`) key.

A second batch (K0012 to K0163) is in `docs/practice-key-corrections-2.md`. Its entries are in the
same JSON file, so both batches apply in one run. That page gives a `jq` line to accept a whole
category at once. Accepting by category still needs a named person: the line sets `"decidedBy"` to
`"James Gilmore"` on every entry it accepts, and the tool refuses any accepted entry without a name
on `ACCEPTERS`. A model never runs it on James's behalf.

## How to accept
1. In `docs/practice-key-corrections.json`, set a correction's `"decision"` to `"accept"` (or
   `"reject"`) and `"decidedBy"` to `"James Gilmore"`. Only names on `ACCEPTERS` in
   `src/deming/key-corrections.ts` can accept; a model never can.
2. Run, on the full practice key and then on the narrowed one (or narrow again afterwards):
   ```
   npm run key:correct -- --key <practice-key.json> --corrections docs/practice-key-corrections.json \
     --texts <db1-practice-texts.json> --out <practice-key.corrected.json>
   ```
   The input key is left as it is. The key must be the one the file names (`forKey`) or that key
   narrowed. Each accepted correction must find exactly one line, of the institution and text the
   correction names; its evidence must be at least 12 characters of the text's words (not a price
   alone) and be in the stored text; and the corrected line must not fail the quote check in any way
   the old line did not. On any problem nothing is written. A correction whose line is not in a narrowed
   key is listed, not an error.
3. Score against the new file. Each changed line records who accepted which correction.

## The corrections
Evidence is copied exactly from the stored text (`db1-practice-texts.json`); `\n` is a line break.
Institutions are named by DB1 id only.

### Prices the text contradicts (3)
| Id | Institution, text | Key line now | Stored text says | Proposed fix |
|---|---|---|---|---|
| K0001 | 7288, text 87 | overdraft, $28: "Courtesy Pay Coverage on Overdraft2 \| $28" | "Courtesy Pay Coverage on Overdraft2 \| $25" | $25, quote as printed |
| K0002 | 7288, text 87 | nsf, $28: "Returned Item3 (debit, draft, EFT) \| $28" | "Returned Item3 (debit, draft, EFT) \| $25" | $25, quote as printed |
| K0003 | 8594, text 114 | monthly maintenance, $5: "Monthly Service Charge No fee \| Paper statement monthly service $5.00 per month" | "Monthly Service Charge No fee \| Paper statement monthly service $5.00 per month" | free, quote "Monthly Service Charge No fee". The $5.00 is a paper statement fee, a different fee. |

"$28" appears nowhere on either 7288 line; every reader run has read $25 there.

### Missing second price (2)
| Id | Institution, text | Key now | Stored text says | Proposed fix |
|---|---|---|---|---|
| K0004 | 69, text 6 | only the $0 price of "Monthly service charge \| $0 \| $0/$25" | "Features \| capital interest checking \| Premier checking\n\nMonthly service charge \| $0 \| $0/$25" | add monthly maintenance $25, product "Premier checking" |
| K0005 | 69, text 6 | only the $0 price of "Monthly service charge \| $0 \| $0/$251" | "Features \| Money Market \| Premier Money Market\n\nMonthly service charge \| $0 \| $0/$251" | add monthly maintenance $25, product "Premier Money Market" (the "1" is a footnote mark, so the quote ends at "$25") |

A "$0/$25" cell is two prices (Knox's rule, casebook C0001). The key kept the $0 and dropped the $25.

### Quotes that name no fee (6, no price change)
The fee-name test in `docs/scoring.md` cannot work on a key quote that holds only the price. The
fix extends the quote to the fee's name as printed; the price and family stay as they are.

| Id | Institution, text | Key line now | Proposed quote (exact text) |
|---|---|---|---|
| K0006 | 7723, text 96 | nsf, $30: "$30.00" | "NSF/Courtesy Pay Per Item\n\n$30.00" |
| K0007 | 7723, text 96 | overdraft, $30: "$30.00" | "NSF/Courtesy Pay Per Item\n\n$30.00" |
| K0008 | 1987, text 39 | overdraft, $32: "$32.00 per item/Daily maximum $96.00. Overdraft charges will not be assessed ..." | "Overdraft Charge each item paid (Created by Check, ACH Debit, Internet or Online Debit, Bank Fee, In Person Withdrawal, Phone Debit) \| $32.00 per item/Daily maximum $96.00. Overdraft charges will not be assessed ..." (rest unchanged) |
| K0009 | 1987, text 39 | nsf, $32: "$32.00 per item/Daily maximum $96.00. Return Item charges will not be assessed ..." | "Return Item Charge (Created by Check, ACH Debit, Internet or Online Debit, Bank Fee, In Person Withdrawal, Phone Debit) \| $32.00 per item/Daily maximum $96.00. Return Item charges will not be assessed ..." (rest unchanged) |
| K0010 | 1987, text 39 | continuous od, $5: "$5.00 per day/Maximum 20 consecutive business days/$100.00. Daily Overdraft fees ..." | "Daily Overdraft Fee - Fee begins on 4th business day after initial overdraft \| $5.00 per day/Maximum 20 consecutive business days/$100.00. Daily Overdraft fees ..." (rest unchanged) |
| K0011 | 1987, text 39 | od protection transfer, $5: "$5.00 per transfer" | "Account Protection Transfer Fee \| $5.00 per transfer" |

## Looked at and not proposed
- **Family disputes on one printed line** (for example "NSF Paid Check Fee", "Paid NSF Item",
  "Non-sufficient Funds Fee – Item Paid", which DB1 files as overdraft and Knox as NSF). The key's
  choice follows what the fee is for (an item paid into overdraft); it is not contradicted by the
  text. Under the new rule these do not match. If James decides a paid-NSF fee is NSF, that is a
  family definition change for Knox, Darwin and the key together, not a key correction.
- **Business-section twins** (a fee printed again under business accounts that the key records
  once). Waiting on James's twin decision in #3041.
- **A two-price transfer line** (8162: "Automatic Overdraft Transfer Fee, one per month | Free" then
  "Additional | $3"): the key records the $3; the free first transfer is arguably a second price,
  but the text does not settle it.
- **Key quotes not copied exactly.** 101 of the 349 three-family lines are not word for word in the
  stored text (DB1's recorder joined table cells with " | ", added bars, or dropped a line break),
  and 216 fail the full quote check (mostly because DB1 names a fee by its family, "nsf", which
  the printed quote need not contain). These are recording style, not wrong prices, and are left
  as they are.
