# The fee record, the quote check and the publish rule

Code: `src/fees/record.ts`, `src/fees/quote-check.ts`, `src/fees/publish.ts`. Tests:
`src/fees/fees.test.ts` (run with `npm test`). Table: `supabase/migrations/0004_fees.sql`.

All of this is plain code. It calls no model, and it has no switches and no trial mode.

## The record: one row per price
A document line that holds two prices (a consumer price and a business price, say) becomes two rows.

| Field | Required | What it holds |
|---|---|---|
| Institution | yes | Who charges the fee. |
| Source document and page | yes | The stored document the fee was read from, and the page. No document, no fee. A web page has no pages, so its page is left empty. |
| Quote | yes | The bank's exact words that hold the fee's name and its price. |
| Fee name | yes | As the bank writes it. |
| Category | no | From one fixed list. Empty means "not yet sorted". It is never a guess. Not set yet: Knox and Darwin carry each fee's family (`docs/families.md`) beside the record; making it the category is a later piece. |
| Price kind | yes | `flat`, `rate`, `range`, `free` or `varies`. |
| Amount, highest amount, percent | by kind | As printed. See the rules below. |
| Minimum and maximum charge | no | A rate's dollar minimum and maximum, as printed ("1.5%, $3 minimum", "greater of 2% or $15", "1%, $25 maximum"). Only a rate has them. Added by `0005_rate_limits.sql`. |
| Unit | yes | `per_item`, `per_day`, `per_month`, `per_quarter`, `per_year`, `per_statement`, `one_time`, `per_hour` or `other`. |
| Conditions | no | Tiers, waivers, limits and minimums, as written. |
| Product | no | The account the fee applies to, if the document names one. |
| Audience | yes | `consumer`, `business`, `both` or `unknown`. |
| Document date | no | The date printed on the document, as printed. |
| Read on, and by which run | yes | When the fee was read, and the run that read it. |
| Status | yes | `read`, `checked`, `live` or `withdrawn`. A withdrawn fee must say why. |

The table also keeps when the quote check last passed and which version of the check it was.

### Rules for the numbers
- **Flat** needs an amount.
- **Range** needs a lowest and a highest amount, and the highest cannot be below the lowest.
- **Rate** needs a percent, and holds no dollar amount. A dollar minimum or maximum that comes
  with the percent is part of the price: `rateMinUsd` ("3%, $10 minimum", "$5 or 1%, whichever is
  greater", "greater of 2% or $15") and `rateMaxUsd` ("1%, $25 maximum", "lesser of 3% or $10").
  The maximum cannot be below the minimum. Only a rate holds them; a dollar fee's minimum stays in
  the conditions. The percent stays the price the scorer compares: the scorer is unchanged and
  does not read the two limits.
- **Free** has an amount of zero or none.
- **Varies** needs no number.
- A percent fee is never mixed with dollar fees: only a rate row holds a percent.
- No number is below zero.

The database refuses a row that breaks these rules, and `validateFee` gives the same answers in
plain words before a row is written.

### A fee is never deleted
The table refuses deletes with the message "fees are withdrawn, never deleted". A fee that should
come down is set to `withdrawn` with a reason, and the row stays.

### The same shape as the answer key
`toFeeLine` hands a fee to Deming's scorer with the same fields the answer key has (institution,
name, quote, price kind, the three numbers, unit, product, audience), so the scorer compares like
with like.

