#!/usr/bin/env bash
# Phase 62a CI guards.
# Usage: scripts/ci-guards.sh <subcommand>
# Subcommands:
#   sqlite-kill   Fail if any sqlite3|better-sqlite3|DB_PATH reference remains in runtime src.
#   modal-kill    Fail if runtime TypeScript/JavaScript/Edge code can call Modal endpoints.
#   legacy-kill   Fail if runtime TypeScript/JavaScript can call retired execution surfaces.
#   fee-read-model-kill
#                 Fail if product/runtime fee reads bypass published_fee_catalog.
#   script-kill   Fail if retired one-off data/process scripts are reintroduced.
#   config-kill   Fail if active CI/deploy/env-example config references retired surfaces.
#   edge-function-kill
#                 Fail if Supabase Edge Functions are tracked as a parallel runtime.
#   artifact-kill Fail if local agent worktrees or stale tool output are tracked.
#   provider-kill Fail if provider construction is bypassing src/lib/ai-provider.ts.
#   legacy-name-kill
#                 Fail if active code/docs reintroduce retired module names.
#   source-read-model-kill
#                 Fail if migrated read boundaries query crawl_* tables directly.
#   agent-source-contract-kill
#                 Fail if active document agents use crawler-era source column names.
#   fee-tier-contract-kill
#                 Fail if fee-tier agents use physical tier tables directly.
#   catalog-contract-kill
#                 Fail if published fee catalog consumers use crawler-era aliases.
#   legacy-data-contract-kill
#                 Fail if active app code uses crawler-era institution keys or physical data tables.
#   sql-placeholder-kill
#                 Fail if SQL placeholders are computed as $${params.length - N}; capture each one when it is pushed.
#   findings-file-kill
#                 Fail if docs/project/FINDINGS.md gains an entry dated after 2026-10-09, a findings/ file is misnamed,
#                 a finding this PR adds or changes has neither a **Guard:** nor an **Agent lesson:** line, or an
#                 **Agent lesson:** line names a lesson id that does not exist.
#   migration-lock-kill
#                 Fail if a migration newer than 20270110000071 locks a busy fee, source or run table
#                 (ALTER/LOCK/TRUNCATE TABLE, CREATE or DROP INDEX, a catalog view, a trigger, a policy)
#                 without first setting lock_timeout.
#   migration-claim-kill
#                 On a pull request run, fail if an open PR opened before this one adds a migration with the same
#                 number (asks GitHub; passes with a note when it cannot).
#   queue-owner-kill
#                 Fail if a migration creates a *_queue table that src/lib/agents/queue-registry.ts does not list
#                 (every queue has an owner agent, a size/age query and alarm limits).
#   heading-wrap-kill
#                 Fail if the site-wide or report-template rule that stops one-word heading lines is removed.
#   plausible-kill
#                 Fail if Plausible analytics (script, CSP host, env var, window.plausible) comes back.
#   brand-kill    Fail if src copy names the site as the product or references bankfeeindex.com (Fee Insight is the site; Bank Fee Index is the product).
#   prompt-kill   Fail if active .claude prompts point agents at retired tooling.
#   active-doc-kill
#                 Fail if current docs/plans contain stale runtime guidance.
#   migration-history-kill
#                 Fail if post-agentic-decommission migrations reintroduce retired runtime concepts.
#   financial-source-kill
#                 Fail if src reads institution_financial_records without a source filter (ffiec rows use other units).
#   runtime-ddl-kill
#                 Fail if non-test src code creates, alters or drops schema at runtime (schema comes from supabase/migrations).
#   bayes-manifest-kill
#                 Fail if a PR changes a Knox, Darwin, Hamilton, Magellan or Rosetta version constant that no Bayes manifest names.
#   guide-version-kill
#                 Fail if an agent's rules or reader version constant is not stated, at its current version, in that agent's AGENTS.md.
#   lesson-kill   Fail if an agent's role lessons (src/lib/agents/<agent>/role-lessons.ts) miss a field, name another
#                 agent, have a malformed id or date, reuse an id, or are not in the lesson registry. Prints each
#                 agent's lesson count.
#   lessons-index-kill
#                 Fail if docs/project/LESSONS.md misses a line for a findings/ file or a DECISIONS.md entry, links a
#                 finding on more than one line, links a finding or a DECISIONS.md date heading that does not exist,
#                 keeps a hand-kept count, or shows what a union merge leaves behind (a heading twice, a theme
#                 with no entries, a prose line twice, two adjacent prose lines opening with the same five words).
#                 Prints the finding and decision counts it computed.

set -euo pipefail

SUBCOMMAND="${1:-}"

