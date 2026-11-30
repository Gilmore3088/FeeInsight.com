# Darwin, the independent fee checker

Code: `src/darwin/` (`check.ts`, `tools.ts`, `prompt.ts`, `cli.ts`). Tests: `src/darwin/darwin.test.ts`
(run with `npm test`).

## The job
Knox reads fees from a stored document. Darwin checks them. For each fee Knox kept, Darwin goes
back to the stored text of the same document and decides, on its own, whether to keep it or reject
it. It gives every fee one verdict, `kept` or `rejected`, and one reason. Nothing is dropped
silently: the number of fees out always equals the number of fees in.

Darwin sees only the fee record and the text. It never sees Knox's prompt, its turns, its searches
or why it kept a fee. What it sees of a fee: the type (overdraft, nsf, monthly_maintenance), the
name, the quote, the page, the price, the unit, the conditions, the product and the audience.

## How a fee is checked
1. **Plain code first.** The shared quote check (`src/fees/quote-check.ts`) runs on the fee. If the
   quote is on another page than the one recorded, the page is set to where the quote is and the
   check runs again. A fee that fails is rejected here, with no model call.
2. **Then the model.** Fees that pass go to the model with the lines of the text around each quote
   (ten lines above, where headings and account names usually sit, and four below). The model
   checks, for each fee: the quoted line names this fee and it is of the recorded type; the price
   is the price for this fee and not for another column, tier or account or a cap; the product
   and any tier match the text; the audience fits the text. It may search the text for more.
3. **Budget.** Up to 20 fees are checked in one conversation, with at most 3 model calls each.
   Every call goes through the one model wrapper, with the same $400 cap and $200 pause as Knox
   and the same ledger file, so the two together stay under the cap. A run also has its own
   budget (`--budget-usd`); fees left when it is spent are rejected as `not_checked`. The run
   budget is compared with the whole ledger total, Knox's spending included, and only when a
   document starts, so documents already running can take a run a little past it. The $400 cap
   in the wrapper still holds for every call.

## The reasons
| Reason | Verdict | Set by | Means |
|---|---|---|---|
| `confirmed` | kept | model | Every check holds. |
| `quote_not_in_text` | rejected | plain code | The quote is not in the stored text, or the page's text is not trusted. |
| `amount_not_in_quote` | rejected | plain code | The price is not inside the quote. |
| `quote_too_short` | rejected | plain code | A fee that varies is quoted with fewer than two words. |
| `name_not_in_quote` | rejected | plain code | No word of the fee name is in the quote. |
| `bad_record` | rejected | plain code | The record breaks the record rules (`docs/fee-record.md`). |
| `wrong_fee_type` | rejected | model | The line names a different fee, or a fee outside the recorded type. |
| `wrong_price` | rejected | model | The price belongs to another fee, column, tier or account, or is a cap or limit. |
| `wrong_product` | rejected | model | The fee belongs to another account or tier. |
| `wrong_audience` | rejected | model | The audience is plainly wrong. |
| `not_a_fee` | rejected | model | An interest rate, a limit, a balance rule with no charge, an example or a heading. |
| `no_stored_text` | rejected | plain code | There is no stored text for the fee's document, so it could not be checked. |
| `not_checked` | rejected | plain code | No usable verdict came back within the budget, the run budget was spent, a model call failed, or the document could not be checked. |

A model verdict is used only when it is well formed: `kept` goes only with `confirmed`, a
rejection needs one of the model's other reasons. A verdict for a fee Darwin was not given is
ignored, so Darwin cannot add fees. Fees left without a usable verdict are asked for again while
calls remain.

`not_checked` is a rejection on purpose: a fee only moves on once it has passed Darwin. The report
counts these apart from real rejections, so a run that ran out of budget is easy to see.

## Corrections
With a rejection, Darwin may suggest the right type, product or audience. A suggestion is kept only
when the text supports it: a known type, a product printed word for word in the text, an audience
from the list. It never changes the fee and never turns a rejection into a keep. It is in the
report for whoever reads the fee next.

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
  cost, and every rejected fee.
