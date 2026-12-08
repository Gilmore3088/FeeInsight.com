import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRefusal, standingRefusal, type MagellanState } from './store.ts';

const at = '2026-12-08T04:09:22.530Z';
const state = (refusedHosts: MagellanState['refusedHosts']): MagellanState => ({ institutions: {}, documents: [], refusedHosts });

test('should_keep_a_bare_403_standing_even_when_a_hop_names_it_as_robots_txt', () => {
  // The hop's wording can be a copy of the host's own page refusal ("earlier in this run"), so it
  // proves nothing: a host that refused is never asked again.
  const s = state({
    'castpartsfcu.org': { at, institutionId: 10011905, reason: 'the site answered 403' },
    'www.castpartsfcu.org': { at, institutionId: 10011905, reason: `robots.txt at castpartsfcu.org: the site answered 403, at ${at} (institution 10011905) (earlier in this run)` },
  });
  assert.ok(standingRefusal(s, 'castpartsfcu.org'));
});

test('should_keep_a_bare_403_with_no_sign_it_came_from_robots_txt', () => {
  const s = state({ 'www.key.com': { at, institutionId: 17534, reason: 'the site answered 403' } });
  assert.ok(standingRefusal(s, 'www.key.com'), 'a page 403 is a refusal and is never asked again');
});

test('should_keep_a_robots_txt_bot_challenge_as_a_refusal', () => {
  const s = state({ 'www.mapscu.com': { at, institutionId: 10064166, reason: 'robots.txt at www.mapscu.com: the site answered with a bot challenge' } });
  assert.ok(standingRefusal(s, 'www.mapscu.com'));
});

test('should_leave_a_standing_refusal_with_the_institution_that_met_it', () => {
  // Oregon run 2: entries were rewritten against whichever institution ran next (Teamsters).
  const s = state({ 'www.yourgcu.org': { at, institutionId: 10063476, reason: 'the site answered 403' } });
  assert.equal(newRefusal(s, 'www.yourgcu.org', `the site answered 403, at ${at} (institution 10063476) (earlier in this run)`), false,
    'a repeat seen while another institution runs is not written against it');
  assert.equal(newRefusal(s, 'new.example.test', 'the site answered 403'), true);
});

test('should_save_a_new_refusal_over_a_stored_reason_that_no_longer_stands', () => {
  const s = state({ 'www.columbiacu.org': { at, institutionId: 10068186, reason: 'robots.txt at www.columbiacu.org: the site answered 429' } });
  assert.equal(newRefusal(s, 'www.columbiacu.org', 'the site answered 403'), true);
  const live = state({ 'www.key.com': { at, institutionId: 17534, reason: 'the site answered 403' } });
  assert.equal(newRefusal(live, 'www.key.com', 'the site answered with a bot challenge'), false, 'a standing refusal is not rewritten');
});

test('should_word_a_hop_to_a_page_refused_host_so_it_stands', () => {
  const s = state({ 'www.x.test': { at, institutionId: 1, reason: 'redirects to x.test, which refused: the site answered 403 (earlier in this run)' } });
  assert.ok(standingRefusal(s, 'www.x.test'), 'a hop to a host that refused its page is a refusal too');
});

test('should_save_a_refusal_met_through_an_earlier_refused_hop_over_a_stale_entry', () => {
  const s = state({ 'h.test': { at, institutionId: 1, reason: 'the site answered 429' } });
  assert.equal(newRefusal(s, 'h.test', 'robots.txt at y.test: the site answered with a bot challenge (earlier in this run)'), true);
});
