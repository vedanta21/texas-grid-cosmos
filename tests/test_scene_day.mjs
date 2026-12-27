// The sun of the miniature takes a path of its own, but it keeps the real hours.
import assert from 'node:assert/strict';
import test from 'node:test';
import { alongPaths, dayAt, light, lightFrom, lookAt, onPath, sunTimes, wayThrough } from '../site/scene/day.js';
import { LOOKS as PAPER } from '../site/scene/paper/looks.js';
import { LOOKS as STORYBOOK } from '../site/scene/storybook/looks.js';
import { onScreen, seat } from '../site/scene/view-limits.js';

const midnight = (day, zone) => Date.parse(`${day}T00:00:00${zone}`) / 1000;
const MAY = midnight('2025-05-06', '-05:00');
const times = sunTimes(MAY);
const STYLES = { STORYBOOK, PAPER };

test('sunrise and sunset are the real ones for the middle of Texas', () => {
  // Between those of Austin (6:43 AM and 8:12 PM) and Midland (6:57 AM and 8:33 PM)
  assert.ok(times.rise > 6 * 60 + 43 && times.rise < 6 * 60 + 57, `${times.rise}`);
  assert.ok(times.set > 20 * 60 + 12 && times.set < 20 * 60 + 33, `${times.set}`);
  const winter = sunTimes(midnight('2025-12-21', '-06:00'));
  assert.ok(winter.set - winter.rise < 10.3 * 60 && times.set - times.rise > 13.4 * 60, 'and days are short in winter');
});

test('the sun is up between them, and the moon for the rest of the day', () => {
  for (let minute = 0; minute < 1440; minute++) {
    const { sun, moon } = alongPaths(minute, times);
    const day = minute > times.rise && minute < times.set;
    assert.equal(sun > 0 && sun < 1, day, `the sun at ${minute}`);
    assert.equal(moon > 0 && moon < 1, !day, `the moon at ${minute}`);
  }
});

test('it goes from the right of the starting view to the left, highest around the middle', () => {
  const [from, to] = [[0.5, 0.4], [-0.6, 0.3]];
  assert.deepEqual(onPath(0, from, to, 0.85).map((part) => Number(part.toFixed(6))), from);
  assert.deepEqual(onPath(1, from, to, 0.85).map((part) => Number(part.toFixed(6))), to);
  assert.ok(Math.abs(onPath(0.5, from, to, 0.85)[1] - 0.85) < 1e-9);
  assert.ok(onPath(-0.02, from, to, 0.85)[1] < from[1] && onPath(1.02, from, to, 0.85)[1] < to[1], 'and it is lower than that before and after');
});

test('a spot of the starting view stays where it was asked for', () => {
  const view = { x: 0.2, z: 0.1, turn: 0.15, tilt: 0.95, distance: 17 };
  const { at } = seat(view);
  for (const spot of [[0.6, 0.8], [-0.7, 0.3], [0, 0]]) {
    const way = wayThrough(spot, view, 1.7);
    const seen = onScreen(at.map((part, i) => part + way[i] * 50), view, 1.7);
    assert.ok(Math.hypot(seen[0] - spot[0], seen[1] - spot[1]) < 1e-6, `${seen} instead of ${spot}`);
  }
});

test('light comes from the east in the morning and never so low that shadows have no end', () => {
  assert.ok(lightFrom(0.05)[0] > 0.8 && lightFrom(0.95)[0] < -0.8 && lightFrom(0.5)[1] > 0.9);
  for (let along = -0.5; along <= 1.5; along += 0.01) {
    const way = lightFrom(along);
    assert.ok(Math.abs(Math.hypot(...way) - 1) < 1e-9 && way[1] > 0.358, `${along}: ${way}`);
  }
});

test('the colors of the day never jump, in either style', () => {
  for (const [name, looks] of Object.entries(STYLES)) {
    let before = null;
    for (let minute = 0; minute < 1440; minute++) {
      const { look } = dayAt(minute, MAY, times, looks);
      delete look.up;
      for (const [part, value] of Object.entries(look)) {
        const numbers = [value].flat();
        assert.ok(numbers.every((number) => Number.isFinite(number) && number >= 0), `${name}, ${part} at ${minute}`);
        if (before) numbers.forEach((number, i) => assert.ok(Math.abs(number - [before[part]].flat()[i]) < 0.075, `${name}, ${part} jumps at ${minute}`));
      }
      before = look;
    }
  }
});

test('Texas has light at every hour, and stars only at night', () => {
  for (const [name, looks] of Object.entries(STYLES)) {
    for (let minute = 0; minute < 1440; minute += 5) {
      const { look, up } = dayAt(minute, MAY, times, looks);
      const all = look.lightColor.map((part, i) => part + look.skyLight[i]);
      assert.ok(0.2126 * all[0] + 0.7152 * all[1] + 0.0722 * all[2] > 0.3, `${name} is too dark at ${minute}`);
      if (up > 0) assert.ok(look.stars < 0.02, `${name} has stars at ${minute}`);
      if (up < -18) assert.equal(look.stars, 1);
    }
  }
});

test('a color comes out as it was written', () => {
  const looks = [{ up: 0, color: '#ff8040', much: 1 }, { up: 10, color: '#204080', much: 3 }];
  assert.deepEqual(lookAt(looks, -5).color, light('#ff8040'));
  assert.equal(lookAt(looks, 5).much, 2);
  lookAt(looks, 10).color.forEach((part, i) => assert.ok(Math.abs(part - light('#204080')[i]) < 1e-3));
});
