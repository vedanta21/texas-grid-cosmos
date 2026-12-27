// The camera must never get under the land or lose sight of it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { homeView, onScreen, seat, withinLimits } from '../site/scene/view-limits.js';

const corners = [];
for (const x of [-5.6, 0, 5.6]) for (const z of [-5.3, 0, 5.3]) for (const y of [-0.5, 1]) corners.push([x, y, z]);
const HIGHEST_PEAK = 0.49; // Guadalupe Peak, stretched

test('the camera stays above every mountain, wherever it is pushed', () => {
  for (const tilt of [-3, 0, 0.5, 1.2, 1.5, 1.6, 3]) {
    for (const distance of [0, 0.5, 2, 3, 5, 8, 14, 25, 1000]) {
      const view = withinLimits({ x: 50, z: -80, turn: 9, tilt, distance }, 24);
      const { at, toward } = seat(view);
      assert.ok(at[1] > HIGHEST_PEAK + 0.1, `tilt ${tilt}, distance ${distance}: ${at[1]}`);
      assert.ok(at[1] > toward[1], 'it looks down, or straight ahead');
      assert.ok(Math.hypot(view.x, view.z) < 6 && view.distance > 1 && view.distance < 40);
    }
  }
});

test('a view within the limits is left alone', () => {
  const view = { x: 1, z: 2, turn: 3, tilt: 1, distance: 10 };
  assert.deepEqual(withinLimits(view, 24), view);
});

test('close by, the camera can see clouds from the side', () => {
  const { tilt } = withinLimits({ x: 0, z: 0, turn: 0, tilt: 9, distance: 3 }, 24);
  assert.ok(tilt > 1.4, `${tilt}`);
});

test('all of Texas fits on a laptop, a phone and a phone on its side', () => {
  for (const aspect of [1512 / 900, 390 / 844, 844 / 390, 1]) {
    const view = homeView(corners, aspect);
    const spots = corners.map((corner) => onScreen(corner, view, aspect));
    for (const [x, y] of spots) assert.ok(Math.abs(x) <= 0.97 && Math.abs(y) <= 0.97, `${aspect}: ${x}, ${y}`);
    const wide = Math.max(...spots.map(([x]) => x)) - Math.min(...spots.map(([x]) => x));
    const high = Math.max(...spots.map(([, y]) => y)) - Math.min(...spots.map(([, y]) => y));
    assert.ok(wide > 1.8 || high > 1.6, `${aspect}: it should fill the screen, not ${wide} by ${high}`);
    assert.deepEqual(withinLimits(view, view.distance), view, 'and the limits allow it');
  }
});
