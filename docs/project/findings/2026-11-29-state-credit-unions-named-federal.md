# 2026-11-29: most state-chartered credit unions carried "Federal" in their name

**Lesson:** A name a person approves is not fixed until it is written. The August website check
found the wrong names and proposed corrections, but nothing applied them, so every page and report
kept showing them for three months. Check a registry name against the regulator's own charter
type, not only the institution's website.

**What happened:** On 2026-11-29, 1,479 of the 1,565 active state-chartered credit unions in
`institution_sources` were named "... Federal Credit Union". A state charter is not a Federal
Credit Union. The 2026-08-16 website sweep
(`docs/audits/verified-federal-names-2026-08-16.csv`) had already found 1,384 credit unions whose
own sites do not use "Federal" and proposed a name for each; none had been applied. Names such as
"Greater Kentucky Cu, Inc. Federal Credit Union" show that an earlier loader appended the suffix.
Today's NCUA loader inserts with `ON CONFLICT DO NOTHING` and does not rewrite existing names.

**Fix:** migration `20270110000087_state_cu_federal_names.sql` renames the 1,186 rows that are both
state-chartered and confirmed by the website sweep. Each row changes only while it still has the old
name, and old names are saved to `backup_institution_names_20261129`. A read-only dry run on
2026-11-29 matched all 1,186, with no new name containing "Federal". Left out on purpose: 160
federally chartered rows (their legal name may include "Federal" even when the website omits it),
31 with no charter on file, and 7 whose proposed name was blank or malformed.

**Guard:** `scripts/integrity-check.sh` "state-chartered credit unions named Federal" (soft check).

**Not proven:** the roughly 290 state-chartered credit unions named Federal that the August sweep did
not cover (site unreachable, or the site itself uses "Federal"). They stay on the soft check's count
until a person or DB2's registry review settles them.
