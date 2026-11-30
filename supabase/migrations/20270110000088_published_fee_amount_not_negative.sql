-- Schema guard (no data change): a published fee amount is never below zero. Approved in the
-- August 2026 guards batch and never applied. On 2026-11-29 no live or rolled-back row is negative
-- (read-only check), so validation changes nothing. NOT VALID then VALIDATE keeps the lock short.
SET lock_timeout = '5s';

ALTER TABLE published_fee_records
  ADD CONSTRAINT published_fee_records_amount_not_negative
  CHECK (amount IS NULL OR amount >= 0) NOT VALID;

ALTER TABLE published_fee_records
  VALIDATE CONSTRAINT published_fee_records_amount_not_negative;
