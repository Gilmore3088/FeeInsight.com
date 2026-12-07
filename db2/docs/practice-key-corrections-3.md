# Practice-key corrections, batch 3 (undecided)

These are fees the stored text prints, with their price, that the practice key has no line for.
They were found as unmatched reader fees ("extras") in run atlas-2026-12-06T19-51-56-606Z, and an
independent reviewer checked each one against its source document. **They need James's decision.**
Nothing here is accepted, and no one may accept them in his name.

**Why to be careful:** the reader found these, so accepting them raises the reader's own score.
Each entry is a fee printed in the key's own stored text (`db1-practice-texts.json`), with its
price, so the key-correction tool can check its evidence. Accept only those you agree the key
should have had from the start.

**What they would do:** on the run above, scored on one source per institution against the key
with batches 1 and 2 applied, accepting all 59 moves precision from 83.3% to 86.8% and recall
from 63.6% to 64.5%. The tool applied all 59 in a trial with no problems.

## How to decide
In `docs/practice-key-corrections.json`, entries with `"batch": 3`, set `"decision"` to `"accept"`
or `"reject"`, `"decidedBy"` to your name and `"decisionReason"`. To accept them all at once:

```
jq '(.corrections[] | select(.batch == 3)) |= (.decision = "accept" | .decidedBy = "James Gilmore" | .decisionReason = "batch 3 reviewed")' \
  docs/practice-key-corrections.json > /tmp/c.json && mv /tmp/c.json docs/practice-key-corrections.json
```

Then run `npm run key:correct` as in `docs/practice-key-corrections.md`.

## Not in this batch
- **57 fees from a different or newer document** than the one the key was built from. The tool
  checks evidence only against the key's stored texts, so these cannot be added this way. They
  are real fees; they show the key is older than some banks' current schedules.
- **34 fees whose quote holds no word of a key fee name** (a table row such as "3X5 | $20" under
  a "Safe deposit boxes" heading), plus one range with no top price. A key line's quote must reach
  the fee's printed name, so each needs its quote extended by hand.