### The unit
`unit` is how often the price is charged. `per_item` is each time a service is used or an event
happens (a check, transfer, copy, page, replacement card, drilled box, late payment); `one_time` only
a fee the text says is charged once (a one-time charge, at opening or closing, per account, or on
going dormant, inactive or unclaimed, "after 12 months");
`per_statement` the statement cycle, so the price of a copy of a statement is `per_item`; `other`
only when nothing fits. Knox's prompt says so, and plain code (`settleUnit` in `src/fees/units.ts`)
settles the three readings that break it: a `one_time` fee whose words never say "once" becomes
`per_item`; an `early_closure` or `ira` fee read as `per_item` whose name or quote says the
account is closed, cancelled or terminated, or a `dormant` fee that says so or says it is turned
over to the state (escheat, unclaimed, "per account"), becomes `one_time`, since an account is
closed or escheated once, unless its words say it repeats (monthly, a cycle, yearly) or is charged
per event (per item, each, per notice, per transfer, per withdrawal, per check, per occurrence, a
transaction); and a statement copy or printout read as `per_statement`
(with no word of a cycle or month) becomes `per_item`. Every other unit stays as read.

## The quote check
`checkFee(fee, text of its document)` answers pass or fail, lists every problem in plain words, and
names the page the quote was found on. It passes only when **all** of these hold:

1. The record is valid (the rules above).
2. The text is the text of the fee's own source document.
3. The quote is in that text, word for word. Spacing, curly quotes and long dashes are ignored;
   wording, amounts and upper and lower case are not (`docs/converter.md`). A quote is never
   matched across two pages.
4. The quote is on the page the fee claims. If the same words are on several pages, the claimed
   page must be one of them. For a web page, the fee must claim no page.
5. That page's text is trusted. A page marked for image reading fails, because its text layer is
   missing or garbled, unless it was read from its image (`ocr_tesseract`, `docs/converter.md`).
   On such a scanned page three more rules hold (`quote-check-4`): no price is taken from a page
   read with confidence under 80; the whole quote must also be in the page's second reading; and
   each figure of the quote on the quote's own lines must have been read with every price
   character at 90 or more (`docs/converter.md`). A fee that passes is still held by Hamilton
   until a person confirms it (`ocr_unconfirmed`, `docs/hamilton.md`).
6. The price is inside the quote (next section).
7. The quote names the fee: at least one word of three or more letters from the fee name is in the
   quote, ignoring case. The words "fee", "charge", "the", "and", "for", "per" and "each" do not
   count, unless the name has no other word. A name with no word that long ("PO") must appear whole.

The check has a version, `quote-check-5` (`-3` added a rate's minimum and maximum; `-4` added
the scanned-page rules in point 5; `-5` accepts a "No <fee name> Fee" cell as free). It changes whenever the same fee and text could get a
different answer.

### What counts as the price being in the quote
Every number stored on the fee must be found in the quote, compared as a number, never as a piece
of a longer number.

**A dollar figure is**
- a number after a dollar sign: `$30`, `$30.00`, `$1,500`, `$1,500.00`, `$.50`;
- a number with no sign that has a point and exactly two digits after it: `30.00`, `1,500.00`;
- a number before a cents mark: `25¢`, `25 cents` (read as $0.25).

