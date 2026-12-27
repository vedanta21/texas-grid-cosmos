// The sun has to stand where it really stood. The times are from the US Naval Observatory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { degreesUp, liftedTo, sunDirection } from '../site/scene/sun.js';

const PLACES = {
  Austin: { latitude: 30.267, longitude: -97.743 },
  'El Paso': { latitude: 31.76, longitude: -106.49 },
  Houston: { latitude: 29.76, longitude: -95.37 },
  Amarillo: { latitude: 35.2, longitude: -101.83 },
};
const TIMES = [
  ['Austin', '2025-05-06', '-05:00', '06:43', '13:28', '20:12'],
  ['El Paso', '2025-06-21', '-06:00', '06:01', '13:08', '20:15'],
  ['Houston', '2025-12-21', '-06:00', '07:13', '12:20', '17:27'],
  ['Amarillo', '2025-03-20', '-05:00', '07:50', '13:55', '19:59'],
];
const HORIZON = -0.833; // degrees: air bends the light, so the sun's edge shows a little early
const seconds = (day, clock, zone) => Date.parse(`${day}T${clock}:00${zone}`) / 1000;

test('it rises and sets within a minute and a half of the real times', () => {
  for (const [place, day, zone, rise, , set] of TIMES) {
    for (const [name, clock, way] of [['rise', rise, 1], ['set', set, -1]]) {
      const time = seconds(day, clock, zone);
      const up = (after) => way * (degreesUp(sunDirection(time + after, PLACES[place])) - HORIZON);
      assert.ok(up(-90) < 0 && up(90) > 0, `sun${name} in ${place} on ${day}`);
    }
  }
});

test('it stands in the south when it is highest', () => {
  for (const [place, day, zone, , noon] of TIMES) {
    const [x, y, z] = sunDirection(seconds(day, noon, zone), PLACES[place]);
    assert.ok(Math.abs(x) < 0.006 && z > 0, `${place} on ${day}`);
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-9);
  }
});

test('it comes up in the east and goes down in the west', () => {
  assert.ok(sunDirection(seconds('2025-05-06', '07:00', '-05:00'))[0] > 0.9);
  assert.ok(sunDirection(seconds('2025-05-06', '20:00', '-05:00'))[0] < -0.9);
});

test('lifting a low sun keeps its place on the compass', () => {
  const low = sunDirection(seconds('2025-05-06', '20:10', '-05:00'));
  const lifted = liftedTo(12, low);
  assert.ok(Math.abs(degreesUp(lifted) - 12) < 1e-9);
  assert.ok(Math.abs(Math.hypot(...lifted) - 1) < 1e-9);
  assert.ok(Math.abs(Math.atan2(low[0], low[2]) - Math.atan2(lifted[0], lifted[2])) < 1e-9);
  const high = sunDirection(seconds('2025-05-06', '13:00', '-05:00'));
  assert.deepEqual(liftedTo(12, high), high);
});
