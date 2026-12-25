// Checks how a game in progress is kept through a reload. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isWhole } from '../site/js/keep.js';

test('a kept game goes on only if it has every part a fresh one has', () => {
  const fresh = { state: 'asking', round: 1, answers: [], result: null };
  const kept = JSON.parse(JSON.stringify({ ...fresh, round: 4, answers: [70, 20, 55] }));
  assert.ok(isWhole(kept, fresh));
  for (const part of Object.keys(fresh)) assert.ok(!isWhole({ ...kept, [part]: undefined }, fresh), part);
  for (const nothing of [null, undefined, 5, 'game']) assert.ok(!isWhole(nothing, fresh));
});
