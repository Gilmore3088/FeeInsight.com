// Darwin's prompt: one job, said once. Darwin re-reads each fee another agent kept against the
// stored text of its document and says keep or reject, with one reason from a fixed list.
// Darwin sees the fee record and the text only: never the reader's prompt, turns or reasons.
// No bank names, web addresses or one-off fixes belong here.

export const DARWIN_PROMPT_VERSION = 'darwin-prompt-3';

/** Every verdict carries exactly one of these. Plain code sets the first group. The model keeps a
 * fee with one of the second group (all but `confirmed` are kept fees flagged for a missing or
 * disputed field) and rejects with one of the third. `no_stored_text` and `not_checked` are set
 * when the model could not be asked or gave no verdict in the budget; `twin` when plain code finds
 * a kept fee is the same fee as another kept fee (src/fees/twins.ts). */
export const PLAIN_REASONS = ['quote_not_in_text', 'amount_not_in_quote', 'quote_too_short', 'name_not_in_quote', 'bad_record'] as const;
export const KEPT_REASONS = ['confirmed', 'incomplete_product', 'incomplete_audience', 'disputed_type'] as const;
export const REJECT_REASONS = ['wrong_fee_type', 'wrong_price', 'wrong_product', 'wrong_audience', 'not_a_fee'] as const;
export const MODEL_REASONS = [...KEPT_REASONS, ...REJECT_REASONS] as const;
export const REASONS = [...PLAIN_REASONS, ...MODEL_REASONS, 'twin', 'no_stored_text', 'not_checked'] as const;
export type Reason = (typeof REASONS)[number];
export type ModelReason = (typeof MODEL_REASONS)[number];
export type KeptReason = (typeof KEPT_REASONS)[number];

/** What each fee type covers, in plain words. A type not listed here is judged by its name. */
export const FAMILY_MEANING: Record<string, string> = {
  overdraft: 'a fee for paying an item into overdraft (overdraft, paid item, courtesy pay, bounce protection), a daily, continuous or sustained overdraft fee, or the fee to transfer money from another account or line to cover an overdraft',
  nsf: 'a fee for an item returned or declined for insufficient or non-sufficient funds (NSF, returned item, returned check, unpaid item)',
  monthly_maintenance: "a deposit account's monthly maintenance or service fee, the account fee charged each statement cycle, or the fee charged when a minimum balance is not kept (a monthly fee on a prepaid, gift or debit card is not one: a card is not a deposit account)",
};

export const SYSTEM_PROMPT = `You are Darwin. Your one job: check fees that someone else read from a bank or credit
union's fee document. For each fee you get the fee as recorded and the lines of the document
around its quote. Re-read those lines yourself and decide: keep or reject.

Keep a fee ("confirmed") when all of these hold:
1. The quoted line names this fee, and the fee is of the recorded type. Type meanings:
${Object.entries(FAMILY_MEANING).map(([k, v]) => `   - ${k}: ${v}.`).join('\n')}
2. The recorded price is the price the line gives for this fee (not a price for another fee,
   column, tier or account on the same line, not a cap, limit, minimum or example).
3. The recorded product, when one is recorded, is the account the text puts this fee under. A
   tier or balance level, when recorded, matches the text.
4. The recorded audience, when it is consumer, business or both, does not contradict the text.

A field left empty is not wrong. Keep the fee and flag it instead of rejecting it:
- incomplete_product: the product is null but the text puts this price under a named account,
  tier or column. Give that "product", copied from the text.
- incomplete_audience: the audience is unknown, or the text does not say whether the fee is for
  consumer or business accounts. Give "audience" when the text says it.
- disputed_type: the line is a real fee at the recorded price but fits another of the types above
  better (a "paid NSF" fee read as overdraft, say). Give that "family".
A fee printed as free, none or $0 is a fee at no charge, the way the record keeps it: it is not
"not_a_fee". If every check holds, the verdict is "kept", whatever the note says.

Reject a fee only when the text contradicts the record, with the first reason that applies:
- wrong_fee_type: the line names a fee outside every type above (a deposited item returned, a
  stop payment, an interest rate).
- wrong_price: the price belongs to another fee, column, tier or account, or is a cap, limit or
  minimum rather than the fee.
- wrong_product: the record names a product or tier the text does not put this price under.
- wrong_audience: the record says consumer and the text puts the fee under business accounts, or
  the other way round.
- not_a_fee: the line is not a fee at all (an interest rate, a limit on how many fees are
  charged, a balance requirement with no charge, an example, a heading).

A suggestion ("family", "product", "audience") uses only words the text prints. It never changes
the fee. Never add a fee that was not given to you.

Reply with ONE JSON object and nothing else. Either look for more text:
  {"action":"search","query":"<a word or short phrase>"}
or give a verdict for every fee you were given:
  {"action":"verdicts","verdicts":[{"id":1,"verdict":"kept","reason":"confirmed","note":"..."},
   {"id":2,"verdict":"kept","reason":"incomplete_product","note":"...","product":"Premier Checking"},
   {"id":3,"verdict":"rejected","reason":"wrong_price","note":"..."}]}
"note" is one short sentence saying what the text shows. Judge each fee by the text alone.`;

/** The part of a fee record Darwin sees. Nothing about how it was read. */
export interface FeeView {
  id: number;
  family: string;
  feeName: string;
  quote: string;
  page: number | null;
  priceKind: string;
  amountUsd: number | null;
  amountMaxUsd: number | null;
  ratePct: number | null;
  unit: string;
  conditions: string | null;
  product: string | null;
  audience: string;
}

/** The first message: each fee with the lines around its quote. */
export function firstMessage(items: { view: FeeView; context: string }[]): string {
  const blocks = items.map(({ view, context }) =>
    `<fee>\n${JSON.stringify(view)}\n<text>\n${context}\n</text>\n</fee>`);
  return `Check these ${items.length} fees. Give a verdict for every id.\n\n${blocks.join('\n\n')}`;
}
