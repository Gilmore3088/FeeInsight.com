/**
 * Ordinary identity rollout needs a separate reviewed release after the bounded pilot.
 * #2266 blocks it: preserved own LEIs need durable publisher conflict/shared-owner holds.
 * A partition receipt alone is insufficient because a later failure replaces its detail.
 */
export const HMDA_ORDINARY_IDENTITY_WRITES_ENABLED = false;
export const FDIC_OWN_LEI_WRITES_ENABLED = false;
/**
 * Durable evidence collection: on after James's schema/data authorization (2026-11-29). Set false
 * to stop new hold rows; holds already written stay and keep vetoing matches.
 */
export const FDIC_IDENTITY_HOLD_WRITES_ENABLED = true;
/**
 * Apply/rollback of the manual ten-bank repair: on after James's production authorization
 * (2026-11-29). Each apply or rollback is still one admin-queued manual run. Set false to refuse both.
 */
export const HMDA_REPAIR_WRITES_ENABLED = true;
