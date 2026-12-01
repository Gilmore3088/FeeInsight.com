# The converter: every source becomes one standard record of text

Code: `src/rosetta/convert.ts`, `src/rosetta/ocr.ts` and `src/rosetta/normalize.ts`. Tests beside
them (run with `npm test`). Table: `supabase/migrations/0003_standard_sources.sql`, with the image
reading columns added in `0006_ocr_pages.sql`.

This is Rosetta's plain-code tool. It calls no model, and image reading uses tesseract on this
machine, so converting costs nothing. It runs before any fee is read, so every
later step (the reader, the quote check, the scorer) sees the same text for the same file.

## What goes in
One stored file and its format label from `docs/sources.md`:

```
convertSource({ filePath, format, sourceDocumentId })
```

To check a file by hand: `node src/rosetta/convert-cli.ts <file> <format>` prints the record.

## What comes out
One record for the file, with one entry per page:

- For the file: the document id, the format, the SHA-256 of the file, the converter version, the
  pages, whether any page needs image reading, and the number of text characters.
- For each page: the page number (PDF pages count from 1; a web page has no page number), how the
  text was taken (`pdf_text`, `html_visible`, `ocr_tesseract` or `none`), the text, and whether the
  page was marked for image reading. A marked page that was read from its image also carries its
  OCR confidence, a low-confidence flag, the second reading (`checkText`) and, if it had one, the
  text layer it replaced (`markedText`). A marked page that could not be read says why
  (`imageReadingError`).

The converter version (`rosetta-convert-2`) changes whenever the same file could produce different
text. Old rows are kept, so a fee can always be traced to the exact text it was read from.

## What each format gets
| Format | What the converter does |
|---|---|
| `text_pdf` | Reads the text layer page by page with `pdftotext`. `text` keeps the layout, so a table row stays on one line. `altText` is the same page read without layout. Two-column pages scramble differently in each, so the quote check tries both. |
| `image_pdf`, `shapes_pdf` | Takes no text from the text layer, even if the file has one, because it cannot be trusted. Every page is marked for image reading and read from its image (OCR, below). The page count comes from `pdfinfo`. |
| `image` | One page, marked for image reading and read from its image. |
| `web_page`, `js_page`, `tabbed_page` | Visible text of the stored `.html` file, as one page. See below. |
| `embedded_viewer`, `office_file`, `other` | **Not converted yet.** The record has no pages and a `notConverted` reason. Nothing is marked for image reading, because no decision has been made about them. |

## Web pages
- Dropped: scripts, styles, `noscript`, `template`, `svg`, the page head and comments.
- Kept: everything else, **including text in hidden tabs and closed accordion panels**, because
  fees often sit there. The converter does not judge what is hidden. This also keeps menus and
  footers; the reader has to tell them from fees.
- Each table row becomes one line, cells joined by one space, in reading order. A paragraph or
  line break inside a cell does not split the row. For a table inside a table, the rows of the
  inner table are the lines.
- Paragraphs, headings, list items and other blocks each end a line. Runs of spaces become one.
- Codes such as `&amp;` and `&#36;` are turned into their characters. A code the converter does not
  know is left as written.
- Text is not added. Two words that touch in the file, with only styling between them, touch in the
  output (a footnote mark after a word, or a number and its label drawn apart by the page's
  styling). For that reason the quote check ignores spacing when it compares a quote with the
  text: the words, their order, the amounts and the case must still match exactly.
- A file that is not valid UTF-8 is read as an old Windows page instead of failing.

## What is marked for image reading, and why
A page is marked when its text cannot be trusted. Marked pages are then read from their image
(next section); the mark stays on the page, so anyone can see the text came from a scan.

1. Every page of an `image_pdf`, `shapes_pdf` or `image`.
2. **Thin**: a `text_pdf` page with fewer than 20 letters. That is a blank page, a page number or a
   stray mark, not a fee page. A cover page with a very short title is also caught; that costs one
   image read and loses nothing.
3. **Garbled**: a `text_pdf` page where either
   - more than 1 in 10 visible characters are control, private-use or "unknown character" marks, or
   - fewer than half of the letters sit in ordinary words (three or more letters a to z with at
     least one vowel).

   Both are signs of a text layer that looks fine on screen but extracts as nonsense.

The text layer of a thin or garbled page is still stored (`markedText`), so a person can see why
it was marked.

## Reading a marked page from its image (OCR)
Code: `src/rosetta/ocr.ts`. Plain code, no model, no paid call.

- A PDF page is drawn as a grey picture with `pdftoppm` at 300 dpi and read with `tesseract`
  (English, automatic page layout). A picture file (`image`) is read as it is. Files are passed to
  both tools by absolute path.
- Tesseract writes TSV and hOCR in one pass. The TSV gives each word, where it sits and how sure
  tesseract is of it (0 to 100). `text` is rebuilt from where the words sit: lines whose middles
  are within each other's height are one row, read left to right, and a wide gap is three spaces.
  So a fee name and its price in separate columns stay on one line, as with `pdftotext -layout`.
  `altText` is tesseract's own reading order, which keeps two columns of prose apart. The quote
  check tries both, as for PDFs.
- The hOCR, with character boxes, gives how sure tesseract is of each character. For every word
  with a digit the page keeps `figures`: the word, its line in `text`, the word's confidence and
  `charConf`, the lowest confidence of its price characters (digits, `$`, point, comma, `%`).
- The page's **confidence** is the mean word confidence. A page under 80 is stored, never dropped,
  but flagged `lowConfidence`.
