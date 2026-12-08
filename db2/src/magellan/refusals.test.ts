import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRefusal, standingRefusal, type MagellanState } from './store.ts';

const at = '2026-12-08T04:09:22.530Z';
const state = (refusedHosts: MagellanState['refusedHosts']): MagellanState => ({ institutions: {}, documents: [], refusedHosts });

test('should_ask_again_a_host_whose_bare_403_was_its_own_robots_txt_before_3088', () => {
  // Oregon run 1: castpartsfcu.org's robots.txt answered 403; it was stored bare, and the www host
  // that redirected to it carries the robots.txt wording.
  const s = state({
    'castpartsfcu.org': { at, institutionId: 10011905, reason: 'the site answered 403' },
    'www.castpartsfcu.org': { at, institutionId: 10068742, reason: `robots.txt at castpartsfcu.org: the site answered 403, at ${at} (institution 10011905) (earlier in this run)` },
  });
  assert.equal(standingRefusal(s, 'castpartsfcu.org'), undefined);
  assert.equal(standingRefusal(s, 'www.castpartsfcu.org'), undefined);
});

test('should_keep_a_bare_403_with_no_sign_it_came_from_robots_txt', () => {
  const s = state({ 'www.key.com': { at, institutionId: 17534, reason: 'the site answered 403' } });
  assert.ok(standingRefusal(s, 'www.key.com'), 'a page 403 is a refusal and is never asked again');
});

test('should_keep_a_robots_txt_bot_challenge_as_a_refusal', () => {
  const s = state({ 'www.mapscu.com': { at, institutionId: 10064166, reason: 'robots.txt at www.mapscu.com: the site answered with a bot challenge' } });
  assert.ok(standingRefusal(s, 'www.mapscu.com'));
});

test('should_leave_a_stored_refusal_with_the_institution_that_met_it', () => {
  const s = state({ 'www.sspfcu.com': { at, institutionId: 10013416, reason: 'robots.txt at sunsetcu.com: the site answered 403' } });
  assert.equal(newRefusal(s, 'www.sspfcu.com', `robots.txt at sunsetcu.com: the site answered 403, at ${at} (institution 10013416) (earlier in this run)`), false,
    'a repeat seen while another institution runs is not written against it');
  assert.equal(newRefusal(s, 'new.example.test', 'the site answered 403'), true);
});

test('should_save_a_new_refusal_over_a_stored_reason_that_no_longer_stands', () => {
  const s = state({ 'www.columbiacu.org': { at, institutionId: 10068186, reason: 'robots.txt at www.columbiacu.org: the site answered 429' } });
  assert.equal(newRefusal(s, 'www.columbiacu.org', 'the site answered 403'), true);
  const live = state({ 'www.key.com': { at, institutionId: 17534, reason: 'the site answered 403' } });
  assert.equal(newRefusal(live, 'www.key.com', 'the site answered with a bot challenge'), false, 'a standing refusal is not rewritten');
});
