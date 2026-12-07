-- 0006_ocr_pages.sql
-- Rosetta reads pages marked for image reading with tesseract (src/rosetta/ocr.ts,
-- docs/converter.md). Adds the method 'ocr_tesseract' and the columns such a page carries. No data.
-- Applied to the DB2 project after merge.

alter table public.standard_sources drop constraint standard_sources_method_check;
alter table public.standard_sources add constraint standard_sources_method_check
  check (method in ('pdf_text', 'html_visible', 'ocr_tesseract', 'none'));

alter table public.standard_sources
  add column ocr_confidence      numeric check (ocr_confidence between 0 and 100),
  add column low_confidence      boolean,
  add column check_text          text,
  add column ocr_figures         jsonb,
  add column marked_text         text,
  add column image_reading_error text;

comment on column public.standard_sources.method is 'How the text was taken: pdf_text (the PDF text layer), html_visible (visible text of a web page), ocr_tesseract (a marked page read from its image with tesseract), none (no text taken).';
comment on column public.standard_sources.alt_text is 'A second arrangement of the same reading: for a PDF, read without layout; for OCR, tesseract''s own reading order. The quote check tries both.';
comment on column public.standard_sources.ocr_confidence is 'OCR only: mean word confidence from tesseract, 0 to 100. Null when no word was found or the page was not read by OCR.';
comment on column public.standard_sources.low_confidence is 'OCR only: true when ocr_confidence is under 80. The page is kept, but the quote check takes no price from it.';
comment on column public.standard_sources.check_text is 'OCR only: a second reading of the page from a picture at another resolution. Never searched for quotes; the whole quote must also be here.';
comment on column public.standard_sources.ocr_figures is 'OCR only: every word with a digit, as [{line, word, wordConf, charConf}]: its line in text, the word confidence and the lowest confidence of its price characters. The quote check refuses a quoted figure under 90.';
comment on column public.standard_sources.marked_text is 'The untrusted text layer that OCR replaced (a thin or garbled PDF page), kept so a person can see why the page was marked.';
comment on column public.standard_sources.image_reading_error is 'Why a marked page could not be read from its image (tool missing, stopped for time, or failed). The page stays untrusted.';
