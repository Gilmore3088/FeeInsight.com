import { isMarketingStep, type AdminAgent } from "./types";
import { recheckReceiptNote } from "./darwin/verified-recheck-receipt";

/**
 * Turns run-ledger events into one plain-English sentence each, for the crew
 * activity log and the Atlas daily brief. Deterministic: no model, no cost.
 * Templates read the numbers each step already records in `agent_run_events.detail`.
 */

type Detail = Record<string, unknown>;
const isRecord = (value: unknown): value is Detail => value !== null && typeof value === "object" && !Array.isArray(value);

function n(detail: Detail, key: string): number {
  const value = Number(detail[key] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function count(value: number, singular: string, plural = `${singular}s`): string {
  return `${value.toLocaleString("en-US")} ${value === 1 ? singular : plural}`;
}

/** "in Georgia"-style scope, falling back to "across all states". */
function where(stateCode: string | null | undefined): string {
  return stateCode ? `in ${stateCode}` : "across all states";
}

/** A 0..1 rate as "93.5%", or "n/a" when there is nothing to divide. */
function percentOf(value: unknown): string {
  if (value == null || value === "") return "n/a";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${(parsed * 100).toFixed(1)}%` : "n/a";
}

function joinParts(parts: Array<string | null | false>): string {
  const kept = parts.filter((part): part is string => Boolean(part));
  return kept.length > 0 ? `: ${kept.join(", ")}` : "";
}

/**
 * One sentence for a finished step, from the step key and its recorded detail. A marketing
 * step's dry run (the daily growth loop) says so first, so "Drafted 3 emails" isn't read as
 * three drafts in the queue.
 */
export function narrateStepFinished(
  stepKey: string,
  detail: Detail,
  stateCode?: string | null,
): string | null {
  const sentence = narrateFinished(stepKey, detail, stateCode);
  return sentence && detail.dryRun === true && isMarketingStep(stepKey) ? `Dry run, nothing saved: ${sentence}` : sentence;
}

function narrateFinished(
  stepKey: string,
  detail: Detail,
  stateCode?: string | null,
): string | null {
  const scope = where(stateCode);
  switch (stepKey) {
    case "hmda-identity-repair": {
      if (detail.mode === "preview") return "Reviewed the bounded HMDA identity scope; no source or identity data changed.";
      if (detail.replayed === true) return "Verified the prior bounded HMDA repair receipt; no repeated identity writes.";
      if (detail.mode === "apply") return "Applied the bounded HMDA identity repair; its receipt records the exact changed rows.";
      if (detail.mode === "rollback") return "Restored the bounded HMDA identities after checking the repair's recorded post-images.";
      return "Completed the bounded HMDA identity review; see the recorded receipt for its result.";
    }
    case "enhance":
      return `Checked institution records ${scope}: ${count(n(detail, "total_institutions"), "institution")}, ${count(n(detail, "backlog_missing_urls"), "missing fee URL")}.`;
    case "state-expert": {
      if (typeof detail.expert_name !== "string") return `State expert had nothing to refresh ${scope}.`;
      return `${detail.expert_name} refreshed the ${String(detail.state_code ?? stateCode ?? "state")} memory: ${count(n(detail, "institutions"), "institution")}, ${count(n(detail, "published_fees"), "published fee")}, peer levels for ${count(n(detail, "fee_categories_with_peers"), "fee category", "fee categories")}${joinParts([
        typeof detail.top_platform === "string" && `most common platform ${detail.top_platform}`,
        typeof detail.top_reader_strategy === "string" && `best reader ${detail.top_reader_strategy}`,
        n(detail, "notes_written") > 0 && count(n(detail, "notes_written"), "new dated note"),
      ]).replace(/^: /, ", ")}.`;
    }
    case "discover-paid":
    case "read-paid":
    case "extract-paid":
    case "verify-paid": {
      const job = stepKey === "discover-paid"
        ? "find fee schedules"
        : stepKey === "read-paid"
          ? "read documents"
          : stepKey === "extract-paid" ? "extract fees" : "review disputed fees";
      const processed = n(detail, "processed");
      const dollars = (n(detail, "cost_microusd") / 1_000_000).toFixed(2);
      const unknownCosts = n(detail, "unknown_cost_responses");
      const costSummary = unknownCosts > 0
        ? `$${dollars} in known estimates; cost unavailable for ${count(unknownCosts, "returned response")}`
        : `$${dollars}`;
      if (detail.budget_stopped === true && processed === 0) return `Paid pass to ${job} ${scope} did not run: ${String(detail.budget_reason ?? "budget cap")}.`;
      const skippedPasses = Array.isArray(detail.skipped_passes) ? detail.skipped_passes.filter((entry): entry is string => typeof entry === "string") : [];
      if (processed === 0 && skippedPasses.length > 0) return `Paid pass to ${job} ${scope} made no model call, $0 spent (${skippedPasses.join("; ")}).`;
      if (processed === 0) return `Paid pass to ${job} ${scope}: nothing the free passes left.`;
      return `Paid pass to ${job} ${scope}: ${n(detail, "succeeded")} of ${processed} succeeded for ${costSummary}${detail.budget_stopped === true ? `; then stopped: ${String(detail.budget_reason ?? "a budget cap (which cap was not recorded)").replace(/\.$/, "")}` : ""}.`;
    }
    case "discover":
    case "rescue": {
      const processed = n(detail, "processed_institutions");
      if (processed === 0) return `Looked for missing fee schedules ${scope}; none were due.`;
      return `Searched ${count(processed, "website")} ${scope} and found ${count(n(detail, "discovered_fee_urls"), "fee schedule")}${joinParts([
        n(detail, "retry_after") > 0 && `${n(detail, "retry_after")} to retry later`,
        n(detail, "dead_institutions") > 0 && `${n(detail, "dead_institutions")} with no schedule found`,
        n(detail, "needs_human") > 0 && `${n(detail, "needs_human")} need a person`,
        n(detail, "second_documents_found") > 0 && `${count(n(detail, "second_documents_found"), "more fee page")} (account pages, fee documents, agreements) for banks with few fees`,
      ])}.`;
    }
    case "fetch": {
      const processed = n(detail, "processed_institutions");
      const companions = n(detail, "companion_pages_fetched") + n(detail, "companion_pages_unchanged");
      const companionNote = companions > 0 ? ` Also checked ${count(companions, "account page or fee document")}, ${n(detail, "companion_pages_fetched")} new.` : "";
      if (processed === 0) return `Checked fee schedules ${scope}; none were due for a refresh.${companionNote}`;
      if (n(detail, "unchanged_documents") > 0) {
        return `Checked ${count(processed, "fee schedule")} ${scope}: ${n(detail, "fetched_documents").toLocaleString("en-US")} new, ${n(detail, "unchanged_documents").toLocaleString("en-US")} unchanged${joinParts([
          n(detail, "failed_fetches") > 0 && `${n(detail, "failed_fetches")} failed`,
          n(detail, "skipped_fetches") > 0 && `${n(detail, "skipped_fetches")} skipped`,
          n(detail, "stored_documents") > 0 && `${n(detail, "stored_documents")} saved to the vault`,
        ]).replace(/^: /, ", ")}.${companionNote}`;
      }
      return `Downloaded ${count(n(detail, "fetched_documents"), "fee schedule")} ${scope}${joinParts([
        n(detail, "failed_fetches") > 0 && `${n(detail, "failed_fetches")} failed`,
        n(detail, "skipped_fetches") > 0 && `${n(detail, "skipped_fetches")} skipped`,
        n(detail, "stored_documents") > 0 && `${n(detail, "stored_documents")} saved to the vault`,
      ])}.${companionNote}`;
    }
    case "read": {
      const processed = n(detail, "processed_documents");
      if (processed === 0) {
        const formatsNote = n(detail, "formats_backfilled") > 0
          ? ` Noted the document type for ${count(n(detail, "formats_backfilled"), "institution")} read earlier.`
          : "";
        return n(detail, "wrong_documents") > 0
          ? `Re-checked earlier pages ${scope}: ${count(n(detail, "wrong_documents"), "page")} not a fee schedule${n(detail, "sent_back_to_magellan") > 0 ? `, ${n(detail, "sent_back_to_magellan")} sent back to Magellan` : ""}.${formatsNote}`
          : `Had no new documents to read ${scope}.${formatsNote}`;
      }
      return `Read ${count(n(detail, "text_artifacts"), "document")} ${scope}${joinParts([
        n(detail, "ocr_read") > 0 && `${n(detail, "ocr_read")} scans read with free OCR`,
        n(detail, "js_fallback_read") > 0 && `${n(detail, "js_fallback_read")} JavaScript pages read from their data or PDF version`,
        n(detail, "needs_ocr") > 0 && `${n(detail, "needs_ocr")} are scans that need OCR`,
        n(detail, "handed_to_magellan") > 0 && `${n(detail, "handed_to_magellan")} JavaScript-only pages handed to Magellan`,
        n(detail, "failed_reads") > 0 && `${n(detail, "failed_reads")} failed`,
        n(detail, "empty_documents") > 0 && `${n(detail, "empty_documents")} were empty`,
        n(detail, "skipped_known_failures") > 0 && `${n(detail, "skipped_known_failures")} skipped (failed before, unchanged since)`,
        n(detail, "wrong_documents") > 0 && `${n(detail, "wrong_documents")} were not fee pages`,
        n(detail, "sent_back_to_magellan") > 0 && `${n(detail, "sent_back_to_magellan")} sent back to Magellan to find the real fee page`,
        n(detail, "read_from_vault") > 0 && `${n(detail, "read_from_vault")} read from our stored copy`,
        n(detail, "reread_documents") > 0 && `${n(detail, "reread_documents")} re-read with the new table reader`,
        n(detail, "formats_backfilled") > 0 && `document type noted for ${n(detail, "formats_backfilled")} institutions read earlier`,
      ])}.`;
    }
    case "extract": {
      const processed = n(detail, "processed_text_artifacts");
      if (processed === 0) return `Had no new documents to pull fees from ${scope}.`;
      return `Pulled ${count(n(detail, "inserted_raw_fee_observations"), "fee")} from ${count(processed, "document")} ${scope}${joinParts([
        n(detail, "skipped_fee_candidates") > 0 && `${n(detail, "skipped_fee_candidates")} lines set aside`,
        n(detail, "held_for_review") > 0 && `${n(detail, "held_for_review")} free, range or percentage fees recorded separately (free fees go on to Darwin)`,
        n(detail, "replaced_older_rows") > 0 && `${n(detail, "replaced_older_rows")} fees from older copies replaced`,
        n(detail, "skipped_known_inputs") > 0 && `${n(detail, "skipped_known_inputs")} documents already done`,
      ])}.`;
    }
    case "classify":
    case "verify": {
      const processed = n(detail, "processed_raw_fees");
      const recheck = recheckReceiptNote(detail.recheck);
      if (processed === 0) return `Had no new fees to check ${scope}.${recheck}`;
      return `Verified ${count(n(detail, "verified_fee_observations"), "fee")} of ${processed.toLocaleString("en-US")} checked ${scope}${joinParts([
        n(detail, "verified_free_fees") > 0 && `${n(detail, "verified_free_fees")} of them free ($0)`,
        n(detail, "skipped_raw_fees") > 0 && `${n(detail, "skipped_raw_fees")} not verified`,
      ])}.${recheck}`;
    }
    case "publish":
    case "publish-index":
    case "publish-context": {
      const processed = n(detail, "processed_verified_fees");
      if (processed === 0) return `Had nothing new to publish ${scope}.`;
      return `Published ${count(n(detail, "published_fees"), "fee")} ${scope}${joinParts([
        n(detail, "superseded_fees") > 0 && `${n(detail, "superseded_fees")} replaced an older price`,
        n(detail, "published_free_fees") > 0 && `${n(detail, "published_free_fees")} free ($0)`,
        n(detail, "duplicate_collapses") > 0 && `${n(detail, "duplicate_collapses")} duplicate copies closed`,
        n(detail, "rules_recheck_rollbacks") > 0 &&
          `${n(detail, "rules_recheck_rollbacks")} older fees today's rules no longer read rolled back`,
        n(detail, "identity_deferred_verified_fees") > 0 && `${n(detail, "identity_deferred_verified_fees")} deferred after selected verification or identity changed (still pending)`,
        n(detail, "evidence_deferred_verified_fees") > 0 && `${n(detail, "evidence_deferred_verified_fees")} left pending because required publication evidence was unavailable`,
        n(detail, "skipped_verified_fees") > n(detail, "identity_deferred_verified_fees") + n(detail, "evidence_deferred_verified_fees") && `${n(detail, "skipped_verified_fees") - n(detail, "identity_deferred_verified_fees") - n(detail, "evidence_deferred_verified_fees")} already published or not eligible`,
        detail.index_refreshed === true && `index refreshed (${count(n(detail, "index_categories"), "category", "categories")})`,
      ])}.`;
    }
    case "lane-sync": {
      if (typeof detail.priorities_error === "string") return `Synced every state's lane, but the priority refresh failed, so lanes kept their scores.`;
      const unreadStates = Array.isArray(detail.unchecked_failed_states) ? detail.unchecked_failed_states.length : 0;
      return `Synced every state's lane and rescored ${count(n(detail, "priorities_updated"), "lane")}${joinParts([
        typeof detail.unchecked_wake_error === "string" &&
          (unreadStates > 0
            ? `could not read unchecked live fees for ${count(unreadStates, "state")}`
            : "could not read unchecked live fees"),
        n(detail, "unchecked_woken") > 0 && `${count(n(detail, "unchecked_woken"), "lane")} woken for unchecked live fees`,
        n(detail, "second_look_woken") > 0 && `${count(n(detail, "second_look_woken"), "lane")} woken for a pending second look`,
      ])}.`;
    }
    case "publish-sweeps": {
      const changed = n(detail, "changed");
      const verb = detail.dry_run === true ? "Would change" : "Changed";
      const failed = n(detail, "sweeps_failed");
      const failedNote = failed > 0 ? ` ${count(failed, "sweep")} failed and ${failed === 1 ? "was" : "were"} rolled back alone; the rest ran.` : "";
      if (changed === 0) return `${detail.dry_run === true ? "Publish sweeps dry run: nothing to change." : "Publish sweeps: nothing to change."}${failedNote}`;
      return `${verb} ${count(changed, "live fee row")} across the moved publish sweeps${detail.dry_run === true ? " (dry run, nothing written)" : ""}.${failedNote}`;
    }
    case "category-guard": {
      const failing = n(detail, "failing_fees");
      if (failing === 0) return `Checked ${count(n(detail, "scanned_fees"), "live fee")}; every one matches its category.`;
      return detail.dry_run === true
        ? `Found ${count(failing, "live fee")} filed under the wrong category (dry run, nothing rolled back).`
        : n(detail, "rolled_back_fees") > 0
          ? `Rolled back ${count(n(detail, "rolled_back_fees"), "live fee")} filed under the wrong category.`
          : `Flagged ${count(failing, "live fee")} filed under the wrong category for a second look.`;
    }
    case "frequency-fill":
      return n(detail, "frequency_fills") === 0
        ? `Checked ${count(n(detail, "frequency_fill_scanned"), "live fee")}; every frequency matches its schedule row.`
        : `Set the frequency of ${count(n(detail, "frequency_fills"), "live fee")} from its own schedule row.`;
    case "audience-relabel":
      return detail.dry_run === true
        ? `Read ${count(n(detail, "fees"), "live fee")} verified as unknown; nothing relabelled (dry run).`
        : `Gave ${count(n(detail, "relabeled"), "live fee")} Darwin's audience decision.`;
    case "public-discovery":
    case "public-audit":
      return `Checked ${count(n(detail, "processed_routes"), "Fee Insight page")} ${scope}; ${count(n(detail, "public_findings"), "issue")} found.`;
    case "public-cluster":
    case "public-diagnose":
      return null;
    case "registry-fdic-universe":
    case "registry-fdic-financials":
    case "registry-ncua-financials":
    case "registry-fdic-sod":
    case "registry-ncua-branches":
    case "registry-ncua-branch-geocode":
    case "registry-cfpb":
    case "registry-sec-links":
    case "registry-sec-filings":
    case "registry-beige-book":
    case "registry-fred":
    case "registry-reg-news":
    case "registry-fomc-minutes":
    case "registry-fed-publications":
    case "registry-federal-register":
    case "registry-federal-bills":
    case "registry-state-bills":
    case "registry-state-regulators":
    case "registry-state-reg-news":
    case "registry-state-bill-news":
    case "registry-enforcement":
    case "registry-state-enforcement":
    case "registry-wire-research":
    case "registry-call-report-summaries":
      return narrateRegistryStep(stepKey, detail);
    case "score-answer-key": {
      const relabel = narrateAnswerKeyRelabel((detail.answer_key_relabel ?? null) as Detail | null);
      if (detail.schema_ready === false) return `${relabel}Skipped the answer-key score (migration not applied yet).`;
      const banks = n(detail, "banks_scored");
      const reference = detail.reference_eligibility as Detail | undefined;
      if (reference?.readError === true) return `${relabel}No answer-key measurement: reference eligibility and counts are unavailable.`;
      if (reference?.state === "no_measurement") return `${relabel}No answer-key measurement: ${n(reference,"eligibleBanks")} eligible and ${n(reference,"excludedBanks")} excluded reference banks. Human confirmation is unchanged.`;
      if (banks === 0) return `${relabel}Had no confirmed answer-key banks to score yet.`;
      return `${relabel}Scored the pipeline against ${count(banks, "hand-checked bank")}: ${percentOf(detail.precision)} precision, ${percentOf(detail.recall)} recall.`;
    }
    case "study-fee-dependence":
    case "study-local-income":
    case "study-concentration":
    case "study-fee-income":
    case "study-inferred-volume": {
      if (detail.schema_ready === false) return "Read the study; its tables are not created yet, so nothing was stored.";
      const verb = detail.stored === true ? "Stored" : detail.already_current === true ? "Already had" : "Read";
      return `${verb} the ${String(detail.study_key ?? stepKey).replace(/_/g, " ")} study for ${String(detail.as_of ?? "this period")} (${count(n(detail, "n"), "observation")}).`;
    }
    case "hamilton-answer-eval": {
      const correctness = (detail.correctness ?? null) as Detail | null;
      const tied = correctness ? ` ${n(correctness, "correct")} of ${n(correctness, "checked")} checked tie to the live catalog.` : "";
      return `Asked Hamilton ${count(n(detail, "answers"), "question")} for ${count(n(detail, "institutions"), "institution")}; ${n(detail, "passed")} answers met the bar.${tied}`;
    }
    case "hamilton-gate-replay": {
      const today = (detail.today ?? null) as Detail | null;
      const status = (today?.byStatus ?? null) as Detail | null;
      if (!today || !status) return "Replayed real questions through the one output gate.";
      return `Replayed ${count(n(today, "total"), "answer")} through the one output gate today: ${n(status, "validated")} validated, ${n(status, "ready_partial")} partial, ${n(status, "held")} held.`;
    }
    case "deming-reconcile": {
      const grade = (detail.grade ?? null) as Detail | null;
      if (!grade) return "Reconciled live fees with a shadow run of today's pipeline.";
      return `Reconciled ${count(n(grade, "banks"), "bank")} with a shadow run of today's pipeline; ${n(detail, "banksLeft")} left.`;
    }
    case "deming-answer-key-rekey": {
      if (detail.dryRun === true) return `Would re-key ${n(detail, "selected")} answer-key banks.`;
      return `Re-keyed ${n(detail, "read")} answer-key banks with two independent reads: ${n(detail, "agreed")} fees agreed, ${n(detail, "disagreed")} on one read only; ${n(detail, "banksLeft")} banks left.`;
    }
    case "knox-second-reader": {
      if (detail.skipped === "switch_off") return "Knox's second reader is off; no call made.";
      if (detail.dryRun === true) return `Would read ${n(detail, "selected")} texts blind.`;
      return `Read ${n(detail, "processed")} texts blind: ${n(detail, "traced")} fees traced, ${n(detail, "neverRead")} never read by Knox.`;
    }
    case "darwin-release-review-sample": {
      if (detail.dryRun === true) return `Would review ${n(detail, "selected")} held fees, releasing none.`;
      return `Reviewed ${n(detail, "succeeded")} held fees without releasing any: ${n(detail, "passed")} passed.`;
    }
    case "hamilton-paid-gate-replay": {
      const reserved = (detail.reserved ?? null) as Detail | null;
      const caps = (detail.caps ?? null) as Detail | null;
      if (!reserved || !caps) return "Wrote paid samples for the gate replay batch.";
      const usd = (key: string, from: Detail) => `$${(n(from, key) / 1e6).toFixed(2)}`;
      return `Paid gate replay batch: ${n(reserved, "total")} of ${n(caps, "samples")} samples reserved, ${usd("chargedMicrousd", detail)} of ${usd("costMicrousd", caps)} charged against the cap${detail.complete === true ? "; the batch is complete" : ""}.`;
    }
    case "hamilton-paid-answer-eval": {
      if (typeof detail.note === "string") return detail.note;
      const memo = (Array.isArray(detail.paths) ? detail.paths[0] : null) as Detail | null;
      const correctness = (memo?.correctness ?? null) as Detail | null;
      const names: Record<string, string> = { simulate: "Simulate read", written_answer: "Written answer", report: "Report answer page" };
      const simulateLine = (Array.isArray(detail.paths) ? (detail.paths as Array<Detail | null>) : [])
        .filter((p): p is Detail => !!p && typeof p.path === "string" && p.path !== "memo" && n(p, "sampled") > 0)
        .map((p) => ` ${names[String(p.path)] ?? String(p.path)}: ${n(p, "passed")} of ${n(p, "answers")} passed.`)
        .join("");
      return `Wrote ${memo ? n(memo, "passed") : 0} of ${count(memo ? n(memo, "answers") : 0, "paid memo")}${correctness ? `; ${n(correctness, "correct")} of ${n(correctness, "checked")} checked tie to the live catalog` : ""}.${simulateLine}`;
    }
    case "atlas-city-repair": {
      const found = n(detail, "candidates");
      // #2022: hand-checked fee links ride the same step.
      const links = (detail.hand_links ?? null) as Detail | null;
      const linkNote = links && n(links, "repaired") > 0 ? ` Pointed ${count(n(links, "repaired"), "institution")} at its own fee page, as checked by hand.` : "";
      if (found === 0) return `Atlas found no credit union city cut at 15 characters to restore.${linkNote}`;
      return n(detail, "repaired") > 0
        ? `Atlas restored ${count(n(detail, "repaired"), "credit union city", "credit union cities")} cut at 15 characters from NCUA's branch file.${linkNote}`
        : `Atlas found ${count(found, "credit union city", "credit union cities")} cut at 15 characters and changed none (${detail.dry_run === true ? "dry run" : "switched off"}).${linkNote}`;
    }
    case "atlas-lesson-sync": {
      if (detail.ready === false) return "Atlas could not sync the agents' lessons: agent_lessons is not there.";
      const retired = Array.isArray(detail.superseded) ? detail.superseded.length : 0;
      const skipped = Array.isArray(detail.skipped_agents) ? (detail.skipped_agents as Detail[]).filter((entry) => n(entry, "lessons") > 0) : [];
      const skipNote = skipped.length ? ` Skipped ${skipped.map((entry) => `${n(entry, "lessons")} for ${String(entry.agent)}`).join(", ")} (no registry row).` : "";
      if (detail.dry_run === true) return `Atlas checked the agents' role lessons (dry run): ${count(retired, "lesson")} would be retired.${skipNote}`;
      return `Atlas synced the agents' role lessons: ${n(detail, "inserted")} new, ${n(detail, "updated")} updated, ${n(detail, "unchanged")} unchanged, ${retired} retired.${skipNote}`;
    }
    case "atlas-storage-retention": {
      const size = detail.database_mb == null ? "could not read the database size" : `measured the database at ${count(n(detail, "database_mb"), "MB", "MB")}`;
      const trims = Array.isArray(detail.trims) ? (detail.trims as Detail[]) : [];
      const uncounted = trims.filter((t) => t.eligible == null).length;
      const failedCount = uncounted > 0 ? ` ${count(uncounted, "trim")} could not count.` : "";
      const deleted = trims.reduce((sum, t) => sum + n(t, "deleted"), 0);
      const eligible = trims.reduce((sum, t) => sum + n(t, "eligible"), 0);
      const held = Array.isArray(detail.held_sources) ? (detail.held_sources as Detail[]) : [];
      if (held.length > 0) {
        const over = [...new Set(held.flatMap((h) => (Array.isArray(h.tables) ? h.tables.map(String) : [])))];
        return `Atlas ${size}; ${over.join(", ")} ${over.length === 1 ? "is" : "are"} over budget, so ${count(held.length, "registry source")} ${held.length === 1 ? "is" : "are"} held.${failedCount}`;
      }
      return deleted > 0
        ? `Atlas ${size} and trimmed ${count(deleted, "row")} of log history.${failedCount}`
        : uncounted === trims.length
          ? `Atlas ${size}; the log trims could not count this run.`
          : `Atlas ${size}; ${count(eligible, "row")} of log history could be trimmed (trims switched off).${failedCount}`;
    }
    case "schedule-check": {
      const missed = n(detail, "missed") + n(detail, "failed");
      return `Atlas checked every schedule against the route ledger: ${n(detail, "ran")} ran on time, ${missed === 0 ? "none missed or failed" : `${missed} missed or failed`}${n(detail, "unknown") > 0 ? `, ${n(detail, "unknown")} unknown` : ""}.`;
    }
    case "bayes-replay-ledger": {
      if (detail.schema_ready === false) return "Bayes counted nothing: the replay ledger is not created yet.";
      const stuck = n(detail, "stuck");
      return `Bayes counted the reach of each rule change: ${n(detail, "closed")} closed, ${n(detail, "open")} open with ${count(n(detail, "queued_records"), "record")} queued${stuck > 0 ? `, ${stuck} stuck` : ""}.`;
    }
    case "deming-fresh-audit": {
      if (detail.readable === false) return "Deming's fresh audit could not read the live fees; accuracy is unknown today.";
      const accuracy = typeof detail.accuracy === "number" ? `${(detail.accuracy * 100).toFixed(1)}%` : "too few to score";
      return `Deming audited ${count(n(detail, "sampled"), "live fee")} against the banks' own schedules: ${n(detail, "right")} of ${n(detail, "scorable")} right (${accuracy}), ${n(detail, "no_text")} with no stored text.`;
    }
    case "deming-benchmark-health": {
      const collapses = Array.isArray(detail.collapses) ? detail.collapses.length : 0;
      return `Deming checked the benchmarks: ${n(detail, "groups_meeting_target")} of ${n(detail, "groups_total")} state and size groups meet the coverage target, ${collapses === 0 ? "no benchmark collapsed" : `ALARM: ${count(collapses, "benchmark")} lost a sharp share of its institutions`}.`;
    }
    case "deming-data-quality": {
      const failing = Array.isArray(detail.failing) ? detail.failing.length : 0;
      const dollar = (detail.dollar ?? {}) as Record<string, unknown>;
      return `Deming ran the daily data checks on ${count(n(dollar, "live_fees"), "live dollar fee")}: ${failing === 0 ? "no check failed its threshold" : `ALARM: ${count(failing, "check")} failed its threshold`}.`;
    }
    case "deming-source-health": {
      const counts = (detail.counts ?? {}) as Detail;
      const urgent = n(counts, "failed") + n(counts, "empty");
      return `Deming checked the public-data sources: ${n(counts, "fresh")} fresh, ${n(counts, "stale")} stale, ${n(counts, "skipped")} skipped, ${urgent === 0 ? "none failed or empty" : `ALARM: ${count(urgent, "source")} failed or empty`}.`;
    }
    case "deming-filings-reconcile": {
      const totals = (detail.totals ?? {}) as Detail;
      const unexplained = n(totals, "unexplained");
      const unread = [["bank", "banks"], ["credit_union", "credit unions"]]
        .filter(([key]) => typeof ((detail[key] ?? {}) as Detail).error === "string").map(([, label]) => label);
      if (n(totals, "compared") === 0) return `ALARM: Deming compared no shown financials with the stored filings${unread.length ? `; it could not read ${unread.join(" or ")}` : ""}.`;
      if (unread.length) return `ALARM: Deming could not read ${unread.join(" or ")} for the filings check; of the rest, ${n(totals, "matched")} of ${n(totals, "compared")} figures match, ${unexplained === 0 ? "none unexplained" : `${count(unexplained, "figure")} unexplained`}.`;
      const skewed = n((detail.version_skew ?? {}) as Detail, "unexplained");
      const skewNote = skewed > 0 ? `, ${skewed} of them where BankFind and FFIEC hold different versions of the filing` : "";
      return `Deming reconciled shown financials with the stored filings: ${n(totals, "matched")} of ${n(totals, "compared")} figures match, ${n(totals, "explained")} differ for a known reason, ${unexplained === 0 ? "none unexplained" : `ALARM: ${count(unexplained, "figure")} unexplained${skewNote}`}.`;
    }
    case "deming-knox-misses": {
      if (detail.ready === false) return "Deming could not replay Knox's answer-key misses: the case store or the answer key is not there.";
      const regressions = Array.isArray(detail.regressions) ? detail.regressions.length : 0;
      if (n(detail,"fees_scored") === 0 && n(detail,"reference_excluded_banks") > 0) return `No eligible reference fees to replay; ${n(detail,"reference_excluded_banks")} reference banks and ${n(detail,"reference_excluded_cases")} unbound or incompatible historical cases excluded.`;
      return `Deming replayed the answer key against today's Knox: ${n(detail, "fees_missed")} of ${n(detail, "fees_scored")} key fees missed, ${n(detail, "activated")} newly read, ${regressions === 0 ? "no regressions" : count(regressions, "regression")}.`;
    }
    case "deming-playbook-check": {
      if (detail.ready === false) return "Deming could not check the playbooks: the playbook table is not there.";
      return `Deming checked ${count(n(detail, "profiles"), "playbook")}: ${n(detail, "institutions")} contradict themselves, ${n(detail, "search_from_entries")} carry a second-document search entry on their current link.`;
    }
    case "deming-change-outcomes": {
      if (detail.ready === false) return "Skipped the 7-day change check (migration not applied yet).";
      const judged = Array.isArray(detail.judged) ? (detail.judged as Array<{ verdict?: string }>) : [];
      const moved = judged.filter((row) => row.verdict === "moved_as_expected").length;
      const rate = detail.hit_rate as { moved?: number; judged?: number } | null | undefined;
      const soFar = rate && Number(rate.judged) > 0 ? ` So far ${Number(rate.moved)} of ${count(Number(rate.judged), "change")} moved their number.` : "";
      return `Checked ${count(judged.length, "change")} a week after merge: ${moved} moved as expected; ${n(detail, "pending")} still within their week.${soFar}`;
    }
    case "deming-error-fix-recheck": {
      if (n(detail, "entries") === 0) return "No process fix names the errors it fixes yet.";
      return `Re-checked the errors ${count(n(detail, "entries"), "process fix", "process fixes")} named: ${n(detail, "closed")} closed, ${n(detail, "still_wrong")} still wrong after a re-run, ${n(detail, "not_reproduced")} taken down with no right fee in their place, ${n(detail, "waiting")} waiting for a re-run, ${n(detail, "unknown")} not judged.${n(detail, "inactive") > 0 ? ` ${n(detail, "inactive")} at banks no longer active, so never re-run.` : ""}${n(detail, "read_failed") > 0 ? ` The read failed for ${count(n(detail, "read_failed"), "fix", "fixes")}; re-checked next run.` : ""}`;
    }
    case "deming-error-classes": {
      if (detail.confirmed_rows == null) return "Could not group the week's errors into classes.";
      const byName = n(detail, "name_family_classes") > 0 ? ` (${n(detail, "name_family_classes")} of them by fee name, a second view of the same rows)` : "";
      const nameFailed = detail.name_read_failed === true ? " The fee-name grouping could not be read this time." : "";
      return `Grouped ${count(n(detail, "confirmed_rows"), "confirmed error row")} into ${count(n(detail, "classes"), "class", "classes")} seen at two or more banks${byName}; ${n(detail, "one_bank_patterns")} patterns were seen at one bank only.${nameFailed}`;
    }
    case "deming-monthly-review": {
      if (detail.ran === false) return "Not the 1st of the month: no monthly agent review this time.";
      const alarms = Array.isArray(detail.alarms) ? detail.alarms.length : 0;
      return alarms === 0
        ? "Ran the monthly agent review: no measure moved the wrong way past its limit."
        : `Ran the monthly agent review: ${count(alarms, "measure")} moved the wrong way past ${alarms === 1 ? "its" : "their"} limit.`;
    }
    case "deming-sunday-maintenance":
      if (detail.ran === false) return "Not Sunday: no maintenance email this time.";
      return detail.delivery_status === "sent"
        ? `Emailed James the Sunday hour (${n(detail, "minutes")} minutes).`
        : `Wrote the Sunday hour (${n(detail, "minutes")} minutes) but did not email it (${String(detail.delivery_reason ?? detail.delivery_status ?? "unknown")}).`;
    case "deming-regression": {
      if (detail.schema_ready === false) return "Deming read no test cases: the case store is not created yet.";
      const regressions = n(detail, "regressions");
      const source = isRecord(detail.corrective_source) ? detail.corrective_source as Detail : null;
      const sourceCount = (value: unknown): string => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : "unknown";
      const sourceNote = source ? ` Corrective source contexts: ${sourceCount(source.evaluated)} evaluated, ${sourceCount(source.caught)} matched; unavailable ${isRecord(source.unavailable) && sourceCount(source.unavailable.count) !== "unknown" ? `${source.unavailable.atLeast === true ? "at least " : ""}${source.unavailable.count}` : "unknown"}. Original extraction binding is unknown; CI fixture import remains unimplemented.` : "";
      const failed = source && Array.isArray(source.warnings) ? source.warnings.filter(isRecord).map((w) => `${String(w.phase).replaceAll("_", " ")}${w.timedOut === true ? " (statement timeout)" : ""}`) : [];
      const warnNote = failed.length > 0 ? ` Could not finish: ${failed.join(", ")}; those rows are unknown.` : "";
      return `Deming added ${count(n(detail, "promoted"), "confirmed mistake")} as test cases and replayed ${count(n(detail, "replayed"), "case")}: ${n(detail, "caught")} still caught, ${regressions === 0 ? "no regressions" : count(regressions, "regression")}.${sourceNote}${warnNote}`;
    }
    case "scoreboard-snapshot": {
      const coverage = (detail.coverage ?? {}) as Detail;
      const accuracy = (detail.accuracy ?? {}) as Detail;
      const piles = Array.isArray((detail.queues as Detail | null)?.queues) ? ((detail.queues as Detail).queues as Array<{ alarms?: unknown[] }>) : null;
      const alarmed = piles ? piles.filter((pile) => Array.isArray(pile.alarms) && pile.alarms.length > 0).length : null;
      return `${detail.stored === true ? "Recorded" : "Read"} the daily scoreboard: coverage ${percentOf(coverage.rate)}, accuracy ${percentOf(accuracy.precision)} precision${alarmed == null ? "" : `, ${alarmed} of ${piles!.length} piles alarmed`}.`;
    }
    case "content-market-spread": {
      const picked = (detail.picked ?? null) as Detail | null;
      if (detail.draftId !== null && detail.draftId !== undefined && picked) return `Drafted a market-spread post for ${String(picked.metro)} for James to approve.`;
      return `Drafted no market-spread post this week (${String(detail.reason ?? "no metro passed the checks")}).`;
    }
    case "content-fee-depth": {
      const picked = (detail.picked ?? null) as Detail | null;
      if (detail.draftId !== null && detail.draftId !== undefined && picked) return `Drafted a fee-depth post for ${String(picked.metro)} for James to approve.`;
      return `Drafted no fee-depth post this week (${String(detail.reason ?? "no metro passed the checks")}).`;
    }
    case "content-od-by-state": {
      if (detail.draftId !== null && detail.draftId !== undefined) return `Drafted this week's fees-by-state article for James to publish.`;
      return `Drafted no fees-by-state article (${String(detail.reason ?? "the data did not pass the checks")}).`;
    }
    case "growth-contacts": {
      if (detail.schemaReady === false) return "Read no websites; the contacts tables are not there yet.";
      const checked = n(detail, "checked");
      if (!checked) return "No prospect was due a contact check.";
      return `Read ${count(checked, "prospect website")} and kept ${count(n(detail, "people"), "published executive address", "published executive addresses")}.`;
    }
    case "growth-contact-picks": {
      if (detail.schemaReady === false) return "Ranked no contacts; the ranking columns are not there yet.";
      const contacts = n(detail, "contacts");
      if (!contacts) return "No saved contact to rank.";
      return `Ranked ${count(contacts, "saved contact")} and marked ${count(n(detail, "primary"), "primary buyer contact")} and ${count(n(detail, "backup"), "backup")}.`;
    }
    case "growth-outreach": {
      if (detail.schemaReady === false) return "Drafted no emails; the queue or contacts tables are not there yet.";
      const drafted = n(detail, "drafted");
      if (!drafted) return "Drafted no first emails; no prospect passed the contact and source checks.";
      return `Drafted ${count(drafted, "first email")} for James to audit and send himself.`;
    }
    case "growth-withdraw": {
      const withdrawn = n(detail, "withdrawn");
      if (!withdrawn) return "Withdrew no first emails; every unreviewed draft still qualifies.";
      return `Withdrew ${count(withdrawn, "unreviewed first email")} that no longer qualified.`;
    }
    case "growth-learning": {
      if (detail.schemaReady === false) return "Wrote no report; the queue or outreach journey tables are not there yet.";
      if (detail.alreadyFiled === true) return `Found the week of ${String(detail.week)}'s report already in the queue.`;
      return `Filed what we learned for the week of ${String(detail.week)} for James to read.`;
    }
    case "growth-quote": {
      if (detail.schemaReady === false) return "Drafted no quotes; the queue or the leads' qualified columns are not there yet.";
      if (!n(detail, "qualified")) return "Checked the leads; none is marked qualified, so no quote was drafted.";
      const drafted = n(detail, "drafted");
      if (!drafted) return `Checked ${count(n(detail, "qualified"), "qualified lead")}; each already has a quote draft.`;
      return `Drafted ${count(drafted, "quote email")} for James to review and send himself.`;
    }
    case "growth-plan": {
      if (detail.schemaReady === false) return "Wrote no Monday plan; the queue or outreach journey tables are not there yet.";
      if (detail.alreadyFiled === true) return `Found the week of ${String(detail.week)}'s Monday plan already in the queue.`;
      return `Filed the Monday plan for the week of ${String(detail.week)} for James to read.`;
    }
    case "growth-proposals": {
      if (detail.schemaReady === false) return "Wrote no proposals; the queue or outreach journey tables are not there yet.";
      if (detail.alreadyFiled === true) return `Found the week of ${String(detail.week)}'s proposals already in the queue.`;
      const proposals = n(detail, "proposals");
      return proposals
        ? `Filed ${count(proposals, "proposed change")} for the week of ${String(detail.week)}, each with its counts.`
        : `Filed no proposed change for the week of ${String(detail.week)}: too little evidence yet.`;
    }
    case "growth-intel": {
      if (detail.schemaReady === false) return "Wrote no market brief; the queue is not there yet.";
      const findings = Array.isArray(detail.findings) ? detail.findings.length : 0;
      if (!findings) return "Read the regulator feeds and competitor pages; nothing new worth a brief.";
      return `Filed a market brief with ${count(findings, "finding")} for James to read.`;
    }
    case "growth-conversion": {
      if (detail.schemaReady === false) return "Wrote no conversion check; the queue is not there yet.";
      const broken = Array.isArray(detail.broken) ? detail.broken.length : 0;
      return broken
        ? `Found ${count(broken, "broken destination")} and filed the week's conversion check.`
        : "Checked every destination and the week's funnel, and filed the conversion check.";
    }
    case "growth-email-tests": {
      const tests = Array.isArray(detail.tests) ? (detail.tests as Array<{ live?: unknown }>) : [];
      const live = tests.filter((test) => test.live === true).length;
      const decided = Array.isArray(detail.decided) ? detail.decided.length : 0;
      if (!live) return `Read no email test; none is live yet (${count(tests.length, "planned test")}).`;
      if (decided) return `Decided ${count(decided, "email test")} and filed the result for James to approve.`;
      return `Read ${count(live, "live email test")}; none has enough sends to call yet.`;
    }
    case "growth-tools": {
      const fees = Array.isArray(detail.fees) ? (detail.fees as Array<{ fee?: unknown; checked?: unknown }>) : [];
      const counts = fees.map((fee) => `${String(fee.fee)} ${Number(fee.checked ?? 0)}`).join(", ");
      return `Ran the free price check for ${String(detail.state)}${counts ? ` (source-checked institutions: ${counts})` : ""}.`;
    }
    case "growth-press": {
      if (detail.schemaReady === false) return "Drafted no press pitches; the queue is not there yet.";
      const pitches = Array.isArray(detail.pitches) ? (detail.pitches as Array<{ draftId?: unknown }>) : [];
      const drafted = pitches.filter((pitch) => pitch.draftId !== null && pitch.draftId !== undefined).length;
      if (drafted) return `Drafted ${count(drafted, "press pitch", "press pitches")} for James to review and send himself.`;
      if (pitches.length) return `Picked ${count(pitches.length, "press pitch", "press pitches")} and wrote nothing (${String(detail.reason ?? "dry run")}).`;
      return `Drafted no press pitches (${String(detail.reason ?? "no outlet or finding passed the checks")}).`;
    }
    case "growth-intake": {
      if (detail.alreadyFiled === true) return `Found ${String(detail.agent)}'s ${String(detail.kind ?? "item").replace(/_/g, " ")} already in the queue.`;
      if (detail.draftId !== null && detail.draftId !== undefined) return `Filed ${String(detail.agent)}'s ${String(detail.kind ?? "item").replace(/_/g, " ")} into the queue for James to review.`;
      return "Filed nothing into the queue.";
    }
    case "growth-score": {
      const scored = Array.isArray(detail.scored) ? detail.scored.length : 0;
      const unscored = Array.isArray(detail.unscored) ? detail.unscored.length : 0;
      if (detail.schemaReady === false) return "Scored nothing; the queue's score columns are not there yet.";
      if (!scored && !unscored) return "No posted item was due a score this week.";
      return `Scored ${count(scored, "posted item")} from tracked visits and leads${unscored ? `; ${count(unscored, "item")} had no measure and stays unscored` : ""}.`;
    }
    case "marketing-score": {
      const scored = n(detail, "scored");
      return scored === 0 ? "Stored this month's market snapshot; no sent campaigns to score yet." : `Scored ${count(scored, "sent campaign")} and stored this month's market snapshot.`;
    }
    case "marketing-write": {
      const drafts = Array.isArray(detail.drafts) ? detail.drafts.length : 0;
      if (detail.already_drafted === true || detail.alreadyDrafted === true) return "This month's campaigns are already drafted and waiting for James.";
      return `Drafted ${count(drafts, "marketing campaign")} for James to approve.`;
    }
    case "marketing-states": {
      const drafts = Array.isArray(detail.drafts) ? detail.drafts.length : 0;
      return drafts ? `Drafted ${count(drafts, "state edition")} for James to approve.` : "No state editions to draft this month.";
    }
    case "marketing-send": {
      const sent = Array.isArray(detail.sent) ? detail.sent.length : 0;
      return `Sent ${count(sent, "approved marketing campaign")}.`;
    }
    case "lead-watch": {
      const owed = n(detail, "overdue") + n(detail, "email_failed");
      if (owed === 0) return "Checked the leads; none is waiting on a reply.";
      return detail.alert === "sent"
        ? `Emailed James about ${count(owed, "lead")} waiting on a reply.`
        : `Found ${count(owed, "lead")} waiting on a reply but could not email James (${String(detail.alert_reason ?? detail.alert ?? "unknown")}).`;
    }
    case "indexnow-ping": {
      const submitted = n(detail, "submitted");
      if (submitted > 0) return `Told Bing about ${count(submitted, "changed page")}.`;
      return detail.skipped === "no pages changed"
        ? "No institution pages changed in the last day."
        : `Did not notify Bing (${String(detail.skipped ?? "unknown")}).`;
    }
    case "briefing-refresh": {
      const stored = n(detail, "stored");
      const quarter = String(detail.quarter ?? "this quarter");
      if (detail.dryRun === true) return `Dry run: built ${quarter} briefings without storing them.`;
      return stored === 0
        ? `Every workspace already has its ${quarter} briefing.`
        : `Stored ${count(stored, `${quarter} briefing`)}.`;
    }
    case "competitor-alerts": {
      const alerts = n(detail, "alerts");
      if (detail.dryRun === true) return `Dry run: ${count(alerts, "competitor change alert")} would show in Alerts and watches.`;
      return alerts === 0
        ? "Checked local competitors; no verified fee change to show."
        : `Showed ${count(alerts, "competitor change alert")} in Alerts and watches.`;
    }
    case "pro-digest": {
      const withNews = n(detail, "withNews");
      if (detail.dryRun === true) return `Dry run: ${count(withNews, "Pro reader")} would get a Monday digest.`;
      if (detail.held === true) return `Counted ${count(withNews, "Pro reader")} for the Monday digest; sending is switched off.`;
      return `Sent ${count(n(detail, "sent"), "Monday digest")}.`;
    }
    case "pro-seat-check": {
      if (detail.passed === true) return "Checked team seats and peer groups end to end with test accounts; both work.";
      const problems = Array.isArray(detail.problems) ? detail.problems.length : 0;
      return detail.dryRun === true
        ? "Dry run: read the test workspace without changing it."
        : `Seat and peer-group check found ${count(problems, "problem")}.`;
    }
    case "daily-brief":
      return detail.delivery_status === "sent"
        ? "Sent the daily brief."
        : `Wrote the daily brief but did not email it (${String(detail.delivery_status ?? "unknown")}).`;
    default:
      return null;
  }
}

