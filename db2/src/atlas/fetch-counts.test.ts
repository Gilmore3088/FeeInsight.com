import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visitCounts } from './fetch.ts';

test('should_count_magellan_visits_by_their_short_kind', () => {
  assert.deepEqual(visitCounts([{ visit: 'refind' }, { visit: 'refind' }, { visit: 'refresh_then_find' }, { visit: 'fresh' },
    { visit: 'free text (with a reason)' }]), { visit_refind: 2, visit_refresh_then_find: 1, visit_fresh: 1, visit_other: 1 });
});
