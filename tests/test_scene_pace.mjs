// The scene lowers and raises its detail by itself, in steps nobody can see.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPace, GOAL } from '../site/scene/pace.js';

function run(pace, frames, between) {
  const seen = [pace.detail];
  for (let i = 0; i < frames; i++) {
    pace.note(typeof between === 'function' ? between(i) : between);
    seen.push(pace.detail);
  }
  return seen;
}

test('late frames bring the detail down, and never in a jump', () => {
  const seen = run(createPace(), 1200, GOAL * 2);
  assert.equal(seen.at(-1), 0);
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1]) <= 0.0501);
});

test('with room to spare it climbs to full detail and stays', () => {
  const pace = createPace();
  run(pace, 3000, GOAL);
  assert.equal(pace.detail, 1);
  assert.ok(run(pace, 600, GOAL).every((detail) => detail === 1));
});

test('one late frame now and then changes nothing', () => {
  const pace = createPace({ detail: 1 });
  assert.ok(run(pace, 2000, (i) => (i % 40 === 0 ? 50 : GOAL)).every((detail) => detail === 1));
});

test('it does not swing back and forth around what the device can do', () => {
  const pace = createPace();
  let turns = 0;
  let last = 0;
  let before = pace.detail;
  for (let i = 0; i < 60 * 120; i++) { // two minutes on a device that can only do 0.5
    pace.note(pace.detail > 0.5 ? GOAL * 2 : GOAL);
    const way = Math.sign(pace.detail - before);
    if (way && way !== last) [turns, last] = [turns + 1, way];
    before = pace.detail;
  }
  assert.ok(turns <= 12, `${turns} turns`);
  assert.ok(pace.detail > 0.35 && pace.detail <= 0.56, `ended at ${pace.detail}`);
});

test('the summary tells the average and the slowest frames', () => {
  const pace = createPace();
  run(pace, 200, (i) => (i < 2 ? 50 : 10));
  const { frames, average, slowest1 } = pace.summary();
  assert.equal(frames, 200);
  assert.ok(Math.abs(average - 10.4) < 0.01);
  assert.equal(slowest1, 50);
});
