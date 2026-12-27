// The camera must never get into the land or lose sight of Texas, and the starting view shows all of it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isInside, thinned } from '../site/scene/land-shape.js';
import { aboveLand, centeredOn, homeView, onScreen, seat, slidTo, spotUnder, withinLimits, zoomedTo } from '../site/scene/view-limits.js';

const ring = thinned(JSON.parse(readFileSync(new URL('../frozen/site/miniature.json', import.meta.url))).outline, 0.06);
const limits = { fitting: 18, ring };
const corners = thinned(ring, 0.5).flatMap(([x, y]) => [[x, -0.6, -y], [x, 1.75, -y]]);
const HIGHEST_PEAK = 0.49; // Guadalupe Peak, stretched
const SCREENS = { laptop: 1512 / 900, wide: 2560 / 1080, phone: 390 / 844, 'phone on its side': 844 / 390, square: 1 };
const PLACES = [];
for (let x = -5.6; x < 5.7; x += 0.2) for (let y = -5.4; y < 5.5; y += 0.2) if (isInside(ring, x, y)) PLACES.push([x, 0.1, -y]);

const everywhere = function* () {
  for (const x of [-50, -3.6, 0, 3, 50]) for (const z of [-50, -3, 0, 3.8, 50]) for (const turn of [0, 1.6, 3.1, 4.7]) for (const tilt of [-3, 0.6, 1.2, 1.5, 3]) for (const distance of [0.1, 2, 4, 9, 1000]) yield { x, z, turn, tilt, distance };
};

test('the camera stays above every mountain and sees Texas, however hard it is pushed', () => {
  for (const pushed of everywhere()) {
    for (const give of [0, 1]) {
      const view = aboveLand(withinLimits(pushed, limits, give));
      const { at, toward } = seat(view);
      const name = JSON.stringify({ pushed, give });
      assert.ok(at[1] > HIGHEST_PEAK + 0.1, `${name}: ${at[1]}`);
      assert.ok(at[1] > toward[1], `${name}: it looks down`);
      const seen = PLACES.some((place) => {
        const ahead = (place[0] - at[0]) * (toward[0] - at[0]) + (place[1] - at[1]) * (toward[1] - at[1]) + (place[2] - at[2]) * (toward[2] - at[2]) > 0;
        const [across, up] = onScreen(place, view, SCREENS.laptop);
        return ahead && Math.abs(across) < 1 && Math.abs(up) < 1;
      });
      assert.ok(seen, `${name}: Texas is out of sight`);
    }
  }
});

test('a view within the limits is left alone', () => {
  const view = { x: 1, z: 2, turn: 3, tilt: 1, distance: 10 };
  assert.deepEqual(withinLimits(view, limits), view);
});

test('a limit gives way, but less and less, and never by more than a little', () => {
  const at = (tilt) => withinLimits({ x: 0, z: 0, turn: 0, tilt, distance: 9 }, limits, 1).tilt;
  const end = withinLimits({ x: 0, z: 0, turn: 0, tilt: 9, distance: 9 }, limits).tilt;
  const [a, b, c] = [0.02, 0.04, 0.06].map((over) => at(end + over) - at(end + over - 0.02));
  assert.ok(a > b && b > c && c > 0, `${a} ${b} ${c}`);
  assert.ok(at(50) - end < 0.1);
});

test('close by, the camera can see clouds from the side', () => {
  const { tilt } = withinLimits({ x: 0, z: 0, turn: 0, tilt: 9, distance: 3 }, limits);
  assert.ok(tilt > 1.4, `${tilt}`);
});

test('the starting view fits Texas and its clouds on every screen, and the limits allow it', () => {
  for (const [name, aspect] of Object.entries(SCREENS)) {
    const view = homeView(corners, aspect);
    const spots = corners.map((corner) => onScreen(corner, view, aspect));
    for (const [x, y] of spots) assert.ok(Math.abs(x) <= 0.97 && Math.abs(y) <= 0.97, `${name}: ${x}, ${y}`);
    const wide = Math.max(...spots.map(([x]) => x)) - Math.min(...spots.map(([x]) => x));
    const high = Math.max(...spots.map(([, y]) => y)) - Math.min(...spots.map(([, y]) => y));
    assert.ok(wide > 1.8 || high > 1.6, `${name}: it should fill the screen, not ${wide} by ${high}`);
    assert.deepEqual(withinLimits(view, { fitting: view.distance, ring }), view, name);
  }
});

test('the spot under a point of the screen is really there', () => {
  const view = { x: 0.4, z: -0.7, turn: 0.6, tilt: 0.9, distance: 8 };
  for (const point of [[0, 0], [-0.6, 0.4], [0.8, -0.9]]) {
    const { x, z } = spotUnder(point, view, 1.7);
    onScreen([x, 0.08, z], view, 1.7).forEach((part, i) => assert.ok(Math.abs(part - point[i]) < 1e-9));
  }
});

const near = (a, b) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-9, `${JSON.stringify(a)} and ${JSON.stringify(b)}`);

test('zooming keeps the ground under the pointer, from any distance', () => {
  for (const distance of [16, 9, 4, 2]) {
    const view = { x: 0.4, z: -0.7, turn: 0.6, tilt: 0.9, distance };
    near(spotUnder([0.5, -0.3], view, 1.7), spotUnder([0.5, -0.3], zoomedTo(view, distance * 0.6, [0.5, -0.3], 1.7), 1.7));
  }
});

test('sliding brings the ground along with the hand', () => {
  const view = { x: 0.4, z: -0.7, turn: 0.6, tilt: 0.9, distance: 9 };
  near(spotUnder([-0.4, 0.2], view, 1.7), spotUnder([0.3, -0.1], slidTo(view, [-0.4, 0.2], [0.3, -0.1], 1.7), 1.7));
});

test('a double tap ends with that place in the middle', () => {
  const spot = { x: 2.018, z: 0.903 };
  near(spotUnder([0, 0], centeredOn(spot, { x: 0, z: 0, turn: 0.6, tilt: 0.9, distance: 9 }, 4), 1.7), spot);
});