/** One sentence for a regulator-data (registry-*) step. */
function narrateRegistryStep(stepKey: string, detail: Detail): string | null {
  const partition = String(detail.partition_key ?? "");
  switch (stepKey) {
    case "registry-fdic-universe":
      return `Synced ${count(n(detail, "active_institutions"), "FDIC-insured bank")}${joinParts([
        n(detail, "inserted_institutions") > 0 && `${n(detail, "inserted_institutions")} added`,
        n(detail, "deactivated_institutions") > 0 && `${n(detail, "deactivated_institutions")} marked closed or merged`,
      ])}.`;
    case "registry-fdic-financials":
    case "registry-ncua-financials": {
      const agency = stepKey === "registry-fdic-financials" ? "FDIC" : "NCUA";
      if (detail.empty) return `Checked for ${partition || "new"} ${agency} call reports; not published yet.`;
      return `Loaded ${count(n(detail, "parsed_rows"), `${agency} call report`)} for ${partition || "the quarter"}${joinParts([
        n(detail, "unmatched_rows") > 0 && `${n(detail, "unmatched_rows")} not yet matched to an institution`,
        n(detail, "inserted_institutions") > 0 && `${n(detail, "inserted_institutions")} new credit unions`,
        n(detail, "deactivated_institutions") > 0 && `${n(detail, "deactivated_institutions")} credit unions marked inactive`,
      ])}.`;
    }
    case "registry-call-report-summaries": {
      const groups = [...((detail.groups_changed as string[] | undefined) ?? []), ...((detail.groups_removed as string[] | undefined) ?? [])];
      if (groups.length === 0) return `Checked ${count(n(detail, "filings"), "call-report filing")}; the quarterly income summary is current.`;
      return `${detail.dry_run === true ? "Would rebuild" : "Rebuilt"} the quarterly income summary for ${groups.join(", ")} (${count(n(detail, "rows_written"), "filing")}).`;
    }
    case "registry-fdic-sod":
      if (detail.empty) return `Checked for ${partition} branch deposit data; not published yet.`;
      return `Mapped ${count(n(detail, "branches"), "bank branch", "bank branches")} for ${partition}.`;
    case "registry-ncua-branches":
      if (detail.empty) return `Checked for ${partition} NCUA branch data; not published yet.`;
      return `Loaded ${count(n(detail, "branches"), "credit union branch", "credit union branches")} for ${partition}.`;
    case "registry-ncua-branch-geocode":
      if (n(detail, "attempted") === 0) return "No credit union branches were waiting for map coordinates.";
      return `Mapped ${count(n(detail, "matched"), "credit union branch", "credit union branches")}; ${n(detail, "remaining")} still to go.`;
    case "registry-cfpb":
      return `Recorded ${count(n(detail, "complaints"), "CFPB complaint")} for ${partition} across ${count(n(detail, "institutions"), "institution")}${joinParts([
        n(detail, "review_companies") > 0 && `${n(detail, "review_companies")} company names need review`,
      ])}.`;
    case "registry-sec-links":
      return `Linked ${count(n(detail, "accepted_links"), "SEC filer")} to bank holding companies${joinParts([
        n(detail, "review_links") > 0 && `${n(detail, "review_links")} need review`,
      ])}.`;
    case "registry-sec-filings":
      return `Refreshed SEC filings for ${count(n(detail, "ciks"), "holding company", "holding companies")}: ${count(n(detail, "filings"), "filing")}.`;
    case "registry-beige-book":
      return detail.empty ? null : `Loaded the ${String(detail.release_date ?? partition)} Beige Book (${count(n(detail, "sections"), "section")}).`;
    case "registry-fred":
      return `Refreshed ${count(n(detail, "refreshed_series"), "economic indicator")} from BLS, BEA and the Fed Board${
        Array.isArray(detail.still_on_fred_era_values) && detail.still_on_fred_era_values.length > 0
          ? `; ${detail.still_on_fred_era_values.length} still on FRED-era values`
          : ""
      }.`;
    case "registry-reg-news":
      return `Stored ${count(n(detail, "inserted"), "new regulator press release")} of ${n(detail, "fetched")} read.`;
    case "registry-fomc-minutes":
      return `Stored ${count(n(detail, "stored"), "new set of FOMC minutes", "new sets of FOMC minutes")}; ${n(detail, "remaining")} still to pull.`;
    case "registry-fed-publications":
      return `Stored ${count(n(detail, "inserted"), "new regional Fed publication")} of ${n(detail, "fetched")} read.`;
    case "registry-federal-register": {
      const stages = (detail.stages ?? {}) as Record<string, unknown>;
      const open = typeof stages.comment_open === "number" ? stages.comment_open : 0;
      const stored = detail.shadow ? "stored none (shadow mode)" : `stored ${n(detail, "stored")}`;
      return `Read ${count(n(detail, "fetched"), "Federal Register rule")}, ${open} open for comment; ${stored}.`;
    }
    case "registry-federal-bills": {
      if (detail.missing_key) return "Skipped federal bills: the Congress.gov key is not set.";
      const stored = detail.shadow ? "stored none (shadow mode)" : `stored ${n(detail, "stored")}`;
      return `Found ${count(n(detail, "fetched"), "federal bank fee bill")} in ${n(detail, "scanned")} bills; ${stored}.`;
    }
    case "registry-state-bills": {
      if (detail.missing_key) return "Skipped state bills: the Open States key is not set.";
      const stored = detail.shadow ? "stored none (shadow mode)" : `stored ${n(detail, "stored")}`;
      const states = Array.isArray(detail.states) ? detail.states.length : 0;
      return `Read ${count(states, "state")} and found ${count(n(detail, "fetched"), "state bank fee bill")}; ${stored}.`;
    }
    case "registry-state-regulators":
      return `Synced ${count(n(detail, "agencies"), "state regulator")}.`;
    case "registry-state-reg-news": {
      const stored = detail.shadow ? "stored none (shadow mode)" : `stored ${n(detail, "stored")}`;
      return `Read news from ${n(detail, "read")} of ${count(n(detail, "agencies"), "state regulator site")}: ${count(n(detail, "fetched"), "item")}, ${n(detail, "fee_related")} about fees; ${stored}.`;
    }
    case "registry-state-bill-news": {
      const stored = detail.shadow ? "stored none (shadow mode)" : `stored ${n(detail, "stored")}`;
      return `Found ${count(n(detail, "fetched"), "news story", "news stories")} on state fee bills (${n(detail, "bills_with_news")} of ${n(detail, "bills")} bills covered); ${stored}.`;
    }
    case "registry-enforcement":
      return `Refreshed ${count(n(detail, "upserted"), "enforcement action")} from the OCC and the Federal Reserve.`;
    case "registry-state-enforcement": {
      const states = Array.isArray(detail.by_state) ? (detail.by_state as Array<{ pages?: number }>).filter((s) => (s.pages ?? 0) > 0).length : 0;
      return `Read ${count(states, "state banking department")} and refreshed ${count(n(detail, "upserted"), "state enforcement order")}.`;
    }
    case "registry-wire-research": {
      if (detail.schema_missing) return "Skipped Regulatory Wire research notes (migration not applied yet).";
      if (detail.shadow) {
        return `Picked ${count(n(detail, "selected"), "wire item")} for research notes and could read ${n(detail, "would_summarise")}; wrote none (shadow mode).`;
      }
      // "0 failed" hid a budget stop for a day (#1149): say which cap stopped it and what waits.
      const stopped = detail.budget_stopped === true
        ? ` Stopped by a budget cap with ${count(n(detail, "budget_waiting"), "item")} waiting: ${String(detail.budget_reason ?? "the cap was not recorded").replace(/\.$/, "")}.`
        : "";
      return `Wrote ${count(n(detail, "written"), "Regulatory Wire research note")} from ${count(n(detail, "selected"), "item")}; ${n(detail, "unreadable")} unreadable, ${n(detail, "failed")} failed.${stopped}`;
    }
    default:
      return null;
  }
}

