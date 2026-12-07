# Practice-key corrections, batch 2 (#3041)

## In plain words
- The practice key (DB1's 62 confirmed institutions) still has lines the stored text contradicts or
  leaves half-written. This batch proposes **151 more corrections** (K0012 to K0162), each with the
  stored text's own words as evidence.
- **Decided 2026-12-02** (James delegated it): all accepted but K0123, K0139 and K0162. Reasons are
  in each entry's `decisionReason` and in "Decisions" in `docs/practice-key-corrections.md`. The
  sealed key is never touched.
- Five groups:

  | Category | What it fixes | Count |
  |---|---|---|
  | 1 | The key's quote is only a price (or a sub-label), so it names no fee. The quote is extended back to the fee's name as printed. Price, family and unit stay the same. | 60 |
  | 2 | A fee printed in the text that the key leaves out. The line is added with its exact quote. | 14 |
  | 3 | A price the text contradicts. | 5 |
  | 3b | A percent price ("1% of purchase") that the key records as "varies", with no price, so it is never scored. It becomes a percent price. | 58 |
  | 4 | A unit or family that breaks the key's own rules (a paper statement fee charged per statement, a returned statement filed as a paper statement, a loan fee filed as legal process). | 14 |

- **What the score would be if all were accepted**, scored on the latest run
  (`atlas-2026-11-30T19-55-38-139Z`, Darwin's verdicts) against a scratch copy of the corrected key.
  No corrected key is committed.

  | Key | Precision | Recall | Matched | Wrong price | Extra | Missed | Scored lines |
  |---|---|---|---|---|---|---|---|
  | Practice key as it is | 79.7% (77.8 to 81.4) | 71.0% (69.0 to 72.9) | 1,524 | 13 | 376 | 610 | 2,147 |
  | With batch 2 accepted | 86.5% (84.9 to 87.9) | 74.5% (72.7 to 76.3) | 1,654 | 7 | 252 | 558 | 2,219 |
  | With batches 1 and 2 accepted | 86.9% (85.3 to 88.4) | 74.9% (73.0 to 76.6) | 1,663 | 3 | 247 | 555 | 2,221 |

  Each category alone: 1 gives +53 matched (P 82.4%, R 73.5%); 2 gives +14 (P 80.4%, R 71.2%); 3
  gives +5 (P 79.9%, R 71.2%); 3b gives +53 (P 82.4%, R 71.5%); 4 gives +5 (P 79.9%, R 71.2%).
- **Read the gain with care.** These lines were found by looking at this run's extras and misses, so
  the same run gains the most from them. A new run will gain less. Every one of the 130 new pairs
  was listed and checked to be the same fee; no pair the old key made was lost.

## How these were found
1. Scored the latest run against the whole practice key with Deming's rule (`pairUp` in
   `src/deming/score.ts`) and listed every extra (376), miss (610) and wrong price (13).
2. Took the ones the key causes, as sorted in #3054: quotes with no fee name or only a price, fees in
   the text the key leaves out, the key's own price, family or unit.
3. For each, read the stored text (`db1-practice-texts.json`) around the line. A correction is
   proposed only when the text itself proves it. A reader's fee only pointed at where to look; no
   proposal rests on what DB2 read. Every new quote, and the evidence for every proposal, is cut from the
   stored text by code and checked to be in it. Three entries keep the key's own quote as evidence
   (K0098, K0099, K0120): those match the stored text only after runs of white space are collapsed
   to one space, which is how the tool compares; every other quote and evidence is an exact
   substring of the text.
4. Ran every proposal through `npm run key:correct` on a scratch copy, all accepted: all 151 apply
   cleanly (exactly one line found per change, evidence in the text, no new quote-check problem), and
   all 162 with batch 1.

## How to accept
The proposals are in the same file as batch 1, `docs/practice-key-corrections.json`, so both batches
apply in one run (the tool takes one file, and a corrected key cannot be corrected again by name).
Each batch-2 entry carries `"batch": 2` and a `"category"`.

- **Line by line**: set `"decision"` to `"accept"` or `"reject"` and `"decidedBy"` to
  `"James Gilmore"`, as for batch 1.
- **A whole category** (here category 1), with `jq`. The line leaves out the ids under
  "Reviewer questions" below (K0019, K0020, K0123, K0138, K0139, K0159, K0162), so those stay
  undecided and are decided one by one:
  ```
  jq --arg c "1 quote names the fee" \
    --argjson ask '["K0019","K0020","K0123","K0138","K0139","K0159","K0162"]' \
    '(.corrections[] | select(.category == $c and (.id as $i | $ask | index($i) | not)))
       |= (.decision = "accept" | .decidedBy = "James Gilmore")' \
    docs/practice-key-corrections.json > /tmp/c.json && mv /tmp/c.json docs/practice-key-corrections.json
  ```
  The category names are `1 quote names the fee`, `2 fee the key left out`, `3 price`,
  `3b percent price recorded as varies` and `4 unit or family`. The line names a person
  ("James Gilmore") on every entry it accepts; the tool refuses an accepted entry without one.
- Then run the tool as in `docs/practice-key-corrections.md` ("How to accept", step 2).

`kind` stays one of the three the tool knows (`quote`, `missing_line`, `price`); category 4 entries
use `quote`. The tool does not read `kind`, `batch` or `category`.

## The corrections
Quotes are copied exactly from the stored text; `\n` is a line break. In the tables below long quotes
are cut short and runs of leader dots are shortened to "...."; the JSON holds every quote in full and
exactly. Institutions are named by DB1 id only. A family name is DB1's key name for that family
(`KEY_NAMES_BY_FAMILY` in `src/deming/narrow.ts`).

Notes on some lines:
- **Category 1, K0021 to K0024** (box rents): the row prints only the box size, so the quote runs from
  the table's heading down to the row. **K0049, K0050**: the key quote is not in the stored text at all;
  the printed line replaces it. **K0054**: the text is laid out in two columns, so the heading "Wire
  transfers (outgoing)" sits on the line above. **K0031** ("Collection Item") is filed by the key as a
  deposited item return; only its quote is fixed here, the family is left as the key has it.
  **K0058** still will not pair after the fix: the key says one_time and the reader said per_item.
  The key's one_time follows the unit rule for a closing fee, so that is the reader's error.
- **Category 2**: each added line was checked against the key's lines for its institution: no line
  of that family has that price, and none holds the fee's name. Its name is the DB1 name for the family
  whose word appears in the quote, because the quote check requires a word of the name in the quote.
- **Category 3b** sets the price kind to `rate` and the percent, clears the amount, and puts a minimum,
  maximum or "greater of" in `conditions`, as `docs/fee-record.md` says. Where the key quote is not in
  the stored text, or holds no fee name, the printed line replaces it ("quote replaced"). This
  changes how the key records percent fees: DB1's key has no percent prices at all (1,967 flat, 180
  free, 158 varies). If James decides a percent fee should stay unscored, reject the whole category.
  K0161 and K0162 were added after review, from the lines below. (A third, K0163 for key line 1973,
  was withdrawn: in the stored text that line sits under "Credit Card Fees". The id is not reused.)