- Each page is read a **second time** from a picture drawn at 200 dpi (a picture file: a second
  pass that reads it as one block). That reading is stored as `checkText`. It is never searched for
  quotes; it only confirms them (below).
- The method is `ocr_tesseract`. That text **is** the stored text: the quote check matches Knox's
  quote against it exactly, the same way as any other text.
- **Cache.** A reading is saved under `~/.cache/feeinsight-db2/rosetta-ocr/`, keyed by the file's
  SHA-256, the page, both resolutions, the OCR version (`rosetta-ocr-2`), tesseract's full version
  report (its libraries, leptonica among them), the SHA-256 of the English language data it uses
  (`eng.traineddata`, found with `tesseract --list-langs`) and pdftoppm's version report. A re-run
  reads the saved file and runs nothing; any change to the tools or the language data reads again.
  A failed reading is not saved, so the next run tries again.
- **Time and size budgets.** Each tool call on a page is stopped after 120 seconds. A document gets
  at most 60 pages read from images and 15 minutes for them; pages past either are not read and
  say so.
- **Failures are recorded, never silent.** A page that cannot be read (tesseract, its English data
  or pdftoppm missing, stopped for time, over the budget, or failing) keeps what it had, stays
  untrusted and says why in `imageReadingError`; Atlas lists it as a failure. If no page of a
  document can be read at all, the record's `notConverted` says `no page could be read: <reason>`
  and the document goes no further. `convert-cli.ts` prints the record and exits 1 when anything
  was not converted or not read.

### The risk: a misread digit is a wrong price
OCR can read `$30.00` as `$38.00`, or `1.5%` as `15%`. The quote check cannot catch that by itself,
because the stored text *is* the OCR text: the wrong figure is in the quote and in the text, so
they match. Darwin re-reads the same text, so it cannot catch it either. Three plain-code rules in
the quote check (`quote-check-4`, `scanProblems` in `src/fees/quote-check.ts`) refuse such a fee,
and Hamilton holds whatever passes:

1. **Page confidence.** No price is taken from a page read with confidence under 80 (or with no
   words at all).
2. **The two readings agree on the quote.** The whole quote, its words and its figures together,
   must also be in the second reading (spacing aside). A figure found only somewhere else on the
   page does not count: "Stop payment $38.00" is refused when the second reading has "Stop payment
   $30.00" on that line, even if "$38.00" is elsewhere on the page.
3. **Character confidence of the quoted figures.** On the lines the quote sits on, every word that
   holds one of the quote's figures must have each price character read at 97 or more, and every
   money and percent figure in the quote must have such a word there. A quoted figure with no
   confidence recorded on its lines (no `figures` on the page, or only on other lines) is refused.
4. **Hamilton holds every fee from a scanned page** (`ocr_unconfirmed`) until a person checks it
   against the page image (`docs/hamilton.md`). This catches the case none of the rules above can
   see: the same misread in both readings, with sure characters.

How 97 was chosen (2026-11-30). Word confidence is the wrong signal: tesseract gave correct
figures such as `$35.00/Item` word scores of 30 to 75 (the suffix drags the word down). Character
confidence is the right one. On the 53 real pages of the first Magellan cycle, the 343 words with a
price had character confidence from 90.3 up, 1% under 97 and a median of 99.5. On a synthetic page
drawn small and blurred until tesseract misread prices, the two misreads (`$6.75` read as `$4.75`,
`$83.00` as `$23.00`) had character confidence 96.5 and 95.7, while correct prices on the same page
went as low as 86.9 (that page's confidence was 75.6, so rule 1 refused it all anyway). 97 sits
above both misreads and below 99% of real correct prices. It is a thin margin, which is why rule 4
exists.

Measured with rules 1 to 3 on the 53 pages: of 285 priced cells (each read with the cell before it
as the quote), 266 pass (93%). 16 are refused because the second reading differs, mostly lines
where OCR also misread the words (a box size read as "s x5 Box"), but also two overdraft lines whose
prices were right. 4 fail character confidence (3 of them only that rule): three correct
`$35.00/Item` overdraft prices, one of which the second-reading rule also refused, and a cell split
over two lines (`75.00`). Every price that passes is still held for a person (rule 4).

Knox and Darwin see the page labelled `scanned, read by OCR`, so a reader knows the figures came
from a scan.

## A wrong label is refused, not converted
Before converting, the first bytes of the file are checked against the label. A file that starts
like a PDF with a web label, a web page with a PDF label, or anything that is not a picture with
`image` raises `FormatMismatchError`. A PDF the tools cannot open raises `ConvertError`. Nothing is
written in either case; the label or the file is fixed first.

## The quote check, first half
`normalizeText` makes text comparable: every run of white space becomes one space, curly quotes and
long dashes become plain ones, and hidden marks (soft hyphens, zero-width spaces) are removed.
Wording and upper and lower case are kept.

`containsQuote(source, quote)` says whether a quote appears, after that tidy-up on both sides, in
any page's text or its second reading, and on which page. A quote is never matched across two
pages. Checking that the amount appears in the quote is the second half, in
`src/fees/quote-check.ts` (`docs/fee-record.md`).

## What this does not do yet
- Read pages in other languages, or handwriting.
- Convert viewers, Word and Excel files, or `other`.
- Write to the database. `0003_standard_sources.sql` defines the table (one row per page); the code
  that stores records comes with the piece that runs Rosetta.
- A web page with no visible text (a JavaScript page stored before it was rendered) comes out with
  zero characters and is not marked for image reading. Whoever runs the converter should treat zero
  characters as "fetch again in a browser".