export interface NarratableEvent {
  eventType: string;
  status: string;
  message: string;
  detail: Detail;
  stepKey: string | null;
  stateCode: string | null;
}

/**
 * A sentence for any ledger event worth showing a person, or null for noise
 * (step started, run bookkeeping that the step lines already cover).
 */
export function narrateEvent(event: NarratableEvent): string | null {
  switch (event.eventType) {
    case "step.finished":
      return event.stepKey ? narrateStepFinished(event.stepKey, event.detail, event.stateCode) : null;
    case "step.failed":
      return `Stopped with an error${event.stepKey ? ` while working on "${event.stepKey}"` : ""}: ${shorten(event.message)}`;
    case "publish_sweeps.sweep_failed":
      return `A publish sweep failed and was rolled back on its own: ${shorten(event.message)}`;
    case "step.reaped":
      return "A step got stuck, so it was restarted.";
    case "step.dead":
      return "A step got stuck three times and was stopped. It needs a look.";
    case "run.blocked":
      return `Couldn't start: ${shorten(event.message)}`;
    case "run.completed":
      return event.stateCode ? `Finished the ${event.stateCode} run.` : "Finished the run.";
    default:
      return null;
  }
}

/**
 * The answer-key relabel that opens the score step (#1099), as a lead-in sentence; empty when it
 * changed nothing. A dry run lists the lines and changes none, so it never says "relabelled".
 */