- **Category 3b does not convert every percent line.** After all 58 are accepted, 28 key lines whose
  quote prints a percent still say "varies". So accepting 3b leaves the key half-converted, on
  purpose, for these reasons:

  | Key lines (index in practice-key.json, institution) | Why left as "varies" |
  |---|---|
  | 6, 7 (61); 36, 37 (61); 1638, 1639 (7288); 2075, 2076 (8466) | Two identical key lines each (same name, quote and price); the tool cannot tell which one a correction means. Each pair is also two prices (5%/10%, .2%/.9%, 1%/2%, 0.8%/1%), so it needs a person to split them. |
  | 913, 1702, 1769, 1984, 1991, 2093 (late payment); 916, 1763, 1972, 2018, 2019, 2192 (cash advance); 1985 (refinance) | Loan and credit-card fees, outside the 23 families and out of scope. No reader reads them. |
  | 1708 (7346) | "Up to 1.00%" is a ceiling, not a price (see reviewer question K0123). |
  | 2191 (8569); 1973 (8299) | Credit-card foreign transaction fees (2191 says "Credit Card"; 1973 is printed under "Credit Card Fees"); foreign_transaction covers debit and ATM cards. |
  | 2257 (8625) | Two prices on one line (1% charged by Mastercard and $1.50 by the credit union); needs a person to split it into two lines. |

  Converting these too would need either a tool change (twins) or a family decision (credit cards),
  not a reading of the text.
- **Category 4, K0152 to K0160** move loan and mortgage fees (subordination, lien release) out of
  legal_process to DB1's own loan names, which are in no family. On the whole key they stay misses
  either way (no reader reads loan fees); on a family key they drop out, as loans are out of scope.

## Reviewer questions
The review of this PR raised these lines. James should decide them one by one, not with the
rest of their category.
- **K0123** (6109, "VISA Foreign Transaction .... Up to 1% of transaction"): "up to 1%" is a ceiling,
  not a price. The proposal reads it as 1% with the condition "up to 1%". Key line 1708 ("Up to 1.00%")
  is left as "varies" for that reason, so the two are not handled alike. Recommendation: **reject
  K0123**, so the line stays "varies" (unscored), with no change.
- **K0138, K0139** (7902, text 101): this is the text whose prices print as "g$10.00", which the
  "not proposed" list calls unreliable for dollar lines. The two percent lines have no "g" and match
  the text exactly, so they are not affected by that. But K0139's quote, "All other Qualifying | 2% of
  Check", holds no fee name: the heading "CHECK CASHING" is printed elsewhere in the two-column
  layout, not next to it. Recommendation: **accept K0138** (its quote names the fee) and **reject
  K0139**, unless James is content with a check-cashing line whose quote does not say so.
- **K0159** (7088, "Lien Release Replacement Fee"): changed during review from "mortgage lien release"
  to **"other lending fee"**. Nothing in the quote says mortgage. K0160 ("Duplicate Lien Release" at
  7526) keeps "mortgage lien release": the same section of its text prints "Duplicate Satisfaction of
  Mortgage", but it is a judgement call either way.