**Leader dots** (a row of points between a fee's name and its price, as in printed tables) are
read as a gap, not as part of the number: `Coin counting........5%` holds the percent 5, and
`Stop payment.....30.00` holds $30. A run of two or more points counts as leader dots, unless it follows a digit: `$1..50` and
`1..5%` may be mistyped decimals, so they are not read at all and the fee fails safe
(`quote-check-2`; `quote-check-1` read neither).

**Not a dollar figure**
- A bare whole number: `30 days`, `300`, `1,500`. So a $30 fee whose quote holds only "30 days"
  fails.
- A number before `%` or `percent`. That is a percent and never stands in for dollars.
- A number with misplaced commas: `$1,50`, `$10,20,30`. It is not read at all.

Some cases worth knowing:
- $30 does not match `$300`, `$130.00`, `$30.50` or `30%`.
- `$1.500` is read as it is written, one dollar fifty. It matches a fee of $1.50, not $1,500.
- **Range**: both ends must be dollar figures in the quote. One exception: a range that starts at
  zero ("up to $20") need not show the zero, when the quote or the conditions say "up to", "not to
  exceed", "no more than", "maximum" or "max". The top end must still be found.
- **Rate**: the percent must be in the quote as a percent: `1.5%`, `1.50 %`, `1.5 percent`.
  A recorded minimum or maximum must be in the quote as a dollar figure, and plain code
  (`src/fees/rate-limits.ts`) must find it as that limit of this fee's own percent. The rule is
  strict on purpose: a limit missed only stays in the conditions, while a threshold read as a
  limit is a wrong price. All of these must hold:
  - **Its own percent.** The limit is bound to the first percent before it in its statement, or,
    only when no percent comes before it there, the first one after it; that percent must be the
    fee's `ratePct`. A semicolon, bar, colon, line break or full stop ends a statement, unless the
    limit starts right after it ("1.5%; Min. $3", "1.5% | $5 minimum") or the full stop ends a
    limit word ("Min."). Between the percent and the limit there is no dollar figure but the fee's
    other limit. When a comma or bracket sits between them, every word between must be a limit
    word, "charge", "fee", "of", "at", "with" or "and"; with no punctuation, at most 6 words. So
    "1.5% (min $3); wire transfer 2% (min $25)" gives the 1.5% fee $3, never $25; "Check cashing
    1.5% | Coin counting | $5 minimum", "1.5%; coin counting: minimum $5", a minimum on the next
    line under another fee, and "2% of the deposited amount, min $5, check cashing 1.5%" give the
    1.5% fee no minimum. "1.5% of check amount, $3 minimum" is refused too (words other than limit
    words across a comma): a limit missed stays in the conditions.
  - **The word right next to the figure**, in one of two layouts; the quote's first limit word
    decides which. Word first: "minimum $3", "min. $3", "minimum charge of $3", "capped at $25"
    (only "charge", "fee", "of" and "at" may sit between). Figure first: "$3 minimum", "$25 max".
    Before the limit there is only the percent, punctuation, "with", "and" or the other limit;
    after the figure (or after its word, figure first) only the end of the clause (punctuation or
    the end of the quote), "charge" or "fee" and then the end, or the other limit.
  - **Or a formula** that sets the figure right against the percent with "or": "greater of 2% or
    $15", "$5 or 1% (whichever is greater)", "$5 or 1% of the check, whichever is greater"
    (minimum); "lesser of 3% or $10", "$10 or 3%, whichever is less" (maximum).

  So these are refused as limits (`src/fees/rate-limits.test.ts` holds each): "minimum $100
  balance required", "maximum amount $5,000 per day", "minimum amount of $1,000 per check", "up to
  a maximum of $2,500", "a maximum of $2,500 per day", "$5 minimum deposit", "$500 maximum per
  month", "greater than $100", "up to $500", "at least $1,000 balance", "1.5%, $3 minimum, $25
  maximum" with $25 as the minimum, and "$3 min. Max check $5,000" with $5,000 as the maximum.
  These are kept: "1.5% minimum $3 maximum $25", "1.5%; Min. $3", "1.5% with $3.00 minimum",
  "Check cashing | 1.5% | $5 minimum",
  "(Minimum charge of $50.00, maximum charge of $100.00) 10% of amount" (`quote-check-3`).
- **Stored runs checked under an older version** are held by Hamilton (`quote_check_not_current`)
  until their fees are checked again under the current one. With `quote-check-5` that includes
  every `quote-check-4` run so far. `-5` only adds a way for a free fee to pass, so a re-check
  keeps every fee `-4` kept and may keep more. (Under `-4`, every `quote-check-3` run was held the
  same way; for a fee on a page not read from a scan the re-check gave the same verdict.)
- **Not yet published:** Hamilton does not publish or diff a rate's minimum and maximum. That is a
  follow-up; today a published rate shows its percent only.
- **Free**: the quote must say so, as a whole word: free, no charge, no fee, n/c, waived, included,
  complimentary, none, or a dollar figure of zero (`$0`, `$0.00`). "Freedom" and `$0.50` do not count.
  Since `quote-check-5` a "No <X> Fee" quote also counts, strictly. The quote is split into cells
  (a line break, bar, tab or a label's colon ends one; a bullet in front is dropped), and:
  exactly one cell is only "no", one to three words, then "fee(s)" or "charge(s)", with at most a
  full stop, comma, semicolon or "!" after it; every one of those words is a word of the fee's
  name (or "monthly"), and they hold more than half of the name's telling words ("monthly" aside),
  so "No ATM fee" does not name a "Foreign ATM fee"; at most one other cell, and it is only a label
  of the same fee (words of its name and filler, no figure); and the quote holds no money or
  percent figure above zero. So "No Maintenance Fee", "NO MONTHLY SERVICE CHARGE", "Maintenance
  Fee: No maintenance fee" and "Monthly Maintenance Fee | No maintenance fee." count. Anything
  else anywhere in the quote does not: "No monthly fee for 12 months", "No monthly fee\nfor
  students", "No monthly fee | Students only", "No Monthly Fee:\nwith direct deposit of 500 or
  more", "No ATM fee at our ATMs; $2.00 at others", "No monthly fee*", "Basic Checking\nno monthly
  fees", "Monthly Maintenance Fee $10 - No hidden fees" (`src/fees/fees.test.ts` holds each). The older
  words above are unchanged: a bare "no fee" or "no charge" anywhere in the quote still passes, so
  "No charge per transfer between your accounts" or "no fee if you keep $500" pass as free as
  before. Holding those to the same rule would drop 38 of the 219 free fees Darwin kept on run
  `atlas-2026-12-01T06-33-21-340Z` (16 of them matched key lines); that is James's call, not this
  change. `FREE_PHRASE` itself is unchanged, so Knox's fee-page selection (which reuses it) is too.
- **Varies**: no number is needed, but the quote must be at least two words. If a number is stored
  anyway, it must be in the quote like any other.

### What the check proves
- The words exist in the bank's own stored document, on the page named.
- Every number on the fee is printed in those words, in the right form (dollars or percent).
- The words mention the fee by name.

### What the check cannot prove
- **That the quote is about this account or this fee.** A real line from the business schedule can
  be filed as a consumer fee and still pass. So can a real "$30" line whose fee name shares one word
  with a different fee.
- **That the number is the price.** "Stop payment $30.00 per item, 12.00 minimum balance" holds two
  dollar figures; either would pass as the amount. A free fee whose quote says "toll-free" passes
  the free rule.
- **That the unit, audience, product, conditions, category or document date are right.** None of
  them is checked against the text.
- **That the fee is current.** The check reads the stored document, not the bank's website today.
- **That nothing was missed.** It checks fees that were read, not fees that were not.
- A web page can run two cells together ("$30.0012 items"). The check then cannot read the figure
  and the fee fails. That is the safe direction: a real fee is held back, a wrong one is not let in.

Precision and recall against the sealed answer key (`docs/scoring.md`) are what measure these gaps.

## The publish rule
`nextStatus(fee, check result)` says where a fee goes after a quote check. One step at a time:

| From | Check passes | Check fails |
|---|---|---|
| `read` | `checked` | stays `read` |
| `checked` | `live`, if the check it passed before is today's version; otherwise stays `checked` | back to `read` |
| `live` | stays `live` | `withdrawn`, with what the check found as the reason |
| `withdrawn` | stays `withdrawn` | stays `withdrawn` |

- A fee cannot go from `read` to `live` in one step. It takes two passes of the check.
- `canGoLive` is the only door to `live`: the fee is `checked`, still a valid record, and its
  recorded pass is the current version of the check.
- `withdraw(fee, reason)` takes a fee down from any status. It refuses an empty reason.
- Withdrawn is final. A fee that comes back is read again as a new row.
- `applyCheck` records the result on the fee: a pass stamps the time and the version; a fail
  clears the stamp.

## What this does not do yet
- Write to the database. The table is defined; the code that stores and updates rows comes with the
  piece that runs the reader.
- Sort fees into categories. The category list is a later piece.
