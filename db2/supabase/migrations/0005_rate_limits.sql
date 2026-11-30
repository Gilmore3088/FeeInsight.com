-- 0005_rate_limits.sql
-- A percent fee's dollar minimum and maximum ("1.5%, $3 minimum", "greater of 2% or $15",
-- "1%, $25 maximum") become part of its price instead of words in the conditions
-- (docs/fee-record.md). Adds two columns and their rules to public.fees. No data. Applied to the
-- DB2 project after merge. The same rules are mirrored in plain code in src/fees/record.ts.

alter table public.fees
  add column rate_min_usd numeric(12, 2) check (rate_min_usd >= 0),
  add column rate_max_usd numeric(12, 2) check (rate_max_usd >= 0),
  -- Only a rate holds a minimum or maximum charge; a dollar fee's minimum stays in the conditions.
  add constraint fees_limits_only_on_a_rate check (price_kind = 'rate'
                                                   or (rate_min_usd is null and rate_max_usd is null)),
  add constraint fees_rate_max_not_below_min check (rate_min_usd is null or rate_max_usd is null
                                                    or rate_max_usd >= rate_min_usd);

comment on column public.fees.rate_min_usd is 'A rate''s minimum charge in dollars, as printed in the quote ("1.5%, $3 minimum", "greater of 2% or $15"). Set only for a rate; null when none is printed.';
comment on column public.fees.rate_max_usd is 'A rate''s maximum charge in dollars, as printed in the quote ("1%, $25 maximum", "lesser of 3% or $10"). Set only for a rate; null when none is printed.';
comment on column public.fees.conditions is 'Tiers, waivers, limits and a dollar fee''s minimums, as written. A rate''s minimum and maximum charge are in rate_min_usd and rate_max_usd. Optional.';