- **K0019, K0020** (458, a two-column business table): trimmed during review. Each quote now runs
  from the fee's name ("Cashier’s Check") to its own price and stops there, without the next column's
  "Internal Transfer" or "Charge Back Check" cells. K0020 still passes the K0019 row ("Customer |
  $10.00 | Internal Transfer | $10.00") on the way down, because the text has nothing shorter that
  holds both the name and the price. The tool accepts both.
- **K0162** (4875, two columns, added after review): the quote has to pass through a cell of the
  other column ("Premium Checking Low Balance Fee .... $5", "Rush Fee for Card") to reach the 2%.
  Accept it only if James reads the layout the same way.

### 1. Quote extended to the printed fee name (60)

| Id | Inst., text | Key line now | Proposed quote (exact text) |
|---|---|---|---|
| K0012 | 160, text 13 | cashiers check, $10: "Customers ....$10.00 ea." | "Cashier's Checks:\nCustomers ....$10.00 ea." |
| K0013 | 268, text 15 | wire domestic incoming, $15: "$15 per wire" | "Incoming Domestic Wire Transfer\n\n(Fee shown when charged as Incoming Wire Fee)\n\n$15 per wire" |
| K0014 | 268, text 15 | wire intl incoming, $15: "$15 per wire" | "Incoming International Wire Transfers\n\n(Fee shown when charged as Int’l Wire In Fee)\n\n$15 per wire" |
| K0015 | 268, text 15 | wire domestic outgoing, $35: "$35 per wire" | "Outgoing Domestic Wire Transfer\n\n(Fee shown when charged as Wire Fee Out)\n\n$35 per wire" |
| K0016 | 268, text 15 | wire intl outgoing, $45: "$45 per wire" | "Outgoing International Wire Transfer sent in U.S. Dollars\n\n(Fee shown when charged as Int’l Wire Fee Out)\n\n$45 per wire" |
| K0017 | 268, text 15 | atm international, $2.5: "$2.50 per withdrawal, inquiry or transfers at ATMs outside of the U.S., inclu..." | "Foreign Country ATM Cash Withdrawal Activity\n\n(Fee shown as Direct S/C – ATM Foreign WD Fee)\n\n$2.50 per withdrawal, inquiry or transfers at ATMs ou..." |
| K0018 | 268, text 15 | bill pay, $30: "$30.00 for each paper check sent via overnight delivery" | "Expedited Bill Payment Request\n\nYou enter a Bill Payment request into your RCB Consumer Online Banking service and request the payment to be sent i..." |
| K0019 | 458, text 24 | cashiers check, $10: "Customer \| $10.00 \| Internal Transfer \| $10.00" | "Cashier’s Check \| Stop Payment \| $35.00\nCustomer \| $10.00" |
| K0020 | 458, text 24 | cashiers check, $35: "Non-Customer \| $35.00 \| Charge Back Check (loan payment) \| $25.00" | "Cashier’s Check \| Stop Payment \| $35.00\nCustomer \| $10.00 \| Internal Transfer \| $10.00\nNon-Customer \| $35.00" |
| K0021 | 1987, text 39 | safe deposit box, $35: "$35.00" | "Safe Deposit Boxes\n\nAnnual rental\n\nSize \| Fee\n\n3" x 5" \| $35.00" |
| K0022 | 1987, text 39 | safe deposit box, $50: "$50.00" | "Safe Deposit Boxes\n\nAnnual rental\n\nSize \| Fee\n\n3" x 5" \| $35.00\n\n3" x 10" \| $50.00" |
| K0023 | 1987, text 39 | safe deposit box, $75: "$75.00" | "Safe Deposit Boxes\n\nAnnual rental\n\nSize \| Fee\n\n3" x 5" \| $35.00\n\n3" x 10" \| $50.00\n\n5" x 10" \| $75.00" |
| K0024 | 1987, text 39 | safe deposit box, $125: "$125.00" | "Safe Deposit Boxes\n\nAnnual rental\n\nSize \| Fee\n\n3" x 5" \| $35.00\n\n3" x 10" \| $50.00\n\n5" x 10" \| $75.00\n\n10" x 10" \| $125.00" |
| K0025 | 1987, text 39 | safe deposit box, $10: "$10.00 - If both keys are lost, the box must be drilled open at a cost determ..." | "Replace Lost Key \| $10.00 - If both keys are lost, the box must be drilled open at a cost determined at opening." |
| K0026 | 1987, text 39 | wire intl outgoing, $25: "$25.00 per transfer and $30.00 additional" | "Wire Transfers Customer (outgoing) - Foreign \| $25.00 per transfer and $30.00 additional" |
| K0027 | 1987, text 39 | money order, $3: "$3.00 - *No charge to Senior Citizens age 65+, Croix Club members and First C..." | "Money Orders Customer* \| $3.00 - *No charge to Senior Citizens age 65+, Croix Club members and First Class account holders" |
| K0028 | 1987, text 39 | cashiers check, $4: "$4.00 - *No charge to Senior Citizens 65+, Croix Club and First Class account..." | "Cashier's Check Customer* \| $4.00 - *No charge to Senior Citizens 65+, Croix Club and First Class account holders" |
| K0029 | 1987, text 39 | deposited item return, $4: "$4.00 per item" | "Return Deposit Item \| $4.00 per item" |
| K0030 | 1987, text 39 | document reproduction, $2: "$2.00" | "Duplicate Statement Copy \| $2.00" |
| K0031 | 1987, text 39 | deposited item return, $20: "$20.00 per check" | "Collection Item \| $20.00 per check" |
| K0032 | 1987, text 39 | coin counting, free: "No Charge" | "Coin Counting - Customer \| No Charge" |
| K0033 | 1987, text 39 | notary fee, free: "No Charge" | "Notary Public Service - Customer \| No Charge" |
| K0034 | 1987, text 39 | notary fee, $5: "$5.00" | "Notary Public Service - Non-Customers \| $5.00" |
| K0035 | 1987, text 39 | account research, $2: "$2.00 per page" | "FAX Machine - Local \| $2.00 per page" |
| K0036 | 1987, text 39 | account research, $3: "$3.00 per page" | "FAX Machine - Long Distance \| $3.00 per page" |
| K0037 | 1987, text 39 | account research, $5: "$5.00 per page" | "FAX Machine - International \| $5.00 per page" |
| K0038 | 1987, text 39 | garnishment levy, $100: "$100.00" | "Levy/Garnishment \| $100.00" |
| K0039 | 1987, text 39 | card replacement, $7.5: "$7.50" | "Debit/ATM Card - Replace Card \| $7.50" |
| K0040 | 1987, text 39 | dormant account, $5: "Checking and Money Market $5.00 per month (if your balance is $500 or less)" | "Dormant Account Fee: Accounts become dormant when there is no customer driven deposit or withdrawal for a period of 12 months \| Checking and Money..." |
| K0041 | 1987, text 39 | dormant account, $5: "Savings $5.00 per month (if your balance is $200 or less)." | "Dormant Account Fee: Accounts with statements returned for 2 consecutive months will be deemed dormant for monitoring purposes \| Savings $5.00 per..." |
| K0042 | 1987, text 39 | bill pay, $19.95: "$19.95" | "BillPay: Overnight Rush Check Payment \| $19.95" |
| K0043 | 1987, text 39 | bill pay, $14.95: "$14.95" | "BillPay: Second Day Rush Check Payment \| $14.95" |
| K0044 | 1987, text 39 | bill pay, $4.95: "$4.95" | "BillPay: Second Day Rush Electronic Payment \| $4.95" |
| K0045 | 1987, text 39 | bill pay, $2.99: "$2.99" | "BillPay: Gift payment by check \| $2.99" |
| K0046 | 1987, text 39 | bill pay, $1.99: "$1.99" | "BillPay: Donation payment by check \| $1.99" |
| K0047 | 4248, text 49 | cashiers check, $10: "Non-customers – $10.00" | "Cashier’s check Customers – $3.00 Non-customers – $10.00" |
| K0048 | 4248, text 49 | wire intl outgoing, $35: "Foreign – $35.00" | "Wire transfer Outgoing – $15.00 Foreign – $35.00" |
| K0049 | 4638, text 53 | card replacement, $10: "Debit or Credit Card $10.00 per card \| with NYS Unclaimed Property Law will b..." | "Replacement Mailed Debit or Credit Card \| $10.00 per card" |
| K0050 | 4638, text 53 | rush card, $50: "Debit or Credit Card $50.00 per card \| Percentage Method. This will vary base..." | "Rushed Delivery Debit or Credit Card \| $50.00 per card" |
| K0051 | 7170, text 83 | check cashing, $5: "Checks less than $100: $5.00 each" | "Check Cashing \| Checks less than $100: $5.00 each" |
| K0052 | 7170, text 83 | check cashing, $10: "Checks $101 to $5,000: $10.00 each" | "Check Cashing \| Checks less than $100: $5.00 each Checks $101 to $5,000: $10.00 each" |
| K0053 | 7170, text 83 | check cashing, $7: "Checks greater than $5,000: $7.00 each" | "Check Cashing \| Checks less than $100: $5.00 each Checks $101 to $5,000: $10.00 each Checks greater than $5,000: $7.00 each" |
| K0054 | 7229, text 85 | wire domestic outgoing, $20: "Check printing....(varies by style) \| Domestic....$20.00" | "Wire transfers (outgoing)\nCheck printing....(varies by style) \| Domestic....$20.00" |
| K0055 | 7723, text 96 | card replacement, $10: "$10.00" | "Card Replacement\n\n$10.00" |
| K0056 | 7723, text 96 | rush card, $32: "$32.00" | "Card Rush Order\n\n$32.00" |
| K0057 | 7723, text 96 | check image, $3: "$3.00" | "Check Copy (per item) (>30 Days)\n\n$3.00" |
| K0058 | 7723, text 96 | early closure, $5: "$5.00" | "Closing Membership w/in 30 days\n\n$5.00" |
| K0059 | 7723, text 96 | deposited item return, $20: "$20.00" | "Deposited or Cashed Item Returned Unpaid\n\n$20.00" |
| K0060 | 7723, text 96 | account research, $6: "$6.00" | "Mail Returned Undeliverable\n\n$6.00" |
| K0061 | 7723, text 96 | money order, $2: "$2.00" | "Money Orders\n\n$2.00" |
| K0062 | 7723, text 96 | cashiers check, $5: "$5.00" | "NCCYou Corporate Check (under $1000.00, not payable to member)\n\n$5.00" |
| K0063 | 7723, text 96 | account research, $30: "$30.00" | "Record Research (per hour-1 hour minimum)\n\n$30.00" |
| K0064 | 7723, text 96 | document reproduction, $3: "$3.00" | "Statement Copies (per month) (>30 Days)\n\n$3.00" |
| K0065 | 7723, text 96 | stop payment, $30: "$30.00" | "Stop Payment (personal checks)\n\n$30.00" |
| K0066 | 7723, text 96 | wire intl outgoing, $60: "$60.00" | "Wire Fee Foreign\n\n$60.00" |
| K0067 | 7723, text 96 | wire domestic incoming, $20: "$20.00" | "Wire Fee Incoming\n\n$20.00" |
| K0068 | 7723, text 96 | wire domestic outgoing, $30: "$30.00" | "Wire Fee Outgoing\n\n$30.00" |
| K0069 | 7723, text 96 | dormant account, $15: "$15.00" | "Dormant Account Fee\n\n$15.00" |
| K0070 | 7723, text 96 | dormant account, $5: "$5.00" | "Inactive Account Maintenance Fee\n\n$5.00" |
| K0071 | 7723, text 96 | paper statement, $4: "$4.00" | "Paper Statement\n\n$4.00" |

### 2. Fees printed in the text that the key leaves out (14)

| Id | Inst., text | Add (family name, price, unit) | Quote (exact text) |
|---|---|---|---|
| K0072 | 61, text 5 | returned mail, $15, per_item | "Return Mail ....$15" |
| K0073 | 69, text 6 | deposited item return, $7, per_item | "Re-clear Returned Deposit Item \| $7 \| $7" |
| K0074 | 69, text 6 | card replacement, free, per_item | "Replacement Debit Card \| $0 \| $0" |
| K0075 | 69, text 6 | check image, $3, per_item | "Check Copies \| $3 \| $3" |
| K0076 | 69, text 6 | account research, $3, per_item | "Account History (Instant Statement) \| $3 \| $3" |
| K0077 | 268, text 15 | safe deposit box, $20, per_item | "Replacement Key\n\nYou will be issued two Safe Deposit Box entrance keys. If you lose one key, or close your box and only return one key, you will be..." |
| K0078 | 268, text 15 | safe deposit box, $125, per_item | "Drilling Fee\n\nIf the safe deposit box must be opened and the customer’s key is not available for use. This could occur, for example, if both custom..." |
| K0079 | 734, text 26 | returned mail, $5, per_statement | "Undeliverable Mail Fee7 (each statement cycle) \| $5.00" |
| K0080 | 734, text 26 | safe deposit box, $200, per_item | "Safe Deposit Box Drilling Fee \| $200.00" |
| K0081 | 734, text 26 | safe deposit box, $25, per_item | "Safe Deposit Box Lost Key Fee \| $25" |
| K0082 | 4600, text 51 | returned mail, $5, per_item | "Returned Mail Fee \| $5.00 per item" |
| K0083 | 4888, text 59 | returned mail, $2, per_item | "Return Mail Fee \| $2.00" |
| K0084 | 5643, text 69 | returned mail, $3, per_item | "Bad Address $3.00/Returned Statement" |
| K0085 | 5824, text 70 | card replacement, $2, per_item | "Debit PIN Replacement \| $2" |

### 3. Prices the text contradicts (5)

| Id | Inst., text | Key line now | Stored text says | Proposed fix |
|---|---|---|---|---|
| K0086 | 69, text 6 | wire intl outgoing, $12: "International Outbound Wires (Online/Manual) \| $35/$75 \| $35/$75" | "International Outbound Wires (Online/Manual) \| $35/$75 \| $35/$75" | $35 |
| K0087 | 69, text 6 | wire intl outgoing, $45: "International Outbound Wires (Online/Manual) \| $35/$75 \| $35/$75" | "International Outbound Wires (Online/Manual) \| $35/$75 \| $35/$75" | $75 |
| K0088 | 69, text 6 | wire domestic outgoing, $12: "Domestic Outbound Wires (Online/Manual) \| $35/$60 \| $35/$60" | "Domestic Outbound Wires (Online/Manual) \| $35/$60 \| $35/$60" | $60 |
| K0089 | 69, text 6 | deposited item return, free: "Deposited Item Chargeback \| $12 \| $12" | "Deposited Item Chargeback \| $12 \| $12" | $12 |
| K0090 | 7288, text 87 | paper statement, $2.5: "Paper Statement (Mailed) \| $2.50 (waived for those age 60+; under age 25)" | "Paper Statement (Mailed) \| $3 (waived for those age 60+)" | $3, quote as printed |

### 3b. Percent prices the key records as "varies" (58)

| Id | Inst., text | Key line now (family name) | Proposed price | Quote (exact text) |
|---|---|---|---|---|
| K0091 | 61, text 5 | check cashing, varies | 1.5% ($3 minimum) | "Non Customer Check Cashing .... 1.5% of check amount, $3 minimum" (quote replaced) |
| K0092 | 80, text 8 | coin counting, varies | 10% (amount over $100) | "Dormant Account Fee \| $5.00 \| Coin Counter Fee per use – Amount over $100 \| 10%" |
| K0093 | 80, text 8 | coin counting, varies | 10% | "ATM Withdrawal or Transfer5 \| $3.00 \| Coin Counter Fee per use – Total amount in coin \| 10%" |
| K0094 | 115, text 10 | card foreign txn, varies | 1% | "Foreign Transaction Fee2 \| 1.00%" |
| K0095 | 115, text 10 | check cashing, varies | 3% (non-customer, checks of $2,500 or more) | "Check Cashing (Non-Customer >= $2,500) \| 3%" |
| K0096 | 160, text 13 | card foreign txn, varies | 3% | "Foreign Debit/ATM Transaction fee.... 3% of transaction amount" |
| K0097 | 268, text 15 | card foreign txn, varies | 1% | "Foreign Country Purchases, cash transactions in a currency other than U.S. dollars\n\n(Fee shown EFT Service Charge – S..." (quote replaced) |
| K0098 | 316, text 18 | card foreign txn, varies | 1% | "Foreign Transaction Fee: 1.0% of transaction amount" |
| K0099 | 359, text 20 | card foreign txn, varies | 3% | "International purchase transaction fee 3% of U.S. dollar amount" |
| K0100 | 395, text 22 | check cashing, varies | 2% (greater of 2% or $15.00) | "Check Cashing (non-customer).... Greater of 2% or $15.00" (quote replaced) |
| K0101 | 395, text 22 | coin counting, varies | 10% (greater of 10% or $5.00) | "Coin - loose counting ....Greater of 10% or $5.00" (quote replaced) |
| K0102 | 734, text 26 | card foreign txn, varies | 1% | "International Point of Sale Fee \| 1% of purchase" |
| K0103 | 1175, text 30 | card foreign txn, varies | 1% | "Multi currency 1% of transaction amount" |
| K0104 | 1175, text 30 | card foreign txn, varies | 1% | "Single currency 1% of transaction amount" |
| K0105 | 1175, text 30 | coin counting, varies | 1% (free up to $250 per day; 1% of the total if over $250) | "Loose coin counting (Free up to $250 per day) If over $250, 1% of total counted" |
| K0106 | 1390, text 32 | coin counting, varies | 10% ($1.00 minimum) | "Count and roll coins - Noncustomer ....10% of amount ($1.00 minimum)" (quote replaced) |
| K0107 | 1552, text 34 | garnishment levy, varies | 10% (minimum $50.00, maximum $100.00) | "Garnishments (Minimum charge of $50.00, maximum charge of $100.00) 10.000% of Amount Paid to Court" |
| K0108 | 1987, text 39 | coin counting, varies | 5% ($3.00 minimum; minors under 18 exempt) | "Coin Counting - Non-Customer \| 5% with $3.00 minimum* - *Exception: Minors under age 18" (quote replaced) |
| K0109 | 1987, text 39 | atm international, varies | 0.2% | "0.2% of transaction/Currency Conversion Assessment" |
| K0110 | 1987, text 39 | atm international, varies | 0.9% | "0.9% of the transaction/Cross-Border Assessment" |
| K0111 | 2694, text 43 | check cashing, varies | 1% ($5 or 1%, whichever is greater) | "Check Cashing Fee (Non-Customers) \| $5 or 1% which ever is greater" |
| K0112 | 4638, text 53 | card foreign txn, varies | 1% | "Debit & credit chip card foreign transaction fee \| 1% of each transaction in U.S. dollars" (quote replaced) |
| K0113 | 4638, text 53 | coin counting, varies | 5% | "Coin counting machine-percentage of total coin\nMember \| 5%" (quote replaced) |
| K0114 | 4638, text 53 | coin counting, varies | 12% | "Coin counting machine-percentage of total coin\nMember \| 5%\nNon-member \| 12%" (quote replaced) |
| K0115 | 5226, text 64 | coin counting, varies | 5% (on amounts over $100.00) | "Loose Coin (member) \| 5% on amounts over $100.00" |
| K0116 | 5226, text 64 | coin counting, varies | 15% | "Loose Coin (non-member) \| 15%" |
| K0117 | 5594, text 68 | card foreign txn, varies | 0.2% | "Currency Conversion Assessment \| .2% of the transaction amount" (quote replaced) |
| K0118 | 5594, text 68 | card foreign txn, varies | 0.9% | "Cross-Border Transaction \| .9% of the transaction amount" (quote replaced) |
| K0119 | 5643, text 69 | card foreign txn, varies | 3% | "A fee of 3.00% will be charged on all foreign transactions." |
| K0120 | 5643, text 69 | card foreign txn, varies | 3% | "A fee of 3.00% will also be charged on all transactions completed in a foreign currency." |
| K0121 | 5824, text 70 | check cashing, varies | 1% (if less than $100 on deposit and more than 50% of the check is cashed, ages 19 and... | "Check Cashing \| 1% per check, if less than $100 on deposit and more than 50% of check is cashed, for ages 19 and older" (quote replaced) |
| K0122 | 5824, text 70 | check cashing, varies | 2% | "Check Cashing Third Party \| 2%" (quote replaced) |
| K0123 | 6109, text 74 | card foreign txn, varies | 1% (up to 1%) | "VISA Foreign Transaction .... Up to 1% of transaction" |
| K0124 | 6808, text 79 | card foreign txn, varies | 1% | "Foreign Currency Conversion Fee \| 1% of Transaction Amount" (quote replaced) |
| K0125 | 6834, text 80 | card foreign txn, varies | 1% | "Debit Card Foreign Transaction Fee \| 1% of U.S. Dollar Amount \| Copy of Transactions (2 free check copies per month)..." |
| K0126 | 6834, text 80 | card foreign txn, varies | 0.8% | "Debit Card U.S. Dollar Transaction Fee in Foreign Country 0.8% of U.S. Dollar Amount Escheat Notice \| $2.00" |
| K0127 | 7088, text 81 | coin counting, varies | 1% | "Coin Counting \| 1% of coin total" |
| K0128 | 7088, text 81 | check cashing, varies | 1% (combined balances under $50) | "Check Cashing (combined balances under $50) \| 1% of check amount" |
| K0129 | 7088, text 81 | coin counting, varies | 1% (combined balances under $50) | "Coin Counting (combined balances under $50) \| 1% of coin total" |
| K0130 | 7114, text 82 | coin counting, varies | 4.9% | "Coinstar Coin Machine \| 4.9%" (quote replaced) |
| K0131 | 7114, text 82 | card foreign txn, varies | 0.2% | "Mastercard Currency Conversion Fee \| 0.2% of purchase" (quote replaced) |
| K0132 | 7114, text 82 | card foreign txn, varies | 0.9% | "Mastercard Cross Border Fee \| 0.9% of purchase" (quote replaced) |
| K0133 | 7114, text 82 | card foreign txn, varies | 0.8% | "VISA Foreign Debit Transactions in US Currency \| 0.8% of purchase" (quote replaced) |
| K0134 | 7114, text 82 | card foreign txn, varies | 1% | "VISA Foreign Transactions in Foreign Currency \| 1.0% of purchase" (quote replaced) |
| K0135 | 7526, text 90 | card foreign txn, varies | 1% | "International Currency Fee \| 1% of purchase" |
| K0136 | 7723, text 96 | coin counting, varies | 5% | "Coin (non-members only)\n\n5% of total" (quote replaced) |
| K0137 | 7723, text 96 | card foreign txn, varies | 1% | "International Fee (debit/credit purchases made outside of U.S.)\n\n1% of purchase" (quote replaced) |
| K0138 | 7902, text 101 | coin counting, varies | 5% | "COIN MACHINE PROCESSING FEE (Non-Members) \| 5% of Coin Amount" (quote replaced) |
| K0139 | 7902, text 101 | check cashing, varies | 2% | "All other Qualifying \| 2% of Check" (quote replaced) |
| K0140 | 8162, text 103 | check cashing, varies | 1% ($3 minimum) | "Check Cashing Fee (If there is no other checking account, loan or compensating balance) \| 1% of check being cashed, $..." |
| K0141 | 8162, text 103 | coin counting, varies | 5% | "Coin Processing (members under 18 exempt) \| 5% of total" |
| K0142 | 8162, text 103 | coin counting, varies | 8% | "Non-Member coin processing \| 8% of total" |
| K0143 | 8299, text 105 | check cashing, varies | 1% | "Check-Cashing Fee**** \| 1.00%/item" |
| K0144 | 8448, text 107 | card foreign txn, varies | 1% | "ATM/Debit Card International/Foreign Transaction Fee \| 1% of transaction amount" |
| K0145 | 8448, text 107 | check cashing, varies | 1% (1% of the check or $2.00, whichever is greater) | "Check Cashing fee for Payroll Checks \| 1% of the check or $2.00 (Whichever is greater)" |
| K0146 | 8594, text 114 | card foreign txn, varies | 2% | "International Service Assessment (ISA) 2% of US dollar \| CO-OP shared branch transaction $3.00 each" |
| K0161 | 4638, text 53 | check cashing, varies | 5% | "Acceptance of a check with a non-member payee \| 5% of dollar amount" (quote replaced) |
| K0162 | 4875, text 58 | card foreign txn, varies | 2% | "Foreign Transaction Fee - Visa® Debit Cards \| Premium Checking Low Balance Fee .... $5\nRush Fee for Card \| 2% of the..." (quote replaced) |

### 4. Unit or family against the key's own rules (14)

| Id | Inst., text | Key line now | Proposed change | Why |
|---|---|---|---|---|
| K0147 | 4888, text 59 | paper statement, $2, per_item: "Statement Fee \| $2.00 per mailing (E-Statements are FREE)" | unit per_statement | A paper statement fee charged for each statement mailed is charged each statement cycle: per_statement (docs/fee-record.md, "The unit"). The key says per_item, which is for a service used or an event. |
| K0148 | 5107, text 63 | paper statement, $1, per_item: "Paper Statement Fee \| $1.00 per statement" | unit per_statement | A paper statement fee "per statement" is charged each statement cycle: per_statement (docs/fee-record.md). The key says per_item. |
| K0149 | 5975, text 73 | paper statement, $4, per_item: "Mailed Monthly OR Quarterly Statement Fee" | unit per_statement; quote extended to the price | Two fixes on one line. The key quote ("Mailed Monthly OR Quarterly Statement Fee") holds no price, so it fails the quote check; the text prints the amount two lines below. And a fee for each mailed monthly or quarterly statemen... |
| K0150 | 7526, text 90 | paper statement, $10, per_item: "Returned Statement fee \| $10/each" | feeName returned mail | A fee for a statement returned to the bank (bad address) is returned mail, research_copy in the shared family list. The key files it as "paper statement", which is the fee for receiving a paper statement. |
| K0151 | 8625, text 117 | paper statement, $5, per_item: "Returned Statement Fee (avoid fee by notifying the credit union imm..." | feeName returned mail | A fee for a statement returned for a bad address is returned mail (research_copy). The key files it as "paper statement". |
| K0152 | 115, text 10 | legal process, $195, per_item: "Interim statement (ATM/Branch) \| $ \| 2.00 \| Subordination Agreement..." | feeName other lending fee | A loan or mortgage fee ("Subordination Agreement"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside the 2... |
| K0153 | 4875, text 58 | legal process, $125, per_item: "(Note: there is a maximum of five (5) Courtesy Pay fees that the \|..." | feeName other lending fee | A loan or mortgage fee ("Mortgage Subordination Fee"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside th... |
| K0154 | 4937, text 60 | legal process, $50, per_item: "Subordination Fee \| $50" | feeName other lending fee | A loan or mortgage fee ("Subordination Fee"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside the 23 fami... |
| K0155 | 7526, text 90 | legal process, $150, one_time: "Subordination Fee \| $150" | feeName other lending fee | A loan or mortgage fee ("Subordination Fee"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside the 23 fami... |
| K0156 | 7526, text 90 | legal process, $50, one_time: "ATM Withdrawals \| Subordination Re-draft Fee \| $50" | feeName other lending fee | A loan or mortgage fee ("Subordination Re-draft Fee"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside th... |
| K0157 | 8466, text 109 | legal process, $125, per_item: "Subordination \| $125 per loan" | feeName other lending fee | A loan or mortgage fee ("Subordination"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside the 23 families... |
| K0158 | 8625, text 117 | legal process, $100, one_time: "Mortgage Subordination Agreement \| $100.00" | feeName other lending fee | A loan or mortgage fee ("Mortgage Subordination Agreement"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outs... |
| K0159 | 7088, text 81 | legal process, $5, per_item: "Lien Release Replacement Fee \| $5.00" | feeName other lending fee | A loan or mortgage fee ("Lien Release Replacement Fee"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "other lending fee", which is outside... |
| K0160 | 7526, text 90 | legal process, $10, per_item: "Duplicate Lien Release \| $10/each" | feeName mortgage lien release | A loan or mortgage fee ("Duplicate Lien Release"), not a levy, garnishment or other legal process on a deposit account. The key files it under legal_process; DB1's own name for it is "mortgage lien release", which is outside th... |

## Looked at and not proposed
- **Two identical key lines.** When two lines share institution, name, quote and price (1987's two
  "stop payment, $30.00", 268's two "stop payment, $30 per request", 80's two "ach origination, (per
  item) | $0.30", and the percent pairs at 61, 7288 and 8466), the tool cannot tell which one a
  correction means and refuses it. They need a change to the tool or a person's edit.
- **The quote-check name rule.** An added or renamed line must have a word of its name in its quote.
  So fax fees ("Fax | $1 per page"), statement copies, special statement cut-offs, escheat fees,
  Christmas-club withdrawals and 5107's "Return Statement" (no DB1 name of their family has a word in
  the quote) cannot be added or renamed with the current tool. They are real fees the key leaves out.
- **Not proven by the text.** A returned-wire fee (wire, but neither incoming nor outgoing), an
  "Inbound Wire" (not said to be domestic), sweep transfers that do not say they cover an overdraft,
  ATM surcharges on non-customers using the bank's own ATM, free network ATMs, and free allowances
  ("Stop Payments, two per year | Free").
- **Units the key has right.** 16 missed key lines say one_time for an early-closing or escheat fee and
  the reader said per_item. The unit rule (`docs/fee-record.md`) makes a closing or escheat fee
  one_time, so these are the reader's error, not the key's. Lines where the rule does not settle it
  (an extended overdraft fee charged on the fifth day, a safe deposit key deposit, statement copies
  "per month") are left alone.
- **Run-on quotes that already name the fee**, and 8556's one quote for four box sizes: the scorer's
  limit, not a wrong key line (#3054, cause a).
- **Text that does not hold the key's words**: 7902's table, where every price is printed "g$10.00",
  and 115's two-column wire table. The key quotes there are not in the stored text, and the columns
  do not settle which name goes with which price.
- **Business twins**: still waiting on James's twin decision in #3041.
- **Batch 1's lines** (K0001 to K0011) are not proposed again.