- **About 30 key lines whose own quote is only a price** ("$30.00") or a row merged from two
  columns. The scorer cannot pair a correct fee with them, by design (`docs/scoring.md`: "a key
  defect and is fixed in the key"). They need quote fixes like batch 2's category 1, drafted
  separately.

## The entries (59)
| Id | Institution | Fee | Price | Unit | Evidence (stored text) |
|---|---|---|---|---|---|
| K0163 | 69 | wire | free | per_item | Inbound Wire \| $0 \| $0 |
| K0167 | 69 | garnishment levy | free | per_item | Admin Fee — Garnishments and Tax Levies \| $0 \| $0 |
| K0168 | 160 | account research | $5 | per_item | Current account activity printout........................................$5.00 per request |
| K0169 | 160 | returned mail | $5 | per_item | Return Mail Processing fee...............................................................$5.00 ea. |
| K0170 | 160 | wire | $10 | per_item | Outgoing Wire Transfer within IBC (Book Transfer) .......................$10.00 ea. |
| K0171 | 160 | wire | $25 | per_item | Wire Transfer Return Fee................................................................$25.00 ea. |
| K0172 | 268 | counter check | varies | per_item | Order for Checks or Supplies /  / An order of business checks, deposit slips or other banking supplies. /  / V |
| K0173 | 268 | atm | free | per_item | MoneyPass© ATM Activity /  / No charge. |
| K0175 | 316 | returned mail | $5 | per_item | Returned Mail Fee:  $5 |
| K0176 | 321 | returned mail | $5 | per_item | Returned Mail Processing \| $5.00 |
| K0177 | 321 | wire | $25 | per_item | Domestic Wire Investigations/Recall \| $25.00 |
| K0180 | 458 | atm | $3.5 | per_item | Non-Customer ATM Transactions \| $3.50 |
| K0181 | 458 | card replacement | $10 | per_item | Instant issue Debit Card \| $10.00 |
| K0183 | 734 | wire | $15 | per_item | Return Wire Fee – Incoming or Outgoing \| $15.00 |
| K0184 | 4770 | early closure | $7 | one_time | Closure Fee \| $7 |
| K0185 | 2694 | atm | $3 | per_item | ATM Surcharge Non-Customers \| $3 |
| K0186 | 2694 | coin counting | $0.1 | per_item | Rolled Coin Handling Fee (Business Customers Only) \| $.10 per roll (Min Charge $1 |
| K0187 | 5975 | card foreign txn | 1% | per_item | Visa Debit Card International Service Assessment Fee /  / Fee Amount /  / 1% of Amount |
| K0188 | 5975 | coin counting | 4% | per_item | Coin Machine /  / Fee Amount /  / 4% of Amount |
| K0191 | 4248 | safe deposit box | varies | per_item | Safe deposit box drilling and/or lost keys vendor charges – call for quote |
| K0193 | 4600 | wire | $25 | per_item | Return Wire Transfer Fee \| $25.00 per transfer |
| K0197 | 4638 | official check | $5 | per_item | Certified check \| $ 5.00 |
| K0198 | 4638 | returned mail | $2 | per_item | Returned statement (bad address) \| $ 2.00 |
| K0200 | 4875 | atm | free | per_item | Summit Owned ATM machine...................................................................................... |
| K0201 | 4888 | check printing | varies | per_item | Share Draft Printing Fee \| Price may vary depending upon style |
| K0203 | 4888 | atm | $3 | per_item | Tandem Machines ATM Fee > 5 Monthly \| $3.00 (Members 5 Free Transactions a month |
| K0205 | 4937 | atm | $2 | per_item | Lobby ATM \| $2 |
| K0206 | 5107 | atm non network | free | per_item | Surcharge \| At Co-op Network machines, no charge |
| K0207 | 5107 | atm | $1 | per_item | ATM Transaction Fee \| 5 Free Transactions per month, then $1.00 / each |
| K0208 | 5226 | coin counting | $0.15 | per_item | Rolled Coin (2 rolls free) \| $.15 per roll |
| K0209 | 5410 | nsf | $20 | per_item | each item is charged a NSF fee of $20.00 |
| K0216 | 5824 | returned mail | $5 | per_item | Returned Statement/Bad Address \| $5 per statement/bad address |
| K0218 | 6109 | atm | $3 | per_item | ATM Savings Withdrawal ........................................ $3.00 |
| K0219 | 6109 | gift card | $5 | per_item | VISA Prepaid Cards .................................................. $5.00 |
| K0222 | 7088 | official check | $7 | per_item | Certified Check \| $7.00/check |
| K0224 | 7170 | wire | $20 | per_item | Reverse Wire Transfer Fee \| $20.00 per occurrence |
| K0225 | 7170 | coin counting | $0.25 | per_item | Coins \| $0.25 per roll |
| K0227 | 7170 | monthly maintenance | $10 | per_month | Commercial Money Market Maintenance Fee (assessed if account balance falls below minimum requirement at any ti |
| K0228 | 7170 | monthly maintenance | $10 | per_month | Small Business Checking Maintenance Fee \| $10.00 per month, plus 25¢ per item over 150 items |
| K0229 | 7217 | atm non network | free | per_item | CO-OP Network Transactions \| Free |
| K0231 | 8162 | returned mail | $5 | per_month | Bad Address/Returned Statement \| $5/mo |
| K0234 | 7288 | atm | free | per_item | ATM Transactions (Advia CU & CO-OP Network) \| Free |
| K0235 | 7288 | ach | $25 | per_month | Business Monthly ACH Origination \| $25/month |
| K0236 | 7288 | mobile deposit | $25 | per_month | Business Monthly Remote Deposit Capture \| $25/month per machine |
| K0237 | 7346 | gift card | $6.95 | one_time | Initial Card Cost (One time) \| $6.95 |
| K0238 | 7346 | gift card | $5 | per_item | Members may have up to three additional Flashcards per account \| $5.00 each |
| K0239 | 7346 | atm | $1.5 | per_item | ATM Withdrawal (We offer VISA ATM access) \| $1.50 |
| K0240 | 7346 | atm | $0.75 | per_item | ATM Balance Inquiry (Fee through automated phone line) \| $0.75 |
| K0241 | 7346 | card replacement | $10 | per_item | Replacement Card (Lost/stolen or after-expiration replacement, includes transfer of funds to the new card) \|  |
| K0243 | 7902 | card replacement | $7 | per_item | INSTANT ISSUE DEBIT CARD \| g$7.00 |
| K0244 | 7902 | check cashing | free | per_item | Member with Deposits equal to Check \| No Charge |
| K0245 | 8197 | returned mail | $5 | per_item | Returned Mail \| $5.00/item |
| K0246 | 8299 | stop payment | $30 | per_item | Official Check Stop Payment \| $30.00 |
| K0250 | 8299 | gift card | $2.95 | per_item | Companion Card \| $2.95 |
| K0251 | 8299 | gift card | $4 | per_item | Reload Card In-branch \| $4.00 |
| K0252 | 8448 | returned mail | $5 | per_month | Returned Mail Fee \| $5.00/month |
| K0253 | 8448 | atm | $3.25 | per_item | Non-Velocity Credit Union card at Velocity owned ATM \| $3.25 each |
| K0254 | 8459 | ach | $15 | per_item | $15.00 - Fed Global ACH |
| K0256 | 8625 | gift card | $5 | per_item | Travel Money Card \| $5.00 |