sqlite_kill() {
  local include_dirs=("src")
  local exclude_paths=(
    ":(exclude)src/app/api/_archive"
    ":(exclude)src/**/node_modules/**"
  )

  # Use git grep if in a repo (faster + respects .gitignore), else plain grep.
  local hits=""
  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE 'better-sqlite3|sqlite3|DB_PATH' -- \
      "${include_dirs[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE 'better-sqlite3|sqlite3|DB_PATH' \
      --include='*.py' --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude-dir=__pycache__ --exclude-dir=node_modules \
      --exclude='SQLITE_AUDIT.md' \
      --exclude='test_sc4_no_sqlite.py' \
      "${include_dirs[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "sqlite-kill: runtime SQLite references remain:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "sqlite-kill: OK (zero matches in runtime src/)"
  exit 0
}

modal_kill() {
  local include_dirs=("src" "supabase/functions" ".github")
  local exclude_paths=(
    ":(exclude)src/**/node_modules/**"
  )
  local pattern='modal\.run|process\.env\.(OPS_RUN_URL|OPS_CANCEL_URL|MODAL_[A-Z0-9_]*|DARWIN_SIDECAR_URL|MAGELLAN_SIDECAR_URL|EXTRACT_SINGLE_URL)|MODAL_REPORT_URL|MODAL_DISCOVER_URL'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE "$pattern" -- \
      "${include_dirs[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude-dir=node_modules \
      "${include_dirs[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "modal-kill: runtime Modal endpoint/env references remain:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "modal-kill: OK (no runtime Modal endpoint/env references in src/, supabase/functions/, or .github/)"
  exit 0
}

legacy_kill() {
  local include_dirs=("src" "supabase/functions" ".github")
  local exclude_paths=(
    ":(exclude)src/**/node_modules/**"
    ":(exclude)src/**/*.test.ts"
    ":(exclude)src/**/*.test.tsx"
    ":(exclude)src/lib/execution-backend.ts"
    # Agent guidance docs name retired surfaces only to forbid them; they are not runtime code.
    ":(exclude)src/**/AGENTS.md"
  )
  local pattern='spawnJob\(|from ['\''"]@/lib/job-runner['\''"]|from ['\''"][^'\'']*/job-runner['\''"]|\bops_jobs\b|\bops_job_id\b|\bmodal_call_id\b|modalCallId|python -m fee_crawler|process\.env\.(OPS_RUN_URL|OPS_CANCEL_URL|MODAL_[A-Z0-9_]*|DARWIN_SIDECAR_URL|MAGELLAN_SIDECAR_URL|EXTRACT_SINGLE_URL)|modal\.run'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE "$pattern" -- \
      "${include_dirs[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude-dir=node_modules \
      "${include_dirs[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "legacy-kill: retired execution references remain in runtime src:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "legacy-kill: OK (no retired execution references in runtime src/, supabase/functions/, or .github/)"
  exit 0
}

fee_read_model_kill() {
  local include_dirs=("src" "supabase/functions")
  local exclude_paths=(
    ":(exclude)src/**/node_modules/**"
    ":(exclude)src/**/*.test.ts"
    ":(exclude)src/**/*.test.tsx"
  )
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE '\b(extracted_fees|published_fee_observations)\b' -- \
      "${include_dirs[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE '\b(extracted_fees|published_fee_observations)\b' \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude-dir=node_modules \
      "${include_dirs[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "fee-read-model-kill: runtime fee reads must use published_fee_catalog:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "fee-read-model-kill: OK (runtime reads use published_fee_catalog, not retired fee read models)"
  exit 0
}

script_kill() {
  local include_dirs=("scripts")
  local exclude_paths=(
    ":(exclude)scripts/ci-guards.sh"
    ":(exclude)scripts/check-admin-production-routes.mjs"
  )
  local pattern='fee_crawler|python3? -m fee_crawler|\bops_jobs\b|\bops_job_id\b|\bmodal_call_id\b|modalCallId|\bextracted_fees\b|process\.env\.(OPS_RUN_URL|OPS_CANCEL_URL|MODAL_[A-Z0-9_]*|DARWIN_SIDECAR_URL|MAGELLAN_SIDECAR_URL|EXTRACT_SINGLE_URL)|MODAL_REPORT_URL|modal\.run'
  local hits=""

  if [[ ! -d scripts ]]; then
    echo "script-kill: OK (scripts/ is absent)"
    exit 0
  fi

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE "$pattern" -- \
      "${include_dirs[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.py' --include='*.sh' \
      --exclude='ci-guards.sh' --exclude='check-admin-production-routes.mjs' \
      "${include_dirs[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "script-kill: retired data/process scripts remain:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "script-kill: OK (no retired data/process scripts)"
  exit 0
}

config_kill() {
  local include_paths=(
    ".env.example"
    ".github"
    "next.config.ts"
    "package.json"
    "supabase/functions"
    "vercel.json"
  )
  local exclude_paths=(
    ":(exclude).github/**/node_modules/**"
  )
  local pattern='fee_crawler|python3? -m fee_crawler|\bops_jobs\b|\bops_job_id\b|\bmodal_call_id\b|modalCallId|\bextracted_fees\b|process\.env\.(OPS_RUN_URL|OPS_CANCEL_URL|MODAL_[A-Z0-9_]*|DARWIN_SIDECAR_URL|MAGELLAN_SIDECAR_URL|EXTRACT_SINGLE_URL)|MODAL_REPORT_URL|MODAL_DISCOVER_URL|DARWIN_SIDECAR_URL|MAGELLAN_SIDECAR_URL|EXTRACT_SINGLE_URL|modal\.run'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE "$pattern" -- \
      "${include_paths[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.json' --include='*.yml' --include='*.yaml' --include='.env.example' \
      --exclude-dir=node_modules \
      "${include_paths[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "config-kill: active config references retired execution/data surfaces:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "config-kill: OK (no retired execution/data surfaces in active config)"
  exit 0
}

artifact_kill() {
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git ls-files -- \
      'fee_crawler/**' \
      'scripts/migrations/**' \
      '.claude/worktrees/**' \
      '.superpowers/**' \
      '.pytest_cache/**' \
      '.ruff_cache/**' \
      '__pycache__/**' \
      '*.pyc' \
      '*.pyo' \
      '*.db' \
      '*.sqlite' \
      '*.sqlite3' \
      | while IFS= read -r path; do
          [[ -e "$path" ]] && printf '%s\n' "$path"
        done \
      | sed '/^$/d' || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "artifact-kill: tracked local/legacy artifacts remain:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "artifact-kill: OK (no tracked local agent worktrees, stale tool output, or crawler artifacts)"
  exit 0
}

edge_function_kill() {
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git ls-files -- 'supabase/functions/**' \
      | while IFS= read -r path; do
          [[ -e "$path" ]] && printf '%s\n' "$path"
        done \
      | sed '/^$/d' || true)
  elif [[ -d supabase/functions ]]; then
    hits=$(find supabase/functions -type f | sort || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "edge-function-kill: Supabase Edge Functions remain as a parallel runtime:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "edge-function-kill: OK (no tracked Supabase Edge Function runtime)"
  exit 0
}

provider_kill() {
  local include_dirs=("src")
  local exclude_paths=(
    ":(exclude)src/lib/ai-provider.ts"
    ":(exclude)src/**/*.test.ts"
    ":(exclude)src/**/*.test.tsx"
    ":(exclude)src/**/node_modules/**"
  )
  local pattern='from ['\''"]@anthropic-ai/sdk['\''"]|from ['\''"]@ai-sdk/anthropic['\''"]|new Anthropic\('
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE "$pattern" -- \
      "${include_dirs[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude='ai-provider.ts' --exclude-dir=node_modules \
      "${include_dirs[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "provider-kill: direct provider construction/imports remain outside src/lib/ai-provider.ts:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "provider-kill: OK (provider construction is centralized in src/lib/ai-provider.ts)"
  exit 0
}

prompt_kill() {
  local include_paths=(
    ".claude/agents"
    ".claude/commands"
    ".claude/skills"
  )
  local pattern='fee_crawler|python3? -m fee_crawler|\bextracted_fees\b|crawler-db|data/crawler\.db|SQLite database|\bops_jobs\b|\bops_job_id\b|\bmodal_call_id\b|modalCallId|modal\.run|\bcrawl_targets\b|\bcrawl_results\b|\bcrawl_runs\b|\bcrawl_target_id\b|\bcrawl_result_id\b|\bagent_document_texts\b|\bfees_raw\b|\bfees_verified\b|\bfees_published\b|\bpublished_fee_observations\b'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- \
      "${include_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.md' --include='SKILL.md' \
      "${include_paths[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "prompt-kill: active .claude prompts still reference retired execution/data tooling:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "prompt-kill: OK (active .claude prompts do not point at retired tooling)"
  exit 0
}

active_doc_kill() {
  local include_paths=(
    "docs"
    ".planning"
    "README.md"
    ".impeccable.md"
  )
  local exclude_paths=(
    ":(exclude)docs/archive/**"
  )
  local pattern='data/crawler\.db|SQLite database|Fly\.io|Litestream|COMING_SOON|crawler-db|python3? -m fee_crawler|fee_crawler/'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- \
      "${include_paths[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.md' --include='*.mdx' \
      --exclude-dir=archive \
      "${include_paths[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "active-doc-kill: active docs/plans still contain stale runtime guidance:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "active-doc-kill: OK (current docs/plans do not contain stale runtime guidance)"
  exit 0
}

migration_history_kill() {
  local cutoff="20260813000200_provider_usage_agent_runs.sql"
  # Historical migrations were archived on 2026-08-16 (docs/archive/legacy-plans/2026-08/supabase-migration-drift-resolution-2026-08-16.md);
  # the cutoff file now lives in the archive but the ledger contract it enforces still applies.
  local cutoff_path="supabase/migrations/$cutoff"
  if [[ ! -f "$cutoff_path" ]]; then
    cutoff_path="docs/archive/supabase-migrations-2026-08-16/$cutoff"
  fi
  local pattern='fee_crawler|python3? -m fee_crawler|\bops_jobs\b|\bops_job_id\b|\bmodal_call_id\b|modalCallId|Modal workers|modal\.run|DARWIN_SIDECAR_URL|MAGELLAN_SIDECAR_URL|EXTRACT_SINGLE_URL'
  local hits=""

  if [[ -d supabase/migrations ]]; then
    while IFS= read -r file; do
      local base
      base="$(basename "$file")"
      if [[ "$base" > "$cutoff" ]]; then
        local file_hits
        file_hits=$(grep -nE "$pattern" "$file" 2>/dev/null | sed "s#^#$file:#" || true)
        if [[ -n "$file_hits" ]]; then
          hits="${hits}${file_hits}"$'\n'
        fi
      fi
    done < <(find supabase/migrations -maxdepth 1 -type f -name '*.sql' | sort)
  fi

  if [[ -n "$hits" ]]; then
    echo "migration-history-kill: post-agentic-decommission migrations reference retired runtime concepts:" >&2
    echo "$hits" >&2
    exit 1
  fi

  if ! grep -q 'DROP TABLE IF EXISTS ops_jobs' "$cutoff_path"; then
    echo "migration-history-kill: $cutoff must drop retired ops_jobs" >&2
    exit 1
  fi

  if ! grep -q 'DROP COLUMN IF EXISTS modal_call_id' "$cutoff_path"; then
    echo "migration-history-kill: $cutoff must drop retired modal_call_id columns" >&2
    exit 1
  fi

  echo "migration-history-kill: OK (post-agentic migration history stays clean)"
  exit 0
}

legacy_name_kill() {
  local include_paths=("src" "CLAUDE.md" ".planning" "docs/plans" "README.md")
  local exclude_paths=(
    ":(exclude)src/**/node_modules/**"
  )
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nF 'crawler-db' -- \
      "${include_paths[@]}" "${exclude_paths[@]}" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnF 'crawler-db' \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.md' \
      --exclude-dir=node_modules --exclude-dir=archive \
      "${include_paths[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "legacy-name-kill: retired data module name remains in active code/docs:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "legacy-name-kill: OK (no active crawler-db module references)"
  exit 0
}

source_read_model_kill() {
  local pattern='(FROM|JOIN|UPDATE|INSERT INTO|DELETE FROM)[[:space:]]+(public\.)?(crawl_targets|crawl_results|crawl_runs)\b'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- src | grep -v '^Binary file' || true)
  else
    hits=$(grep -R -nE "$pattern" src 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "source-read-model-kill: app code still queries crawl_* source tables directly:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "source-read-model-kill: OK (app code uses agentic source contracts)"
  exit 0
}

agent_source_contract_kill() {
  local include_paths=(
    "src/lib/agents/magellan/discovery.ts"
    "src/lib/agents/magellan/fetch.ts"
    "src/lib/agents/rosetta/read.ts"
    "src/lib/agents/knox/extract.ts"
    "src/lib/agents/run-store.ts"
  )
  local pattern='crawl_result_id|crawl_target_id|agent_document_texts'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- "${include_paths[@]}" | grep -v '^Binary file' || true)
  else
    hits=$(grep -nE "$pattern" "${include_paths[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "agent-source-contract-kill: active document agents still use crawler-era source names:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "agent-source-contract-kill: OK (document agents use semantic source names)"
  exit 0
}

fee_tier_contract_kill() {
  local include_paths=(
    "src/lib/agents/knox/extract.ts"
    "src/lib/agents/darwin/verify.ts"
    "src/lib/agents/hamilton/publish.ts"
    "src/lib/agents/run-store.ts"
  )
  local pattern='fees_raw|fees_verified|fees_published|crawl_event_id'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- "${include_paths[@]}" | grep -v '^Binary file' || true)
  else
    hits=$(grep -nE "$pattern" "${include_paths[@]}" 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "fee-tier-contract-kill: fee-tier agents still use physical tier tables or crawler-era lineage names:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "fee-tier-contract-kill: OK (fee-tier agents use semantic tier contracts)"
  exit 0
}

catalog_contract_kill() {
  local hits=""
  local file
  local pattern='\b(ef|e)\.crawl_target_id\b|SELECT[\s\S]{0,300}\bcrawl_target_id\b[\s\S]{0,300}FROM[[:space:]]+published_fee_catalog|FROM[[:space:]]+published_fee_catalog[\s\S]{0,300}\b(WHERE|AND|OR|GROUP BY|ORDER BY)[[:space:]]+(ef\.)?crawl_target_id\b'

  if git rev-parse --git-dir >/dev/null 2>&1; then
    while IFS= read -r file; do
      if perl -0ne "exit 0 if /$pattern/s; exit 1" "$file"; then
        hits+="${file}"$'\n'
      fi
    done < <(git ls-files --cached --others --exclude-standard -- src \
      | grep -E '\.(ts|tsx|js|mjs)$' \
      | grep -Ev '(^|/)(node_modules|__tests__)/|\.test\.(ts|tsx)$' || true)
  else
    while IFS= read -r file; do
      if perl -0ne "exit 0 if /$pattern/s; exit 1" "$file"; then
        hits+="${file}"$'\n'
      fi
    done < <(find src -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.mjs' \) \
      | grep -Ev '(^|/)(node_modules|__tests__)/|\.test\.(ts|tsx)$' || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "catalog-contract-kill: published_fee_catalog consumers must use institution_id, not crawl_target_id:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "catalog-contract-kill: OK (published fee catalog consumers use institution_id)"
  exit 0
}

legacy_data_contract_kill() {
  local hits=""
  local pattern='\bcrawl_(target|result|run|event)_id\b|\bcrawl(Target|Result|Run|Event)Id\b|\b(institution_financials|institution_complaints|branch_deposits|fee_change_events|fee_snapshots|analysis_results|fee_alert_subscriptions|agent_run_results|gold_standard_fees)\b'

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- \
      src \
      ":(exclude)src/**/*.test.ts" \
      ":(exclude)src/**/*.test.tsx" \
      ":(exclude)src/**/__tests__/**" \
      | grep -v '^Binary file' || true)
  else
    hits=$(grep -R -nE "$pattern" src \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude='*.test.ts' --exclude='*.test.tsx' \
      --exclude-dir='__tests__' --exclude-dir='node_modules' 2>/dev/null || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "legacy-data-contract-kill: active app code must use semantic institution_id views/functions:" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "legacy-data-contract-kill: OK (active app code uses semantic institution data contracts)"
  exit 0
}

brand_kill() {
  # Fee Insight is the site/company; Bank Fee Index is the product. Block copy that
  # names the site as the product, and stale bankfeeindex.com web references.
  # Also blocks identifiers from another brand (e.g. a crawler User-Agent naming it).
  # Allowed: hello@bankfeeindex.com (SENDING_EMAIL, the verified sending address) and the redirect in src/proxy.ts.
  local pattern='(AiBI-|theaibankinginstitute|\| Bank Fee Index["'"'"'`]|- Bank Fee Index["'"'"'`]|— Bank Fee Index["'"'"'`]|siteName: "Bank Fee Index"|Hamilton — Bank Fee Index|Welcome to Bank Fee Index|(https?://)?(www\.)?bankfeeindex\.com)'
  local hits=""

  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep --untracked -nE "$pattern" -- \
      'src' ':(exclude)src/proxy.ts' ':(exclude)src/proxy.test.ts' ':(exclude)src/**/*.test.ts' ':(exclude)src/**/*.test.tsx' \
      | grep -v '^Binary file' | grep -v 'hello@bankfeeindex\.com' || true)
  else
    hits=$(grep -rnE "$pattern" \
      --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude='proxy.ts' --exclude='proxy.test.ts' --exclude='*.test.ts' --exclude='*.test.tsx' \
      --exclude-dir=node_modules src 2>/dev/null | grep -v 'hello@bankfeeindex\.com' || true)
  fi

  if [[ -n "$hits" ]]; then
    echo "brand-kill: site named as the product or stale bankfeeindex.com reference (Fee Insight is the site; Bank Fee Index is the product):" >&2
    echo "$hits" >&2
    exit 1
  fi

  echo "brand-kill: OK (no site-as-product brand regressions)"
  exit 0
}

sql_placeholder_kill() {
  # A placeholder computed from the end of the params array breaks silently when a later
  # change pushes more params before it is used (the 4 Oct 2026 Rosetta read outage).
  local pattern='\$\$\{params\.length[[:space:]]*-'
  local hits=""
  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -nE "$pattern" -- src | grep -v '^Binary file' || true)
  else
    hits=$(grep -rnE "$pattern" --include='*.ts' --include='*.tsx' src 2>/dev/null || true)
  fi
  # Comments may name the pattern.
  hits=$(printf '%s\n' "$hits" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|\*)' | grep -v '^$' || true)
  if [[ -n "$hits" ]]; then
    echo "sql-placeholder-kill: capture each placeholder when its param is pushed, e.g. const p = \`\$\${params.push(value)}\`:" >&2
    echo "$hits" >&2
    exit 1
  fi
  echo "sql-placeholder-kill: OK (no placeholders computed from params.length - N)"
}

runtime_ddl_kill() {
  # Schema comes from supabase/migrations only. Request code that runs CREATE/ALTER/DROP
  # TABLE/INDEX/... drifts from the migrated schema and writes on a public read (#2234).
  # Tests may build throwaway tables; *.test.ts(x) files are skipped.
  # Git's macOS ERE engine does not recognize \b; keep identifier boundaries portable (#2392).
  local pattern='(^|[^[:alnum:]_])(create|alter|drop)[[:space:]]+(or[[:space:]]+replace[[:space:]]+)?(unique[[:space:]]+)?(temp(orary)?[[:space:]]+)?(table|index|schema|extension|type|view|materialized[[:space:]]+view|trigger|sequence|function)([^[:alnum:]_]|$)'
  local hits=""
  if git rev-parse --git-dir >/dev/null 2>&1; then
    hits=$(git grep -niE "$pattern" -- 'src/*.ts' 'src/*.tsx' 'src/*.js' 'src/*.mjs' \
      ':(exclude)src/**/*.test.ts' ':(exclude)src/**/*.test.tsx' | grep -v '^Binary file' || true)
  else
    hits=$(grep -rniE "$pattern" --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
      --exclude='*.test.ts' --exclude='*.test.tsx' src 2>/dev/null || true)
  fi
  # Comments may name the pattern.
  hits=$(printf '%s\n' "$hits" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|\*)' | grep -v '^$' || true)
  if [[ -n "$hits" ]]; then
    echo "runtime-ddl-kill: schema belongs in supabase/migrations, not in request code; remove the DDL (a missing table needs a migration James approves):" >&2
    echo "$hits" >&2
    exit 1
  fi
  echo "runtime-ddl-kill: OK (no runtime DDL in src)"
}

migration_claim_kill() {
  # migration-version-kill sees only this branch, so two open PRs can each add the same next
  # number and both pass; 068 and 070-074 collided that way across seven PRs in Oct 2026, and the
  # second to merge stops Supabase's deploy (Foundation tracker #1048). On a pull request run this
  # asks GitHub which migration numbers the open PRs opened before this one add, and fails when
  # this PR adds one of them. The earlier PR keeps the number; this one renumbers above both. An
  # earlier PR that takes a number after a later one went green is caught by migration-version-kill
  # once either merges, since the other must merge main before it merges.
  # Needs PR_NUMBER, GITHUB_REPOSITORY and a gh with GH_TOKEN; without them, or when GitHub does
  # not answer, it says so and passes, since main's own copy is still checked by migration-version-kill.
  local pr="${PR_NUMBER:-}" repo="${GITHUB_REPOSITORY:-}" mine other theirs n file number clashes="" unread="" checked=0
  if [[ -z "$pr" || -z "$repo" ]] || ! command -v gh >/dev/null 2>&1; then
    echo "migration-claim-kill: OK (not a pull request run with gh; skipped)"
    return 0
  fi
  added_migrations() {
    gh api --paginate "repos/${repo}/pulls/$1/files?per_page=100" \
      --jq '.[] | select(.status == "added") | .filename | select(test("^supabase/migrations/[^/]+[.]sql$"))'
  }
  if ! mine=$(added_migrations "$pr"); then
    echo "migration-claim-kill: OK (could not read this PR's files from GitHub; skipped)"
    return 0
  fi
  if [[ -z "$mine" ]]; then
    echo "migration-claim-kill: OK (this PR adds no migration)"
    return 0
  fi
  if ! other=$(gh api --paginate "repos/${repo}/pulls?state=open&per_page=100" --jq '.[].number'); then
    echo "migration-claim-kill: OK (could not list open PRs from GitHub; skipped)"
    return 0
  fi
  for n in $other; do
    [[ "$n" =~ ^[0-9]+$ && "$n" -lt "$pr" ]] || continue
    if ! theirs=$(added_migrations "$n"); then
      unread+=" #${n}"
      continue
    fi
    checked=$((checked + 1))
    while read -r file; do
      [[ -n "$file" ]] || continue
      number=$(basename "$file" | cut -d_ -f1)
      if printf '%s\n' "$mine" | sed 's|.*/||' | cut -d_ -f1 | grep -qxF "$number"; then
        clashes+="${number}: also added by open PR #${n} (${file})"$'\n'
      fi
    done <<< "$theirs"
  done
  if [[ -n "$clashes" ]]; then
    echo "migration-claim-kill: an earlier open PR already adds this migration number; renumber this PR's file above every number on main and in open PRs:" >&2
    printf '%s' "$clashes" >&2
    exit 1
  fi
  echo "migration-claim-kill: OK (no earlier open PR adds this PR's migration numbers; ${checked} checked${unread:+; could not read${unread}})"
}

migration_version_kill() {
  # Supabase records each migration by the number before the first underscore and applies
  # files in number order. Two files with one number, or a file numbered below what prod has
  # already applied, stop a deploy. The eight-digit numbers are the April-May 2026 history;
  # every newer file uses fourteen digits, one higher than the highest file already here.
  local dir="supabase/migrations"
  [[ -d "$dir" ]] || { echo "migration-version-kill: OK (no $dir)"; return 0; }
  local bad dupes
  bad=$(find "$dir" -maxdepth 1 -type f -name '*.sql' -print | sed 's|.*/||' | sort \
    | grep -vE '^(2026[0-9]{4}|[0-9]{14})_[a-z0-9_]+\.sql$' || true)
  bad+=$(find "$dir" -maxdepth 1 -type f -name '*.sql' -print | sed 's|.*/||' | sort \
    | awk -F_ 'length($1) == 8 && $1 > "20260517"' || true)
  dupes=$(find "$dir" -maxdepth 1 -type f -name '*.sql' -print | sed 's|.*/||' | cut -d_ -f1 | sort | uniq -d)
  if [[ -n "$bad" || -n "$dupes" ]]; then
    echo "migration-version-kill: migration file names must be <14-digit number>_<snake_name>.sql with a unique number:" >&2
    [[ -n "$bad" ]] && echo "$bad" >&2
    [[ -n "$dupes" ]] && echo "duplicate numbers: $dupes" >&2
    exit 1
  fi
  echo "migration-version-kill: OK (unique, well-formed migration numbers)"
}

findings_file_kill() {
  # Every PR used to add its finding at the top of docs/project/FINDINGS.md, so parallel PRs
  # conflicted on the same lines (2026-10-09). New findings are one file each in
  # docs/project/findings/, named YYYY-MM-DD-short-slug.md; FINDINGS.md keeps entries through
  # 2026-10-09 and takes no new ones.
  local late bad
  late=$(grep -nE '^## [0-9]{4}-[0-9]{2}-[0-9]{2}' docs/project/FINDINGS.md \
    | awk -F'## ' '{ d = substr($2, 1, 10); if (d > "2026-10-09") print }' || true)
  bad=$(find docs/project/findings -maxdepth 1 -type f ! -name README.md -print 2>/dev/null | sed 's|.*/||' \
    | grep -vE '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*\.md$' || true)
  if [[ -n "$late" || -n "$bad" ]]; then
    echo "findings-file-kill: add each new finding as docs/project/findings/YYYY-MM-DD-short-slug.md (see docs/project/findings/README.md), not in FINDINGS.md:" >&2
    [[ -n "$late" ]] && echo "$late" >&2
    [[ -n "$bad" ]] && echo "misnamed: $bad" >&2
    exit 1
  fi
  # A lesson nothing enforces happens again (#1108). A finding this PR adds or changes names what
  # stops a repeat: a **Guard:** line (the test, CI guard, scorecard alarm or checklist line) or,
  # when an agent caused it, an **Agent lesson:** <agent>/<lesson-id> line naming a lesson in that
  # agent's role-lessons.ts (James, 2026-10-20). Compares the PR with its base, like api-docs-kill;
  # findings already on main are only counted (src/lib/findings-audit.ts lists them).
  local guard_re='^\*\*Guard:\*\*[[:space:]]*[^[:space:]]'
  local lesson_re='^\*\*Agent lesson:\*\*[[:space:]]*[^[:space:]]'
  local base_ref="" changed unguarded="" unknown="" old f ref agent id
  # Every lesson a finding names must exist, changed in this PR or not.
  while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    f="${line%%:*}"
    for ref in $(printf '%s' "${line#*:}" | sed -E 's/^\*\*Agent lesson:\*\*//; s/[`,]/ /g'); do
      agent="${ref%%/*}"
      id="${ref#*/}"
      if [[ "$ref" != */* || ! -f "src/lib/agents/${agent}/role-lessons.ts" ]] \
        || ! grep -qF "id: \"${id}\"," "src/lib/agents/${agent}/role-lessons.ts"; then
        unknown+="${f}: ${ref}"$'\n'
      fi
    done
  done < <(grep -HE "$lesson_re" docs/project/findings/*.md 2>/dev/null | grep -v '^docs/project/findings/README\.md:' || true)
  if [[ -n "$unknown" ]]; then
    echo "findings-file-kill: an '**Agent lesson:**' line must name <agent>/<lesson-id> from src/lib/agents/<agent>/role-lessons.ts:" >&2
    printf '%s' "$unknown" >&2
    exit 1
  fi
  if [[ -n "${GITHUB_BASE_REF:-}" ]]; then
    git fetch --no-tags --quiet --depth=1 origin "$GITHUB_BASE_REF" 2>/dev/null && base_ref="FETCH_HEAD"
  elif git rev-parse --quiet --verify origin/main >/dev/null; then
    base_ref=$(git merge-base origin/main HEAD 2>/dev/null) || base_ref="origin/main"
  fi
  if [[ -z "$base_ref" ]]; then
    echo "findings-file-kill: no base branch to compare with; new-finding guard check skipped"
  else
    changed=$(git diff --name-only --diff-filter=AMR "$base_ref" -- 'docs/project/findings/*.md' 2>/dev/null \
      | grep -v '/README\.md$' || true)
    for f in $changed; do
      [[ -f "$f" ]] || continue
      grep -qE "$guard_re" "$f" || grep -qE "$lesson_re" "$f" || unguarded+="$f"$'\n'
    done
    if [[ -n "$unguarded" ]]; then
      echo "findings-file-kill: each new or changed finding needs a '**Guard:**' line (the test, CI guard, scorecard alarm or checklist line that catches a repeat) or an '**Agent lesson:** <agent>/<lesson-id>' line (see docs/project/findings/README.md):" >&2
      printf '%s' "$unguarded" >&2
      exit 1
    fi
  fi
  old=$(find docs/project/findings -maxdepth 1 -type f -name '*.md' ! -name README.md \
    -exec grep -LE "${guard_re}|${lesson_re}" {} + 2>/dev/null | wc -l | tr -d ' ' || true)
  echo "findings-file-kill: OK (new and changed findings are one file each in docs/project/findings/ and name their guard or lesson; ${old} older findings name neither)"
}

migration_lock_kill() {
  # Migration 20270110000048 queued every read of raw_fee_observations and both catalog views
  # behind its ALTER until its own `SET lock_timeout = '5s'` cancelled it, while a pipeline step
  # held the table (2026-10-15-migration-lock-timeout). That timeout is what kept the queue to 5
  # seconds: a migration that locks a busy table sets lock_timeout before its first locking
  # statement, so it fails fast and is retried instead of queueing reads without limit (DECISIONS,
  # Oct 15: no pipeline pause). Files numbered up to $from are applied history and are not re-checked.
  local from="20270110000071" names busy index_names drop_index="" stmt timeout problems="" file number flat first set_at
  names='raw_fee_observations|verified_fee_observations|published_fee_records|published_fee_catalog|published_fee_rate_catalog|institution_sources|source_documents|agent_source_texts|agent_runs|agent_run_steps|agent_run_events'
  busy="(\"?public\"?\\.)?\"?(${names})\"?([^a-z0-9_]|\$)"
  # One line per file, lower case, -- and /* */ comments dropped, so a statement split over lines
  # still matches. One pass reads quotes and both comment kinds in order, so `--` inside a block
  # comment or a string, and `/*` after `--`, are read as Postgres reads them (block comments nest).
  flatten() {
    perl -0777 -pe 's{(\x27[^\x27]*\x27)|--[^\n]*|(?<c>/\*(?:[^/*]++|/(?!\*)|\*(?!/)|(?&c))*+\*/)}{defined $1 ? $1 : " "}ge' "$1" \
      | tr '\n' ' ' | tr '[:upper:]' '[:lower:]' | tr -s '[:space:]' ' '
  }
  # Indexes on the busy tables, from every migration, so DROP INDEX on one of them is caught too.
  index_names=$(for file in supabase/migrations/*.sql; do [[ -f "$file" ]] && flatten "$file"; echo; done \
    | grep -oE "create (unique )?index (concurrently )?(if not exists )?[a-z0-9_.\"]+ on (only )?${busy}" \
    | sed -E 's/^create (unique )?index (concurrently )?(if not exists )?([a-z0-9_."]+) on .*/\4/; s/"//g; s/^public\.//' \
    | sort -u | paste -sd'|' - || true)
  [[ -n "$index_names" ]] && drop_index="|drop index (concurrently )?(if exists )?(\"?public\"?\\.)?\"?(${index_names})\"?([^a-z0-9_]|\$)"
  # A foreign key to a busy table (REFERENCES) takes a SHARE ROW EXCLUSIVE lock on it, and DROP
  # TABLE an ACCESS EXCLUSIVE one, so both count as locking statements.
  stmt="(^|[^a-z0-9_])((alter table (if exists )?(only )?|lock (table )?(only )?|(create|drop) (or replace )?(materialized )?view (if exists )?|alter (materialized )?view (if exists )?|create (unique )?index [^;]* on (only )?|(create|drop) trigger [^;]* on |(create|alter|drop) policy [^;]* on (only )?|truncate (table )?(only )?([^;]*[ ,])?|drop table (if exists )?([^;]*[ ,])?|references )${busy}${drop_index})"
  # A top-level SET (not RESET, not a function's SET clause) or set_config(), also from a DO block,
  # to a value above zero.
  timeout="((^ ?|; ?)set (local )?lock_timeout ?(=|to) ?|(^ ?|; ?|begin )(select|perform) set_config ?\\( ?'lock_timeout' ?, ?)'?0*([1-9]|\\.0*[1-9])"
  for file in supabase/migrations/*.sql; do
    [[ -f "$file" ]] || continue
    number=$(basename "$file" | cut -d_ -f1)
    [[ ${#number} -eq 14 && "$number" > "$from" ]] || continue
    flat=$(flatten "$file")
    first=$(printf '%s' "$flat" | grep -boE "$stmt" | head -1 | cut -d: -f1 || true)
    [[ -n "$first" ]] || continue
    set_at=$(printf '%s' "$flat" | grep -boE "$timeout" | head -1 | cut -d: -f1 || true)
    if [[ -z "$set_at" || "$set_at" -gt "$first" ]]; then
      problems+="${file}"$'\n'
    fi
  done
  if [[ -n "$problems" ]]; then
    echo "migration-lock-kill: a migration that locks a busy fee, source or run table sets lock_timeout (e.g. SET lock_timeout = '10s';) before its first locking statement, so it fails fast instead of queueing every read; confirm on prod that it applied (2026-10-15-migration-lock-timeout):" >&2
    printf '%s' "$problems" >&2
    exit 1
  fi
  echo "migration-lock-kill: OK (migrations after ${from} that lock a busy table set lock_timeout first)"
}

queue_owner_kill() {
  # Every queue has an owner and an alarm (#1108). A migration that creates a *_queue table must
  # have that table listed in an entry's `tables` in src/lib/agents/queue-registry.ts, which gives
  # it an owner agent, a read-only size/age query, an age limit and a growth window that the daily
  # scoreboard alarms on. Reads only the files.
  local registry="src/lib/agents/queue-registry.ts" missing="" table tables
  tables=$(grep -hoiE 'create[[:space:]]+table[[:space:]]+(if[[:space:]]+not[[:space:]]+exists[[:space:]]+)?(public\.)?"?[a-z0-9_]+_queue"?' \
    supabase/migrations/*.sql 2>/dev/null | sed -E 's/.*[[:space:].]"?([a-zA-Z0-9_]+)"?$/\1/' | tr '[:upper:]' '[:lower:]' | sort -u || true)
  for table in $tables; do
    grep -qE "tables: \[[^]]*\"${table}\"" "$registry" 2>/dev/null || missing+="${table}"$'\n'
  done
  if [[ -n "$missing" ]]; then
    echo "queue-owner-kill: add each queue table to an entry in ${registry} (owner, size/age query, age limit, growth window):" >&2
    printf '%s' "$missing" >&2
    exit 1
  fi
  echo "queue-owner-kill: OK ($(printf '%s\n' "$tables" | grep -c . || true) queue tables, each with an owner and an alarm in ${registry})"
}

bayes_manifest_kill() {
  # A version that makes an agent redo old records needs a Bayes manifest in the same PR (#1120),
  # so the ledger can count what the older version left behind. Compares the PR with its base:
  # every version constant this PR adds or changes in an agent that owns reruns must be named in
  # src/lib/agents/bayes/manifests.ts (a manifest, or VERSIONS_WITHOUT_REPLAY with the reason) or,
  # for registry parsers, in REGISTRY_PARSER_VERSIONS (registry-scheduler.ts), which Bayes reads.
  local base_ref="" missing="" checked=0 name
  if [[ -n "${GITHUB_BASE_REF:-}" ]]; then
    git fetch --no-tags --quiet --depth=1 origin "$GITHUB_BASE_REF" 2>/dev/null && base_ref="FETCH_HEAD"
  elif git rev-parse --quiet --verify origin/main >/dev/null; then
    # Locally, diff against the merge base, not origin/main itself: a branch cut before main
    # bumped a version would otherwise look as if it changed that version back (#1434). CI runs
    # on the merge ref and keeps the FETCH_HEAD path above. scripts/ci-guards.test.ts runs both
    # cases. With no merge base (a shallow clone), say so and fall back to origin/main.
    if ! base_ref=$(git merge-base origin/main HEAD 2>/dev/null); then
      echo "bayes-manifest-kill: note: no merge base with origin/main (shallow clone?); comparing with origin/main, so a version main changed since this branch was cut can show up here" >&2
      base_ref="origin/main"
    fi
  fi
  if [[ -z "$base_ref" ]]; then
    echo "bayes-manifest-kill: OK (no base branch to compare with; skipped)"
    return 0
  fi
  while read -r name; do
    [[ -n "$name" ]] || continue
    checked=$((checked + 1))
    grep -qw "$name" src/lib/agents/bayes/manifests.ts src/lib/agents/registry-scheduler.ts || missing+="${name}"$'\n'
  done < <(
    git diff "$base_ref" -- 'src/lib/agents/knox' 'src/lib/agents/darwin' 'src/lib/agents/hamilton' \
        'src/lib/agents/magellan' 'src/lib/agents/rosetta' ':(exclude)*.test.ts' 2>/dev/null \
      | grep -oE '^\+export const [A-Z0-9_]+ = (\{ strategy: "[^"]+", version: [0-9]+ \}( as const)?|[0-9]+);' \
      | sed -E 's/^\+export const ([A-Z0-9_]+) = .*/\1/' \
      | grep -E '(VERSION|STRATEGY)' | grep -vE '(BELOW|AFTER)_?VERSION' | sort -u || true
  )
  if [[ -n "$missing" ]]; then
    echo "bayes-manifest-kill: name each changed version in src/lib/agents/bayes/manifests.ts (a manifest, or VERSIONS_WITHOUT_REPLAY with the reason):" >&2
    printf '%s' "$missing" >&2
    exit 1
  fi
  echo "bayes-manifest-kill: OK (${checked} changed version constants have a Bayes manifest)"
}

guide_version_kill() {
  # Every review on 2026-10-12 found a guide that had drifted from the code (#1109). Each
  # one-line version constant in an agent folder (`X_VERSION = 3` or
  # `X_STRATEGY = { strategy: "...", version: 3 }`) must appear in that agent's AGENTS.md
  # on a line that names it and its current version ("`X_STRATEGY` ... v3").
  local missing="" checked=0 dir agent guide name version
  for dir in src/lib/agents/*/; do
    agent=$(basename "$dir")
    guide="${dir}AGENTS.md"
    [[ -f "$guide" ]] || continue
    while read -r name version; do
      [[ -n "$name" ]] || continue
      checked=$((checked + 1))
      grep -qE "\`${name}\`.*\bv${version}([^0-9]|$)" "$guide" || missing+="${guide}: ${name} v${version}"$'\n'
    done < <(
      grep -rhoE --include='*.ts' --exclude='*.test.ts' \
        '^export const [A-Z0-9_]+ = (\{ strategy: "[^"]+", version: [0-9]+ \}( as const)?|[0-9]+);' "$dir" 2>/dev/null \
        | sed -E 's/^export const ([A-Z0-9_]+) = (\{ strategy: "[^"]+", version: ([0-9]+) \}( as const)?|([0-9]+));/\1 \3\5/' \
        | grep -E '^[A-Z0-9_]*(VERSION|STRATEGY)[A-Z0-9_]* ' | grep -vE '(BELOW|AFTER)_?VERSION' || true
    )
  done
  if [[ -n "$missing" ]]; then
    echo "guide-version-kill: update the agent's AGENTS.md \"Current versions\" table for:" >&2
    printf '%s' "$missing" >&2
    exit 1
  fi
  echo "guide-version-kill: OK (${checked} version constants match their agent guides)"
}

heading_wrap_kill() {
  # Headings must never wrap one word onto its own line (James, 5 Oct 2026). The rule lives
  # once in the global stylesheet and once in the report template; per-page fixes drift.
  local missing=""
  for file in src/app/globals.css Reports/studio/template.html; do
    tr '\n' ' ' < "$file" | grep -qE 'h1, h2, h3, h4 \{[[:space:]]*text-wrap: ?balance' || missing+="$file"$'\n'
  done
  if [[ -n "$missing" ]]; then
    echo "heading-wrap-kill: keep 'h1, h2, h3, h4 { text-wrap: balance; }' (no one-word heading lines) in:" >&2
    printf '%s' "$missing" >&2
    exit 1
  fi
  echo "heading-wrap-kill: OK (headings balance their lines site-wide and in reports)"
}

plausible_kill() {
  # Fee Insight does not use Plausible (James, 5 Oct 2026). Its script, CSP host, env var and
  # window.plausible calls were removed; keep them out so no one is asked to set it up again.
  # Matches only Plausible identifiers, not the English word "plausible" (fee ranges).
  local hits
  hits=$(grep -rnE 'plausible\.io|window\.plausible|PLAUSIBLE_|data-domain=' \
    src next.config.ts .env.example AGENTS.md CLAUDE.md 2>/dev/null || true)
  if [[ -n "$hits" ]]; then
    echo "plausible-kill: Plausible is not used; remove these references:" >&2
    echo "$hits" >&2
    exit 1
  fi
  echo "plausible-kill: OK (no Plausible analytics references)"
}

financial_source_kill() {
  # institution_financial_records holds ffiec rows in other units that duplicate fdic quarters
  # (src/lib/data-store/financial-sources.ts). Every FROM/JOIN of the table in src/ must filter
  # by source within the next eight lines: source = / source IN, or the shared helper.
  local hits="" file files=()
  while IFS= read -r file; do
    files+=("$file")
  done < <(grep -rlE '(FROM|JOIN)[[:space:]]+institution_financial_records' \
    --include='*.ts' --include='*.tsx' --exclude='*.test.ts' --exclude='*.test.tsx' src 2>/dev/null || true)
  if [[ ${#files[@]} -gt 0 ]]; then
    hits=$(awk '
      function flush() { if (pending && !ok) printf "%s:%d: %s\n", name, start, text; pending = 0 }
      FNR == 1 { flush() }
      {
        if (pending && FNR - start > 8) flush()
        if ($0 ~ /(FROM|JOIN)[[:space:]]+institution_financial_records/) {
          flush(); pending = 1; ok = 0; start = FNR; text = $0; name = FILENAME
        }
        if (pending && $0 ~ /source[[:space:]]*(=|IN[[:space:]])|SAME_SCALE_SOURCES|financialSourceFilter|FINANCIAL_SOURCES/) ok = 1
      }
      END { flush() }
    ' "${files[@]}")
  fi
  if [[ -n "$hits" ]]; then
    echo "financial-source-kill: reads of institution_financial_records must filter to source IN ('fdic', 'ncua') (see src/lib/data-store/financial-sources.ts):" >&2
    echo "$hits" >&2
    exit 1
  fi
  echo "financial-source-kill: OK (every institution_financial_records read filters by source)"
}

api_docs_kill() {
  # James 2026-10-17: any change to the API updates its docs. src/lib/api-docs-sync.test.ts checks
  # that every route, query parameter and connector tool is in the OpenAPI spec and on /api-docs;
  # this guard makes each PR that changes the API also bump API_VERSION (src/lib/api-v1.ts), the
  # version the spec and the connector report, so callers can tell the docs moved. Compares the PR
  # with its base, like bayes-manifest-kill.
  local base_ref="" changed version_file="src/lib/api-v1.ts"
  if [[ -n "${GITHUB_BASE_REF:-}" ]]; then
    git fetch --no-tags --quiet --depth=1 origin "$GITHUB_BASE_REF" 2>/dev/null && base_ref="FETCH_HEAD"
  elif git rev-parse --quiet --verify origin/main >/dev/null; then
    base_ref=$(git merge-base origin/main HEAD 2>/dev/null) || base_ref="origin/main"
  fi
  if [[ -z "$base_ref" ]]; then
    echo "api-docs-kill: OK (no base branch to compare with; skipped)"
    return 0
  fi
  changed=$(git diff --name-only "$base_ref" -- 'src/app/api/v1' 'src/lib/api-v1*.ts' \
      'src/lib/peer-set-dimensions.ts' ':(exclude)*.test.ts' 2>/dev/null || true)
  if [[ -z "$changed" ]]; then
    echo "api-docs-kill: OK (no API change)"
    return 0
  fi
  if ! git diff "$base_ref" -- "$version_file" 2>/dev/null | grep -qE '^\+export const API_VERSION = "'; then
    echo "api-docs-kill: this PR changes the API; update the spec and /api-docs, then bump API_VERSION in ${version_file}:" >&2
    echo "$changed" >&2
    exit 1
  fi
  echo "api-docs-kill: OK (API changed and API_VERSION moved)"
}

lesson_kill() {
  # Issues become lessons for the agents, not only checks (James, 2026-10-20; DECISIONS). Each
  # pipeline agent keeps its role lessons in src/lib/agents/<agent>/role-lessons.ts. Every file is
  # in the registry, every lesson has all its fields, names its own agent, has a well-formed id
  # and date, and no id is used twice. Reads only the files, so it needs no GitHub access.
  local registry="src/lib/agents/learning/lesson-registry.ts"
  local allowed=" atlas magellan hoovie rosetta knox darwin gutenberg hamilton deming "
  local problems="" ids="" files=0 lessons=0 file agent count field n line dup per_agent=""
  for file in src/lib/agents/*/role-lessons.ts; do
    [[ -f "$file" ]] || continue
    files=$((files + 1))
    agent=$(basename "$(dirname "$file")")
    [[ "$allowed" == *" ${agent} "* ]] || problems+="${file}: ${agent} is not a pipeline agent that keeps role lessons"$'\n'
    grep -q "@/lib/agents/${agent}/role-lessons\"" "$registry" 2>/dev/null || problems+="${file}: not imported in ${registry}"$'\n'
    count=$(grep -cE '^[[:space:]]+id: "' "$file" || true)
    lessons=$((lessons + count))
    per_agent+="${per_agent:+, }${agent} ${count}"
    for field in agent stage lesson why evidence appliesTo since; do
      n=$(grep -cE "^[[:space:]]+${field}: " "$file" || true)
      [[ "$n" == "$count" ]] || problems+="${file}: ${count} lessons but ${n} '${field}:' fields"$'\n'
    done
    while IFS= read -r line; do
      [[ -n "$line" ]] && problems+="${file}: a lesson names another agent (${line## }); it belongs in that agent's role-lessons.ts"$'\n'
    done < <(grep -E '^[[:space:]]+agent: "' "$file" | grep -vE "agent: \"${agent}\"," | sed -E 's/^[[:space:]]+//' || true)
    while IFS= read -r line; do
      [[ -n "$line" ]] && problems+="${file}: empty or malformed ${line}"$'\n'
    done < <(grep -E '^[[:space:]]+(stage|lesson|why): ""|^[[:space:]]+since: ' "$file" | grep -vE 'since: "[0-9]{4}-[0-9]{2}-[0-9]{2}",' | sed -E 's/^[[:space:]]+//' || true)
    if [[ "$agent" == "hamilton" ]]; then
      # Hamilton's lessons go into the instructions for answers customers read, and internal
      # agent names are never shown to customers.
      while IFS= read -r line; do
        [[ -n "$line" ]] && problems+="${file}: a Hamilton lesson names an internal agent (${line## }); describe the behaviour instead"$'\n'
      done < <(grep -E '^[[:space:]]+lesson: ' "$file" | grep -iE '\b(atlas|magellan|hoovie|rosetta|knox|darwin|gutenberg|deming)\b' | sed -E 's/^[[:space:]]+//' || true)
    fi
    while IFS= read -r line; do
      [[ -z "$line" ]] && continue
      [[ "$line" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || problems+="${file}: lesson id '${line}' must be lower-case words joined by hyphens, e.g. issue-2306"$'\n'
      ids+="${line}"$'\n'
    done < <(grep -E '^[[:space:]]+id: "' "$file" | sed -E 's/^[[:space:]]+id: "([^"]*)".*/\1/' || true)
  done
  dup=$(printf '%s' "$ids" | sort | uniq -d)
  [[ -n "$dup" ]] && problems+="lesson ids used more than once: $(echo "$dup" | tr '\n' ' ')"$'\n'
  if [[ -n "$problems" ]]; then
    echo "lesson-kill: fix the agents' role lessons (src/lib/agents/<agent>/role-lessons.ts):" >&2
    printf '%s' "$problems" >&2
    exit 1
  fi
  # LESSONS.md keeps no per-agent counts (they conflicted between parallel PRs); this line is the count.
  echo "lesson-kill: OK (${lessons} role lessons in ${files} agent files, ids unique: ${per_agent})"
}

lessons_index_shape() {
  # LESSONS.md merges with git's union driver (.gitattributes), which keeps both sides of a clash.
  # Entry lines are checked by link above; this catches what union leaves among the other lines:
  # a heading twice, a "###" theme with no "- " entries, a prose line twice, and two versions of
  # one prose line, read as two adjacent non-blank prose lines whose first five words match. A
  # deleted prose line that a parallel edit brings back leaves no mark and is not caught.
  awk -v index_file="$1" '
    function opening(text,   parts, n, i, out) {
      n = split(text, parts, /[ \t]+/)
      if (n < 5) return ""
      out = parts[1]
      for (i = 2; i <= 5; i++) out = out " " parts[i]
      return out
    }
    function close_theme() {
      if (theme != "" && entries == 0) print index_file " theme has no entries: " theme
    }
    /^```/ { in_code = !in_code; prev = ""; next }
    in_code { next }
    /^#+ / {
      if (heads[$0]++) print index_file " heading appears twice: " $0
      close_theme()
      theme = ($0 ~ /^### /) ? $0 : ""
      entries = 0; prev = ""; next
    }
    /^- / { entries++; prev = ""; next }
    /^[[:space:]]*$/ { prev = ""; next }
    {
      if (prose[$0]++) print index_file " prose line appears twice: " $0
      open5 = opening($0)
      if (open5 != "" && open5 == prev) print index_file " has two adjacent lines that open with the same five words (two versions of one line?): " $0
      prev = open5
    }
    END { close_theme() }
  ' "$1"
}

lessons_index_kill() {
  # One front door for what the project learned and decided (James, 2026-10-20; DECISIONS):
  # docs/project/LESSONS.md has one line per findings/ file and one per DECISIONS.md entry. An
  # entry is a paragraph that opens with **bold** under a "## date" heading; its line links
  # DECISIONS.md#<that heading's anchor>, so each anchor needs as many lines as it has entries.
  # LESSONS.md keeps no totals: hand-kept counts made parallel PRs conflict and drifted from the
  # files (2026-11-01 finding), so this guard computes them and rejects any that come back.
  local index="docs/project/LESSONS.md" decisions="docs/project/DECISIONS.md"
  local problems="" f name linked line prev="" anchor="" base n seen="" in_code=0 counts="" a want have
  local findings=0 entries
  if [[ ! -f "$index" ]]; then
    echo "lessons-index-kill: ${index} is missing; it indexes every finding and decision (see docs/project/README.md)" >&2
    exit 1
  fi
  for f in docs/project/findings/*.md; do
    [[ -f "$f" ]] || continue
    name=$(basename "$f")
    [[ "$name" == "README.md" ]] && continue
    findings=$((findings + 1))
    n=$(grep -cF "](findings/${name})" "$index" || true)
    if [[ "$n" -eq 0 ]]; then
      problems+="finding ${f} has no line; add '- date — the lesson — [finding](findings/${name}) — its Guard or Agent lesson' to its theme"$'\n'
    elif [[ "$n" -gt 1 ]]; then
      problems+="${index} links findings/${name} on ${n} lines; keep one (a finding with two lessons gets one line naming both)"$'\n'
    fi
  done
  while IFS= read -r line; do
    [[ -n "$line" ]] && problems+="${line} (a union merge can leave this; re-read the merged lines)"$'\n'
  done < <(lessons_index_shape "$index")
  while IFS= read -r line; do
    [[ -n "$line" ]] && problems+="${index} has a hand-kept count; remove it (this guard prints the counts): ${line}"$'\n'
  done < <(grep -E '^#{2,4} .*\([0-9][0-9,]*\)[[:space:]]*$|^[0-9][0-9,]* (findings|entries|decisions|lessons)\b|^\|[[:space:]]*[a-z]+[[:space:]]*\|[[:space:]]*[0-9]+[[:space:]]*\||^[^-].*\([0-9][0-9,]* in all\)' "$index" || true)
  while IFS= read -r linked; do
    [[ -z "$linked" ]] && continue
    [[ -f "docs/project/${linked}" ]] || problems+="${index} links ${linked}, which does not exist"$'\n'
  done < <(grep -oE '\]\(findings/[^)#]+\)' "$index" | sed -E 's/^\]\(//; s/\)$//' | sort -u || true)
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == '```'* ]]; then
      in_code=$((1 - in_code))
    elif [[ $in_code -eq 0 && "$line" == '## '* ]]; then
      base=$(printf '%s' "${line#\#\# }" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9 -]//g; s/ /-/g')
      n=$(printf '%s' "$seen" | grep -cxF "$base" || true)
      seen+="${base}"$'\n'
      anchor="$base"
      [[ "$n" -gt 0 ]] && anchor="${base}-${n}"
      counts+="${anchor}"$'\n'
    elif [[ $in_code -eq 0 && -n "$anchor" && -z "${prev// /}" && "$line" == '**'* ]]; then
      counts+="${anchor} entry"$'\n'
    fi
    prev="$line"
  done < "$decisions"
  while IFS= read -r a; do
    [[ -z "$a" ]] && continue
    want=$(printf '%s' "$counts" | grep -cxF "${a} entry" || true)
    have=$(grep -cF "](DECISIONS.md#${a})" "$index" || true)
    if [[ "$want" != "$have" ]]; then
      problems+="DECISIONS.md#${a} has ${want} entries but ${index} has ${have} lines linking DECISIONS.md#${a}; add '- date — the decision in plain words — [decision](DECISIONS.md#${a})' for each new entry"$'\n'
    fi
  done < <(printf '%s' "$counts" | grep -v ' entry$' | sort -u)
  while IFS= read -r a; do
    [[ -z "$a" ]] && continue
    printf '%s' "$counts" | grep -qxF "$a" || problems+="${index} links DECISIONS.md#${a}, which is not a DECISIONS.md heading"$'\n'
  done < <(grep -oE '\]\(DECISIONS\.md#[^)]+\)' "$index" | sed -E 's/^\]\(DECISIONS\.md#//; s/\)$//' | sort -u || true)
  if [[ -n "$problems" ]]; then
    echo "lessons-index-kill: add a one-line entry to ${index} for each finding and decision, and keep no counts by hand (see its top section):" >&2
    printf '%s' "$problems" >&2
    exit 1
  fi
  entries=$(printf '%s' "$counts" | grep -c ' entry$' || true)
  echo "lessons-index-kill: OK (${findings} findings and ${entries} decision entries, each with its line in ${index})"
}

db_test_wiring_kill() {
  # A *.db.test.ts skips without E2E_DATABASE_URL, so the unit shards pass it unrun. It runs in CI
  # only when .github/workflows/test.yml names it (E2E_TESTS or its own variable); eight suites,
  # two of them cited as a fix's guard, never ran until #2717 (2026-10-26 finding).
  local missing="" f
  while IFS= read -r f; do
    grep -qF "$f" .github/workflows/test.yml || missing+="$f"$'\n'
  done < <(git ls-files 'src/*.db.test.ts' 'tests/*.db.test.ts')
  if [[ -n "$missing" ]]; then
    echo "db-test-wiring-kill: add each DB test to E2E_TESTS in .github/workflows/test.yml, or it never runs in CI:" >&2
    printf '%s' "$missing" >&2
    exit 1
  fi
  echo "db-test-wiring-kill: OK (every DB test runs in the e2e job)"
}

case "$SUBCOMMAND" in
  lesson-kill) lesson_kill ;;
  lessons-index-kill) lessons_index_kill ;;
  queue-owner-kill) queue_owner_kill ;;
  migration-lock-kill) migration_lock_kill ;;
  sqlite-kill) sqlite_kill ;;
  modal-kill) modal_kill ;;
  legacy-kill) legacy_kill ;;
  fee-read-model-kill) fee_read_model_kill ;;
  script-kill) script_kill ;;
  config-kill) config_kill ;;
  edge-function-kill) edge_function_kill ;;
  artifact-kill) artifact_kill ;;
  provider-kill) provider_kill ;;
  prompt-kill) prompt_kill ;;
  active-doc-kill) active_doc_kill ;;
  migration-history-kill) migration_history_kill ;;
  legacy-name-kill) legacy_name_kill ;;
  source-read-model-kill) source_read_model_kill ;;
  agent-source-contract-kill) agent_source_contract_kill ;;
  fee-tier-contract-kill) fee_tier_contract_kill ;;
  catalog-contract-kill) catalog_contract_kill ;;
  legacy-data-contract-kill) legacy_data_contract_kill ;;
  brand-kill) brand_kill ;;
  sql-placeholder-kill) sql_placeholder_kill ;;
  heading-wrap-kill) heading_wrap_kill ;;
  findings-file-kill) findings_file_kill ;;
  plausible-kill) plausible_kill ;;
  financial-source-kill) financial_source_kill ;;
  migration-version-kill) migration_version_kill ;;
  migration-claim-kill) migration_claim_kill ;;
  guide-version-kill) guide_version_kill ;;
  bayes-manifest-kill) bayes_manifest_kill ;;
  api-docs-kill) api_docs_kill ;;
  runtime-ddl-kill) runtime_ddl_kill ;;
  db-test-wiring-kill) db_test_wiring_kill ;;
  "")
    echo "Usage: $0 <sqlite-kill|modal-kill|legacy-kill|fee-read-model-kill|script-kill|config-kill|edge-function-kill|artifact-kill|provider-kill|prompt-kill|active-doc-kill|migration-history-kill|legacy-name-kill|source-read-model-kill|agent-source-contract-kill|fee-tier-contract-kill|catalog-contract-kill|legacy-data-contract-kill|brand-kill|sql-placeholder-kill|heading-wrap-kill|migration-version-kill|plausible-kill|financial-source-kill|findings-file-kill|guide-version-kill|bayes-manifest-kill|api-docs-kill|runtime-ddl-kill|lesson-kill|queue-owner-kill|migration-lock-kill|lessons-index-kill|migration-claim-kill|db-test-wiring-kill>" >&2
    exit 2
    ;;
  *)
    echo "Unknown subcommand: $SUBCOMMAND" >&2
    echo "Usage: $0 <sqlite-kill|modal-kill|legacy-kill|fee-read-model-kill|script-kill|config-kill|edge-function-kill|artifact-kill|provider-kill|prompt-kill|active-doc-kill|migration-history-kill|legacy-name-kill|source-read-model-kill|agent-source-contract-kill|fee-tier-contract-kill|catalog-contract-kill|legacy-data-contract-kill|brand-kill|sql-placeholder-kill|heading-wrap-kill|migration-version-kill|plausible-kill|financial-source-kill|findings-file-kill|guide-version-kill|bayes-manifest-kill|api-docs-kill|runtime-ddl-kill|lesson-kill|queue-owner-kill|migration-lock-kill|lessons-index-kill|migration-claim-kill|db-test-wiring-kill>" >&2
    exit 2
    ;;
esac
