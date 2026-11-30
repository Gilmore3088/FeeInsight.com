# Fee families

Code: `src/fees/families.ts` (the list and what each family means), `src/knox/tools.ts`
(`FAMILY_WORDS`, the words Knox's line picker looks for), `src/deming/narrow.ts`
(`KEY_NAMES_BY_FAMILY`, which practice-key names belong to each family). Tests:
`src/knox/families.test.ts`, `src/darwin/families.test.ts`, `src/deming/narrow.test.ts`.

Knox reads every family; Darwin checks each fee against its family's meaning. Both read the
meanings from one list, the way both use the one quote check. Darwin still never sees Knox's
prompt, turns or reasons.

## Where the list comes from
The practice key (DB1's 62 confirmed institutions, 2,305 lines, 2,147 with a price) files every
line under one of 67 DB1 names. A family is on the list only because the key holds lines of it;
none is invented. The 29 families group those names:

| Family | Practice-key names | Lines | Priced (scored) | Institutions |
|---|---|---|---|---|
| `overdraft` | overdraft, continuous od | 81 | 81 | 53 |
| `nsf` | nsf | 79 | 79 | 59 |
| `od_transfer` | od protection transfer | 37 | 37 | 35 |
| `monthly_maintenance` | monthly maintenance | 126 | 126 | 30 |
| `minimum_balance` | minimum balance | 26 | 26 | 17 |
| `dormant` | dormant account | 77 | 76 | 49 |
| `early_closure` | early closure | 55 | 55 | 45 |
| `paper_statement` | paper statement, estatement fee | 45 | 45 | 34 |
| `stop_payment` | stop payment | 90 | 90 | 61 |
| `atm` | atm non network, atm international, balance inquiry | 83 | 80 | 42 |
| `wire` | wire domestic outgoing, wire domestic incoming, wire intl outgoing, wire intl incoming | 175 | 173 | 59 |
| `official_check` | cashiers check, money order | 110 | 110 | 58 |
| `counter_check` | counter check, check printing | 86 | 47 | 52 |
| `card_replacement` | card replacement, rush card | 103 | 101 | 56 |
| `foreign_transaction` | card foreign txn | 37 | 0 | 27 |
| `deposited_item_return` | deposited item return | 69 | 67 | 54 |
| `research_copy` | account research, document reproduction, check image, account verification, returned mail | 322 | 321 | 61 |
| `safe_deposit_box` | safe deposit box | 182 | 171 | 30 |
| `check_cashing` | check cashing | 53 | 40 | 34 |
| `legal_process` | garnishment levy, legal process | 75 | 74 | 51 |
| `notary` | notary fee | 40 | 40 | 31 |
| `bill_pay` | bill pay | 50 | 48 | 28 |
| `coin_counting` | coin counting | 24 | 4 | 15 |
| `ira` | ira termination, ira distribution, ira administration | 18 | 18 | 16 |
| `ach` | ach origination, ach return | 28 | 28 | 12 |
| `night_deposit` | night deposit | 5 | 5 | 3 |
| `gift_card` | gift card purchase, prepaid card reload | 26 | 26 | 17 |
| `courier` | courier delivery | 9 | 7 | 7 |
| `mobile_deposit` | mobile deposit | 8 | 8 | 6 |
| **all families** | | **2,119** | **1,983** | 62 |

So 1,983 of the key's 2,147 priced lines (92.4%) are in a family by name; with the 23 families
it was 1,891 (88.1%). Recall on the whole key cannot pass 92.4% while the rest stay out.

**The six families added 2026-11-30 (branch db2/formulas-families).** Each is a group of the
key's own names with one clear meaning, at least 7 priced lines and at least 3 institutions, and
each meaning says where its nearest neighbour's fees go: an IRA's closing or transfer is `ira`,
not `early_closure`; an ACH item the customer sent that comes back is `ach`, the customer's own
item returned for insufficient funds stays `nsf`; buying or reloading a gift or travel card is
`gift_card`, replacing a debit card stays `card_replacement`; a night depository key is
`night_deposit`, a safe deposit box key stays `safe_deposit_box`. `night_deposit` has only 5
lines by name, but DB1 filed the bags themselves as "unmapped": all 29 unmapped lines (11
institutions) were read and every one is a night depository bag or key. "unmapped" is a name with
no meaning of its own (a sealed key's unmapped lines could be anything), so it is on no family's
list; Knox reads those bags as `night_deposit`, and the scorer can still pair them with the
unmapped lines by their quotes. Counting them, 2,012 of 2,147 (93.7%) are reachable.

Milestone 2's three families are now five ids: `overdraft`, `nsf`, `od_transfer` (was part of
overdraft), `monthly_maintenance` and `minimum_balance` (was part of monthly maintenance), the
same six key names as before. The three-family key is unchanged, byte for byte.

## Left out, and why
- **Limits, not fees**: od daily cap (6 lines), nsf daily cap (7). They go in the conditions of
  the fee they limit.
- **Loans, mortgages, credit cards** (out of scope, CLAUDE.md): other lending fee (61), late
  payment (27), loan origination (14), cash advance (9), od line of credit (5), mortgage payoff,
  lien release, modification, refinance, reconveyance, vehicle title, dmv filing, duplicate title.
- **Fees on a card that is not a deposit account**: a monthly or inactivity fee on a gift,
  prepaid or travel card (none in the key). Buying or reloading one is `gift_card`.
- **A name with no meaning**: unmapped (29, every one a night depository bag or key; see above).
- **Too small for a family of their own**: zelle fee (4 lines, 4 institutions), card dispute (2),
  excess withdrawal (1). Adding one is a change to `families.ts`, `KEY_NAMES_BY_FAMILY` and the
  tests, with its key count here.

## Known scoring gaps (not changed here: #3041 is James's call)
- The key records every percent fee as `varies` (DB1 kept percent fees off the site): all 37
  foreign transaction lines and 20 of 24 coin counting lines. `varies` lines are not scored for
  recall, and a Knox rate fee paired with one counts as a wrong price. So reading these families
  correctly, as rate fees, can only lower precision on today's scorer.
- check printing (39 of 40 lines `varies`) and check cashing (13 `varies`) are mostly unscored.

## Line picking
Knox's first message holds the lines of each page that hold a family word (`FAMILY_WORDS`), with
two lines either side, up to 60,000 characters; Knox can search for more. On the 62 practice
texts this shows about 8,900 characters a document (of about 15,000); the lines holding an old
three-family word, without their context lines, came to about 2,700. Two documents reach the
60,000 limit.

The words are fee context, not single broad words: "card" only near replace, rush, expedite,
lost or stolen; "stop" only as a stop payment or a stop on a check, item or ACH; "close" only
near a time or "early"; "statement" only as a paper, mailed, online or extra statement or a
statement fee or copy; "protection" only as overdraft protection. Measured on the 62 practice
texts against the key lines whose quote is in the text (1,496 lines, before returned mail joined
research_copy): the first broad words put 1,462 of them in the excerpt at about 9,050 characters
a document; the fee-context words put 1,471 in it at about 8,900. With returned mail, 1,472 of
1,497. The 25 still outside are mostly safe deposit box sizes, ATM and monthly fee rows far from
any family word, or past the 60,000 limit; Knox can search for them.

**Name and price together (2026-11-30, branch db2/allfam-extras).** Counting a key line as shown
only when its name and its price are both in the first message (1,403 priced family lines whose
name and price sit within 600 characters in the text): 1,329 before, 1,397 after, at about 9,300
characters a document instead of 8,900 (long documents now fill the limit). Three changes:
- Two lines of context either side now means two lines with words: blank lines between them are
  kept but do not count. Pages laid out as "name, blank, label, blank, price" lost every price.
- When a document's picked parts pass 60,000 characters, the parts with the most priced lines (a
  price, a percent, "free" or "no fee") for their length are chosen first and shown in document
  order, instead of the first 60,000 characters. Page labels and separators count toward the
  limit; a part bigger than the room left is cut to fit, never skipped.
- Words: box sizes written with "×" or "″", "escheat" and "unclaimed" (dormant), and a club
  account withdrawal (early_closure).

**The six new families (2026-11-30, branch db2/formulas-families).** Their words: IRA or
retirement (`ira`); ACH, automated clearing, EFT, an external or bank-to-bank transfer, a same- or
next-day ACH, processing, transfer or payment (`ach`); night deposit, depository or drop, and
bag (`night_deposit`); gift, prepaid, travel card, reload (`gift_card`); courier, overnight,
express mail, FedEx, UPS, shipping, delivery, postage (`courier`); mobile, remote or digital
deposit, e-deposit, deposit capture, mobile banking (`mobile_deposit`). Each is a plain
alternation of fixed words with no repeated group, so a line is matched in one pass. Measured on
the 62 practice texts, counting a key line as shown when its whole quote is in the first message
(1,725 key lines, every family and none, whose quote is in the text): 1,699 before and 1,712
after, at about 9,660 characters a document instead of 9,340, still two documents at the limit.
No key line that was shown before drops out; the 13 gained are 6 ACH lines, a card reload and 6 loan lines that sit
next to them. Every key line of the six new families whose quote is in the text is shown.

**Whole tables and the second look (2026-11-30, branch db2/knox-misses).** Two changes, both
plain code, from the cause review of run `atlas-2026-11-30T22-09-37-702Z` (`PLAN.md`):
- A family line that is a table row ("Stop Payment | FREE | $25") keeps the rest of its table, up
  to 40 rows either side (`TABLE_ROWS`): a table under one heading lists accounts or sizes in rows
  that never repeat the fee's words ("Teen Checking | FREE | FREE"). A prose family line does not
  pull in a table. About 12 more characters a document (9,664 to 9,676); 2 of the 8 missed key
  lines that were outside the first message are now in it (the key copies those rows without the
  cell bars, so the whole-quote count above does not move: 1,706 of 1,719 before and after).
- The second look (`src/knox/second-look.ts`). Once Knox's list passes the quote check and a turn
  is left, plain code finds the priced lines among the lines the picker keeps, on every page (so a
  long document's lines past the first message count too), whose price no kept quote covers
  (matched by place in the text, the way the quote check reads it), and shows them to Knox once,
  at most 6,000 characters, a bare price with the nearest line with words above it. Knox answers
  with only the fees to add (`"action":"add"`); each passes the same quote check, and the call
  budget stays 5 a document. The conversation sent is the document, the list that passed and the
  lines, not the rejected lists before it. On the practice texts against that run's kept quotes:
  every document has lines to show, about 1,600 characters each, and 79 of the 105 key lines
  Knox had in its first message but did not report are among them.
