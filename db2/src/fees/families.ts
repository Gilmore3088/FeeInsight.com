// The fee families DB2 reads: one fixed list, shared plain words. Knox reads every family and
// Darwin checks each fee against the meaning of its family, so both use these definitions (the
// way both use the one quote check). Darwin still never sees Knox's prompt, turns or reasons.
// The list follows what the practice key records (docs/families.md): a family is here only
// because the key holds lines of it. Loans, mortgages, credit cards and trusts are out of scope (CLAUDE.md).
// No bank names, web addresses or one-off fixes belong here.

export interface FamilyDef {
  id: string;
  /** What the family covers, and what it does not, in plain words. */
  meaning: string;
  /** A fee on the deposit account itself: a card is not a deposit account, so a monthly or
   * inactivity fee on a prepaid, gift or debit card is not one of these (Darwin's card rule). */
  accountFee: boolean;
}

export const FAMILY_DEFS = [
  { id: 'overdraft', accountFee: false, meaning: 'a fee for paying an item into overdraft (overdraft fee, paid item, courtesy pay, bounce protection), including an item paid despite insufficient funds that the line calls a paid NSF or paid returned item, and a daily, continuous, extended or sustained overdraft fee charged while the balance stays negative. Not the fee to transfer money to cover an overdraft (od_transfer), not an interest rate on an overdrawn balance or an overdraft line of credit' },
  { id: 'nsf', accountFee: false, meaning: "a fee for the customer's own item returned or declined unpaid for insufficient or non-sufficient funds (NSF fee, returned item, returned check, unpaid item). Not an item the line says was paid (overdraft), not a check the customer deposited that comes back unpaid (deposited_item_return)" },
  { id: 'od_transfer', accountFee: false, meaning: 'the fee to move money from another account, a savings account or a line of credit to cover an overdraft (overdraft protection transfer, overdraft sweep), including a transfer printed as free' },
  { id: 'monthly_maintenance', accountFee: true, meaning: "a deposit account's monthly maintenance or monthly service fee, or the account fee charged each statement cycle or quarter; the balance or activity that waives it goes in conditions" },
  { id: 'minimum_balance', accountFee: true, meaning: "a fee printed as its own fee for letting a deposit account's balance fall below a required minimum (below minimum balance fee, low balance fee). An account's monthly fee that a balance waives is monthly_maintenance" },
  { id: 'dormant', accountFee: true, meaning: 'a fee on a dormant, inactive or abandoned deposit account, or for an account with no activity for a set time, including the fee to turn its funds over to the state (escheat, unclaimed property)' },
  { id: 'early_closure', accountFee: true, meaning: 'a fee for closing a deposit account early (within a set time of opening) or an account closing fee, and the fee for a withdrawal from a holiday, Christmas or vacation club account before it matures. Closing or transferring an IRA is ira' },
  { id: 'paper_statement', accountFee: false, meaning: 'the fee for receiving a paper or mailed periodic statement, or the price of an electronic statement (often free). A copy of an old statement, or an extra statement printed on request (interim, additional, special statement), is research_copy' },
  { id: 'stop_payment', accountFee: false, meaning: 'a fee to stop payment on a check, draft or electronic payment, including its renewal or release' },
  { id: 'atm', accountFee: false, meaning: "a fee for using an ATM: a withdrawal, transfer or balance inquiry at another institution's or a foreign ATM, and a balance inquiry by ATM, phone or teller. Not the percent charged on a card purchase in a foreign currency (foreign_transaction)" },
  { id: 'wire', accountFee: false, meaning: 'a fee for a wire transfer, incoming or outgoing, domestic or international' },
  { id: 'official_check', accountFee: false, meaning: "a fee for a cashier's check, official check, teller check, bank check or money order" },
  { id: 'counter_check', accountFee: false, meaning: 'a fee for counter checks, temporary or starter checks, or printed checks and check orders' },
  { id: 'card_replacement', accountFee: false, meaning: 'a fee to replace a lost or stolen debit or ATM card or its PIN, or to rush, expedite or issue a card at once. Not buying or reloading a gift, prepaid or travel card (gift_card)' },
  { id: 'foreign_transaction', accountFee: false, meaning: 'a fee on a debit or ATM card transaction made in a foreign currency or outside the country (foreign transaction, currency conversion or cross-border fee), usually a percent. Not an ATM withdrawal abroad (that is atm)' },
  { id: 'deposited_item_return', accountFee: false, meaning: 'a fee when a check or item the customer deposited or cashed is returned unpaid (deposited item return, returned deposit item, chargeback)' },
  { id: 'research_copy', accountFee: false, meaning: 'a fee for account research or reconciliation, copies of statements, checks, check images or documents, an interim or extra statement printed on request, printouts, faxes, an account verification or audit confirmation letter, and returned mail or a bad address' },
  { id: 'safe_deposit_box', accountFee: false, meaning: 'the rent of a safe deposit box by size, and its key, drilling, late payment and other box fees' },
  { id: 'check_cashing', accountFee: false, meaning: 'a fee to cash a check, for a customer or a non-customer' },
  { id: 'legal_process', accountFee: false, meaning: 'a fee for a levy, garnishment, attachment, subpoena, summons or other legal process on an account' },
  { id: 'notary', accountFee: false, meaning: 'a fee for notary service (often free for customers)' },
  { id: 'bill_pay', accountFee: false, meaning: 'a fee for online bill payment service, monthly or per payment, including an expedited, rush or overnight bill payment' },
  { id: 'coin_counting', accountFee: false, meaning: 'a fee to count or sort coin or currency, flat or a percent of the amount. Not buying or ordering rolled coin or currency straps (in no family)' },
  { id: 'ira', accountFee: false, meaning: 'a fee on an IRA (individual retirement account) held as a deposit account: closing it or transferring it to another institution, an early withdrawal or distribution, and its set-up, yearly or custodial fee. Not a trust account, not the IRA\'s interest or dividend rate' },
  { id: 'ach', accountFee: false, meaning: 'a fee for an ACH payment or electronic transfer the customer sends (ACH origination, same-day or next-day ACH, an ACH file or batch, an external or bank-to-bank account transfer), and the fee when such an item the customer sent is returned or rejected. Not the customer\'s own item returned unpaid for insufficient funds (nsf), not stopping an ACH payment (stop_payment), not a wire (wire), not a person-to-person payment, not a transfer to cover an overdraft (od_transfer), not a loan payment' },
  { id: 'night_deposit', accountFee: false, meaning: 'a fee for night depository service: its yearly or monthly service fee, its deposit bags (zipper, locking, vinyl, coin or tamper-evident bags) and its keys and their replacement. Not a safe deposit box key (safe_deposit_box)' },
  { id: 'gift_card', accountFee: false, meaning: 'the fee to buy, issue, activate or reload a gift, prepaid or travel card, per card or per load. Not a monthly or inactivity fee on such a card (in no family: a card is not a deposit account), not replacing a debit or ATM card (card_replacement)' },
  { id: 'courier', accountFee: false, meaning: 'a fee to send an item by courier, overnight or express mail or a shipping service (FedEx, UPS, USPS), or a delivery fee. Not rushing a debit card (card_replacement), not mailing a periodic statement (paper_statement), not an expedited or overnight bill payment (bill_pay)' },
  { id: 'mobile_deposit', accountFee: false, meaning: 'a fee for depositing a check by phone or app or by remote deposit capture (mobile, digital, remote or e-deposit), per item or per month, often free. Not a deposited item that is returned (deposited_item_return)' },
] as const satisfies readonly FamilyDef[];

export type Family = (typeof FAMILY_DEFS)[number]['id'];
export const FAMILIES: readonly Family[] = FAMILY_DEFS.map((f) => f.id);

/** What each family covers, keyed by its id. */
export const FAMILY_MEANING: Record<string, string> = Object.fromEntries(FAMILY_DEFS.map((f) => [f.id, f.meaning]));

export const isFamily = (v: unknown): v is Family => typeof v === 'string' && (FAMILIES as readonly string[]).includes(v);

/** Families whose fee is on the deposit account itself, so never on a card. */
export const ACCOUNT_FEE_FAMILIES: readonly Family[] = FAMILY_DEFS.filter((f) => f.accountFee).map((f) => f.id);

/** The families as a prompt lists them: one line per family. */
export function familyLines(indent = '- '): string {
  return FAMILY_DEFS.map((f) => `${indent}${f.id}: ${f.meaning}.`).join('\n');
}