function narrateAnswerKeyRelabel(relabel: Detail | null): string {
  if (!relabel) return "";
  if (typeof relabel.error === "string") return `Atlas's answer-key relabel failed (${shorten(relabel.error, 80)}). `;
  const changed = Array.isArray(relabel.changed) ? relabel.changed.length : 0;
  if (changed === 0) return "";
  return relabel.dry_run === true
    ? `Atlas would relabel ${count(changed, "answer-key line")} by James's decisions (dry run, nothing changed). `
    : `Atlas relabelled ${count(changed, "answer-key line")} by James's decisions. `;
}

function shorten(message: string, max = 140): string {
  const clean = message.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Which crew member a step key belongs to, for steps recorded without an agent. Publisher steps
 * are Gutenberg's from #1075 step 2 (`gutenberg/names.ts` `PUBLISHER_STEP_KEYS`, a test keeps the two
 * equal); Hamilton keeps the product's steps.
 */
export const STEP_OWNER: Record<string, AdminAgent> = {
  enhance: "atlas",
  "state-expert": "atlas",
  "daily-brief": "atlas",
  "lead-watch": "atlas",
  "indexnow-ping": "atlas",
  "pro-digest": "atlas",
  "pro-seat-check": "atlas",
  "competitor-alerts": "hamilton",
  "briefing-refresh": "hamilton",
  "content-fee-depth": "growth",
  "content-market-spread": "growth",
  "content-od-by-state": "growth",
  "growth-contacts": "growth",
  "growth-contact-picks": "growth",
  "growth-outreach": "growth",
  "growth-withdraw": "growth",
  "growth-learning": "growth",
  "growth-quote": "growth",
  "growth-plan": "growth",
  "growth-proposals": "growth",
  "growth-intel": "growth",
  "growth-conversion": "growth",
  "growth-email-tests": "growth",
  "growth-tools": "growth",
  "growth-press": "growth",
  "growth-intake": "growth",
  "growth-score": "growth",
  "marketing-score": "growth",
  "marketing-write": "growth",
  "marketing-send": "growth",
  "marketing-states": "growth",
  "score-answer-key": "atlas",
  "bayes-replay-ledger": "atlas",
  "schedule-check": "atlas",
  "atlas-city-repair": "atlas",
  "atlas-storage-retention": "atlas",
  "atlas-lesson-sync": "atlas",
  "deming-fresh-audit": "atlas",
  "deming-benchmark-health": "atlas",
  "deming-data-quality": "atlas",
  "deming-source-health": "atlas",
  "deming-filings-reconcile": "atlas",
  "deming-knox-misses": "atlas",
  "deming-playbook-check": "atlas",
  "deming-change-outcomes": "atlas",
  "deming-error-fix-recheck": "atlas",
  "deming-error-classes": "atlas",
  "deming-monthly-review": "atlas",
  "deming-sunday-maintenance": "atlas",
  "deming-regression": "atlas",
  "deming-answer-key-rekey": "atlas",
  "deming-reconcile": "atlas",
  "darwin-release-review-sample": "darwin",
  "knox-second-reader": "knox",
  "scoreboard-snapshot": "atlas",
  "hamilton-answer-eval": "hamilton",
  "hamilton-paid-answer-eval": "hamilton",
  "hamilton-gate-replay": "hamilton",
  "hamilton-paid-gate-replay": "hamilton",
  "study-fee-dependence": "hamilton",
  "study-local-income": "hamilton",
  "study-concentration": "hamilton",
  "study-fee-income": "hamilton",
  "study-inferred-volume": "hamilton",
  discover: "magellan",
  "discover-paid": "magellan",
  rescue: "magellan",
  fetch: "magellan",
  "public-discovery": "magellan",
  "public-audit": "magellan",
  "hmda-identity-repair": "hoovie",
  "registry-fdic-universe": "hoovie",
  "registry-fdic-financials": "hoovie",
  "registry-ncua-financials": "hoovie",
  "registry-fdic-sod": "hoovie",
  "registry-ncua-branches": "hoovie",
  "registry-ncua-branch-geocode": "hoovie",
  "registry-cfpb": "hoovie",
  "registry-sec-links": "hoovie",
  "registry-sec-filings": "hoovie",
  "registry-beige-book": "hoovie",
  "registry-fred": "hoovie",
  "registry-reg-news": "hoovie",
  "registry-fomc-minutes": "hoovie",
  "registry-fed-publications": "hoovie",
  "registry-federal-register": "hoovie",
  "registry-federal-bills": "hoovie",
  "registry-state-bills": "hoovie",
  "registry-state-regulators": "hoovie",
  "registry-state-reg-news": "hoovie",
  "registry-state-bill-news": "hoovie",
  "registry-enforcement": "hoovie",
  "registry-state-enforcement": "hoovie",
  "registry-wire-research": "hoovie",
  "registry-call-report-summaries": "hoovie",
  read: "rosetta",
  "read-paid": "rosetta",
  extract: "knox",
  "extract-paid": "knox",
  review: "knox",
  classify: "darwin",
  "verify-paid": "darwin",
  verify: "darwin",
  "public-cluster": "darwin",
  publish: "gutenberg",
  "lane-sync": "atlas",
  "publish-index": "gutenberg",
  "publish-context": "gutenberg",
  "publish-sweeps": "gutenberg",
  "report-render": "hamilton",
  "report-reconcile": "hamilton",
  "report-close": "hamilton",
  "category-guard": "gutenberg",
  "frequency-fill": "gutenberg",
  "source-link-repair": "gutenberg",
  "audience-relabel": "darwin",
  "public-diagnose": "gutenberg",
};
