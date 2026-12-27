// The weather file for the 3D scene, read the way the page reads it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MEANS, openSky } from '../site/game/sky-file.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../frozen/site/skies/${name}`, import.meta.url)));
const sky = openSky(read('0.json'), read('index.json'));
const day = sky.upTo(24);

test('the saved day has every hour, and values that can be real', () => {
  assert.equal(sky.hours, 24);
  for (let hour = 0; hour < 24; hour++) {
    const reading = day.reading(hour);
    assert.deepEqual(Object.keys(reading), Object.keys(MEANS));
    for (const part of ['cloudLow', 'cloudMid', 'cloudHigh']) assert.ok(reading[part].every((cover) => cover >= 0 && cover <= 100));
    assert.ok(reading.windFrom.every((degrees) => degrees >= 0 && degrees <= 360));
    assert.ok(reading.temperature.every((degrees) => degrees > 30 && degrees < 110)); // it was a mild day in May
    assert.ok(reading.snow.every((snow) => snow === 0));
  }
});

test('what the page reads is what the service sent, to the nearest level', () => {
  assert.ok(Math.abs(day.reading(16).temperature[30] - 71.8) <= 0.8);
  assert.ok(Math.abs(day.reading(16).windFrom[30] - 272) <= 2);
  assert.ok(Math.abs(day.reading(12).sun[5] - 713) <= 6);
});

test('the sun shines on the hours it should, so no hour is off by one', () => {
  const total = Array.from({ length: 24 }, (_, hour) => day.reading(hour).sun.reduce((sum, value) => sum + value, 0));
  // Each value is for the hour before. The sun rose from 6:20 in the east to 7:20 in the west, and set from 8:00 to 8:50.
  assert.equal(total[5], 0);
  assert.equal(total[22], 0);
  assert.ok(total[8] > 0 && total[20] > 0);
  const brightest = total.indexOf(Math.max(...total));
  assert.ok(brightest >= 13 && brightest <= 15, `brightest at ${brightest}`);
});

test('an hour that has not come yet cannot be read', () => {
  assert.throws(() => sky.upTo(10).reading(10), RangeError);
});
