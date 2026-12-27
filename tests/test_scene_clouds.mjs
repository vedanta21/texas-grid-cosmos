// Clouds may look like in a storybook, but the recorded weather decides where they are. And none of
// it may show before it was known.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { openSky } from '../site/game/sky-file.js';
import { createCloudField, KINDS, scatter } from '../site/scene/cloud-field.js';
import { REACH } from '../site/scene/settings.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../frozen/site/${name}`, import.meta.url)));
const { outline } = read('miniature.json');
const sky = openSky(read('skies/0.json'), read('skies/index.json'));
const { nets } = sky.upTo(1);

// A sky with the same weather everywhere, except for what change gives for an hour
const plain = (hours, change = () => ({})) => {
  const list = Array.from({ length: hours }, (_, hour) => {
    const values = { cloudLow: 0, cloudMid: 0, cloudHigh: 0, rain: 0, wind: 0, windFrom: 270, ...change(hour) };
    return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, new Array(400).fill(value)]));
  });
  return {
    nets, hours,
    reading(hour) {
      assert.ok(hour < hours, `asked for hour ${hour} when only ${hours} were known`);
      return list[hour];
    },
  };
};
const look = (field) => field.clouds.map(({ x, z, size, wet, cover }) => [x, z, size, wet, cover]);
const seen = (field) => field.clouds.filter(({ size }) => size > 0);

test('at any minute, the clouds use nothing but what was known', () => {
  for (let hours = 1; hours <= 24; hours++) {
    const known = sky.upTo(hours);
    const guarded = { ...known, nets: known.nets, hours: known.hours, reading: (hour) => (assert.ok(hour < hours, `hour ${hour} of ${hours}`), known.reading(hour)) };
    const field = createCloudField(outline);
    for (const minute of [hours * 60, hours * 60 + 14, hours * 60 + 59]) field.set(minute, guarded, false);
  }
});

test('later weather changes nothing about an earlier picture', () => {
  const [calm, storm] = [createCloudField(outline), createCloudField(outline)];
  const early = (hour) => ({ cloudLow: 60, wind: 12, ...(hour > 5 && { cloudLow: 100, rain: 20, wind: 50 }) });
  calm.set(5 * 60 + 40, plain(6, early), false);
  storm.set(23 * 60, plain(24, early), false); // the same field had seen the whole day, and then goes back
  storm.set(5 * 60 + 40, plain(6, early), false);
  assert.deepEqual(look(storm), look(calm));
});

test('more recorded cover means more clouds, and a clear sky has none', () => {
  const field = createCloudField(outline);
  const count = (cloudLow) => {
    field.set(120, plain(2, () => ({ cloudLow })), false);
    return seen(field).length;
  };
  const counts = [0, 25, 50, 75, 100].map(count);
  assert.equal(counts[0], 0);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] >= counts[i - 1], `${counts}`);
  assert.ok(counts[2] > counts[4] * 0.3 && counts[2] < counts[4] * 0.9, `half covered: ${counts}`);
});

test('even a full sky leaves Texas in view', () => {
  const field = createCloudField(outline);
  field.set(120, plain(2, () => ({ cloudLow: 100 })), false);
  // A cloud is about as deep as half its width. Their sum counts places under two clouds twice, so it's too high.
  const shade = seen(field).reduce((sum, { size }) => sum + (Math.PI / 4) * size * size * 0.55, 0);
  assert.ok(shade < 0.6 * 56, `${shade} of the 56 square units that Texas has`);
});

test('clouds keep their distance, also across the side where they come back in', () => {
  for (const [name, { apart, seed }] of Object.entries(KINDS)) {
    const spots = scatter(apart, seed);
    assert.ok(spots.length > 15, `${name}: ${spots.length}`);
    for (const a of spots) for (const b of spots) {
      if (a === b) continue;
      const [dx, dz] = [0, 1].map((axis) => {
        const off = Math.abs(axis ? a.z - b.z : a.x - b.x);
        return Math.min(off, 2 * REACH[axis] - off);
      });
      assert.ok(Math.hypot(dx, dz) >= apart - 1e-9, name);
    }
  }
});

test('they drift with the wind', () => {
  const field = createCloudField(outline);
  const west = plain(3, () => ({ cloudLow: 100, wind: 30, windFrom: 270 }));
  field.set(120, west, false);
  const before = field.clouds.map(({ x, z }) => [x, z]);
  field.set(140, west, false);
  field.clouds.forEach(({ x, z }, i) => {
    const moved = (x - before[i][0] + 2 * REACH[0]) % (2 * REACH[0]);
    assert.ok(Math.abs(moved - 10 / 69) < 0.03, `10 miles east in 20 minutes, not ${moved * 69}`);
    assert.ok(Math.abs(z - before[i][1]) < 1e-6);
  });
});

test('they make room where the scene asks for it', () => {
  const field = createCloudField(outline);
  field.set(120, plain(2, () => ({ cloudLow: 100 })), false, (x) => (x > 0 ? 0 : 1));
  assert.ok(seen(field).length > 3 && seen(field).every(({ x }) => x <= 0));
});
