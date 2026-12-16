# Darwin, the independent fee checker

Code: `src/darwin/` (`check.ts`, `tools.ts`, `rules.ts`, `prompt.ts`, `cli.ts`). Tests: `src/darwin/darwin.test.ts`, `src/darwin/rules.test.ts`
(run with `npm test`).

## The job
Knox reads fees from a stored document. Darwin checks them. For each fee Knox kept, Darwin goes
back to the stored text of the same document and decides, on its own, whether to keep it or reject
it. It gives every fee one verdict, `kept` or `rejected`, and one reason. Nothing is dropped
silently: the number of fees out always equals the number of fees in.

Darwin sees only the fee record and the text. It never sees Knox's prompt, its turns, its searches
or why it kept a fee. What it sees of a fee: the type (one of the families in `docs/families.md`), the
name, the quote, the page, the price (with a rate's minimum and maximum charge), the unit, the conditions, the product and the audience.
The meaning of every type comes from the shared family list (`src/fees/families.ts`), the same
words Knox is given for each family; that is the fee taxonomy, not Knox's prompt. A suggested
type is kept only when it is on that list. Tests for the families: `src/darwin/families.test.ts`.

## How a fee is checked
1. **Plain code first.** The shared quote check (`src/fees/quote-check.ts`) runs on the fee. If the
   quote is on another page than the one recorded, the page is set to where the quote is and the
   check runs again. A fee that fails is rejected here, with no model call. So is a flat fee whose
   recorded price the quote prints only as a threshold the fee depends on (`thresholdPrice` in
   `src/darwin/rules.ts`): "cash deposits over $5,000", "if the balance falls below $600", "balance
   is $500 or less", "$1,500 minimum balance", "$2,000 daily limit". It is `wrong_price`. When
   unsure, the rule leaves the fee to the model: a figure that also stands as a price in the quote
   ("Overdraft (items less than $5) $5.00"), a balance followed by fee, charge or service ("$15
   minimum balance fee"), a minimum charge ("minimum of $10"), "or more" with no balance or money
   after it ("$10 or more pages") and "up to $20" (a highest price).
2. **Then the model.** Fees that pass go to the model with the lines of the text around each quote
   (ten lines above, where headings and account names usually sit, and four below). The model
   checks, for each fee: the quoted line names this fee and it is of the recorded type; the price
   is the price for this fee and not for another column, tier or account or a cap; the product
   and any tier match the text; the audience fits the text. It may search the text for more.
   The prompt (`darwin-prompt-8`) also says: a threshold is not a price; in a row of two fees side
   by side each price belongs to the name just before it; a monthly fee for a service or
   equipment (remote deposit, an ACH or wire service, a privately owned ATM) is not an account's
   monthly maintenance; and most fees it gets are right: a second price on the same line, the same
   fee in a business and a consumer section, a fee next to another at the same price and a free
   entry are each fees of their own, and a fee is never rejected for looking like another.
3. **Budget.** Up to 20 fees are checked in one conversation, with at most 3 model calls each.
   Every call goes through the one model wrapper, with the same cap and pause point as Knox (`docs/model-wrapper.md`)
   and the same ledger file, so the two together stay under the cap. A run also has its own
   budget (`--budget-usd`); fees left when it is spent are rejected as `not_checked`. The run
   budget is compared with the whole ledger total, Knox's spending included, and only when a
   document starts, so documents already running can take a run a little past it. The cap
   in the wrapper still holds for every call.

## The reasons
| Reason | Verdict | Set by | Means |
|---|---|---|---|
| `confirmed` | kept | model | Every check holds. |
| `incomplete_product` | kept | model or plain code | The record has no product, but the text puts the price under a named account, tier or column. The product as printed is the suggestion. |
| `incomplete_audience` | kept | model or plain code | The audience is unknown, or the text does not settle consumer or business. |
| `disputed_type` | kept | model or plain code | A real fee at the recorded price whose line fits another family better (an overdraft transfer read as overdraft, say). That type is the suggestion. |
| `quote_not_in_text` | rejected | plain code | The quote is not in the stored text, or the page's text is not trusted. |
| `amount_not_in_quote` | rejected | plain code | The price is not inside the quote, or a rate's minimum or maximum charge is not in it as one (the quote check, `docs/fee-record.md`). |
| `quote_too_short` | rejected | plain code | A fee that varies is quoted with fewer than two words. |
| `name_not_in_quote` | rejected | plain code | No word of the fee name is in the quote. |
| `bad_record` | rejected | plain code | The record breaks the record rules (`docs/fee-record.md`). |
| `wrong_fee_type` | rejected | model | The line names a fee outside every type Darwin knows (a loan, mortgage or credit card fee, a monthly or inactivity fee on a gift or prepaid card, a trust fee). |
| `wrong_price` | rejected | model, or plain code for a threshold | The price belongs to another fee, column, tier or account, or is a cap or limit, or a rate's recorded minimum or maximum charge is wrong (a minimum recorded as a maximum, or a figure of another fee or tier). A minimum the line prints but the record leaves empty is not wrong. |
| `wrong_product` | rejected | model | The record names a product or tier the text does not put this price under. |
| `wrong_audience` | rejected | model | The record names an audience and the text puts the fee under a different one (consumer against business). |
| `not_a_fee` | rejected | model | An interest rate, a limit, a balance rule with no charge, an example or a heading. |
| `twin` | rejected | plain code | The same fee as another kept fee of the institution: one account's monthly maintenance fee at one price, printed twice, a fee printed again in another document with the same type, price and name, or a business row repeating a consumer row of one document (below). |
| `not_a_fee_name` | kept, held by Hamilton | plain code | The kept fee's name is a price, a percentage or the wrapped tail of a sentence ("$10.01 - $20.00", "2% of the transaction amount", "withdrawal, or other electronic means)"), not a printed fee name, so the record does not say which fee it is. The fee may be right, so it is held until a person names it, not rejected (`plain-rules.ts`). |
| `free_allowance` | rejected | plain code | A free fee worded as an allowance ("first", "starter", "two per month", "up to $100 in coin") of a fee of the same type and product that the same document prices: a condition of that fee, not a fee (`plain-rules.ts`; docs/scoring.md). |
| `no_stored_text` | rejected | plain code | There is no stored text for the fee's document, so it could not be checked. |
| `not_checked` | rejected | plain code | No usable verdict came back within the budget, the run budget was spent, a model call failed, or the document could not be checked. |

A model verdict is used only when it is well formed: `kept` goes with a kept reason, `rejected`
with a rejection reason. A verdict for a fee Darwin was not given is
ignored, so Darwin cannot add fees. Fees left without a usable verdict are asked for again while
calls remain.

`not_checked` is a rejection on purpose: a fee only moves on once it has passed Darwin. The report
counts these apart from real rejections, so a run that ran out of budget is easy to see.

## An empty field is not a wrong field
A fee is rejected on its product, audience or type only when the record names something the text
contradicts. A field left empty is flagged, not rejected: DB1 lost 9.6% of its good fees to
verification, and Darwin must not repeat that. Plain code holds this rule (`settle` in
`check.ts`), whatever the model says:
- `wrong_product` on a fee with no product becomes kept, `incomplete_product`.
- `wrong_audience` on a fee whose audience is unknown becomes kept, `incomplete_audience`. On a
  fee that names an audience (consumer, business or both) it stays a rejection, and must name the
  different audience the text shows; without one the model is asked again, and a fee that never
  gets a usable verdict is `not_checked`. A named audience is never turned into a flag.
- `wrong_fee_type` that names another family is asked about once more: is the line a
  real fee that fits that type, or a fee outside every type? If the answer still pairs the
  rejection with another known type (or there is no call left to ask), the fee is kept,
  `disputed_type`, with that type as the suggestion. Otherwise the rejection stands.
- A flag that does not fit the record is asked again: `incomplete_product` on a fee that names a
  product, or `incomplete_audience` on a fee that names an audience.
A fee printed as free, none or $0 is a fee at no charge, the way the record keeps it, not
`not_a_fee` (the prompt says so).

Flagged fees count as kept for the score. The report counts each flag and lists every flagged fee
(`flagged`) beside the rejections, so Deming can see which kept fees still lack a product or have a
disputed type.

## Plain rules after the model
Three rules in plain code, applied to every verdict whatever the model said:
- **A card is not a deposit account.** A fee on the deposit account itself (monthly_maintenance, minimum_balance, dormant, early_closure: `accountFee` in `src/fees/families.ts`) whose *recorded* product is plainly
  a card is rejected as `wrong_fee_type` (`cardProduct` and `settle` in `check.ts`). Plainly a card
  means the product says "card" and either says prepaid or gift, or holds no deposit-account word
  (checking, savings, share, money market, account, club). So "Gift Card" and "Prepaid Card
  Account" are rejected; "Debit Card Rewards Checking", "Travel Rewards Card Checking" and
  "Payroll Card Account" stay (a payroll card named as an account is left to the model). A product the model only suggested never triggers it. Card families (card_replacement) are left alone. The prompt
  says the same, so the model can reject such a fee itself.
- **One account, one monthly fee at one price.** After every document is checked, a kept
  monthly_maintenance fee that records the same account at the same price as another kept fee of
  the institution, and names no audience that clashes with a row already in its group, is rejected as `twin`, with a note
  naming the one kept (`markTwins` in `check.ts`, the rule in `src/fees/twins.ts`). Only a
  recorded product joins rows, never a suggested one. The kept row is the first in document
  order, so the result does not depend on which document finished first. Other types are left
  alone: one account can carry two different overdraft or NSF fees at one price. Knox does not
  apply this rule (it drops exact reprints, and since knox-prompt-12 hands in a fee printed
  at one price for both personal and business customers as one row with audience "both"), so every twin is listed in Darwin's report. The
  twin keeps its verdict, so fees in still equal fees out, and each document's kept count is
  recounted after this step.
- **A fee printed again in another document is one fee.** After the twins, a kept fee whose
  type, price, recorded product and name (its words and digits, filler like "fee" or "charge" left
  out, in any order) match a kept fee of the same institution from another document, with no
  clashing named audience, is rejected as `twin`, with a note naming the one kept (`reprintsOf` in
  `src/fees/twins.ts`). A product named on one row only ("Reward") keeps the rows apart. A group
  never holds two rows of one document: one schedule can list a fee under two headings, and the
  reader cannot tell a repeat from two fees there. The row kept is the one whose quote prints the
  fee's whole name (a fee table's row over a sentence about the fee), then the shorter quote, then
  document order, so the result does not depend on which document finished first. Fees on the deposit
  account itself (monthly maintenance, minimum balance, dormant, early closure) are left to the
  twin rule above, since every account prints its own "Maintenance Fee", often at one price.
- **A consumer row and a business row of one fee in one document are one fee.** After the reprints,
  a kept business row whose document, type, price, unit, recorded product and name (audience words
  such as "Business" or "Consumer" left out, in any order) match a kept consumer row is rejected as
  `twin`: a fee for personal and business customers at one price is one fee for both (James,
  2026-12-07; the key keeps one "both" line). The conditions must match too. Rows of one audience
  still never join (two headings may be two fees), nor rows whose names differ by any other word or
  letter ("Paid", "Returned", "Box A"), nor prices that vary (any two would look alike), nor a row
  whose audience prints the same name at another price (its own tiers), nor checks and card
  replacement (where "Business" may name another product), nor fees on the deposit account itself.
  Left open: when the reprint rule already took the consumer row, its business row stays (a fee
  counted twice, never one lost). The consumer row is kept when both print the name equally well
  (`repeatsOf` in `src/fees/twins.ts`).

## Corrections
Darwin may suggest the right type, product or audience. A suggestion is kept only when the text
supports it: a known type, a product printed word for word in the text, an audience from the list.
It never changes the fee. It is in the verdicts and the report for whoever reads the fee next.

## The number Darwin owns
The precision of the fees it keeps, measured by Deming on the practice key against Knox's
precision on the same key, and the count of good fees it rejects. Darwin does not grade itself.

## Running it
```
node src/darwin/cli.ts --fees out/knox-fees.json.records.json --texts <texts.json> \
  --out out/darwin-fees.json --ledger out/ledger.jsonl --model <id> \
  --input-price <usd per million> --output-price <usd per million> --budget-usd <n>
npm run score -- --key <practice key> --fees out/darwin-fees.json
```
The fees file is the `.records.json` file a Knox run writes next to its fees file. It writes:
- `out/darwin-fees.json`: the kept fees, in the scorer's shape;
- `out/darwin-fees.json.verdicts.json`: every fee with its verdict, reason, note and any correction;
- `out/darwin-fees.json.report.json`: the run, the count for each reason, each document's calls and
  cost, every rejected fee and every flagged kept fee. Atlas's `darwin-report.json` holds the same
  lists.

## The three-model agreement experiment (2026-12-13, not merged)
James: "we should experiment and optimize", then "yes" to two test runs under $60. The question is
whether a vote of three models (Claude, an OpenAI model and a Gemini model) should replace Darwin's
single checker. Two versions, one per run, on the practice key (`src/darwin/agree.ts`,
`src/darwin/agree-cli.ts`):
- **checkers**: Claude reads as Knox does; the OpenAI and Gemini models each check every fee blind
  against the stored text, in Darwin's role and with Darwin's code. Claude's reading is one vote, so
  a fee is published when the quote check passes and at least one checker keeps it (2 of 3).
- **readers**: all three models read the same stored text as Knox does, each on its own. Plain code
  pairs the lists with Deming's frozen rule at the same price (`pairUp` and `samePrice` in
  `src/deming/score.ts`); a fee two or three readers found is published. A fee only one reader found
  is checked once by the other two; one of them keeping it makes 2 of 3.
In both, a fee with fewer than 2 votes goes to `disagreements.json` and is not published, and the
twin rules run on what is published, as they do after Darwin. `result.json` holds the spend by
model, the score, and Claude's reading scored alone for comparison. Each run's budget is its hard
cap: the wrapper refuses any call that could pass it, and a text not read is listed, never hidden.
Whichever version wins on accuracy for the money is kept; the other, and `--version`, are deleted
before anything merges.
