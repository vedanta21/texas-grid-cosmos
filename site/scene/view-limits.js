// Where the camera may go. A view is the spot on the land it looks at (x east, z south), which way
// it's turned, how far it's tilted from straight down, and how far away it is.

export const FIELD = 30; // degrees the camera sees from top to bottom

const LIMITS = {
  tilt: [0.05, 1.5], // from nearly straight down to nearly level
  reach: 5.4, // how far from the middle of Texas it can look
  closest: 1.7,
  farthest: 1.35, // times the distance where all of Texas fits
  lowest: 0.62, // above every mountain, so the camera can never be inside the land or under it
};
const LOOK_UP = 0.62; // from close by, the camera looks at the clouds' height and not at the ground
const NEAR = 3.5; // where that begins
const FAR = 13;

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

// How high above the land the spot is that the camera looks at
export function lookHeight(distance) {
  const near = clamp((FAR - distance) / (FAR - NEAR), 0, 1);
  return LOOK_UP * near * near * (3 - 2 * near);
}

// Bring a view back within the limits. fitting is the distance where all of Texas fits.
export function withinLimits(view, fitting) {
  const distance = clamp(view.distance, LIMITS.closest, fitting * LIMITS.farthest);
  const away = Math.hypot(view.x, view.z);
  const back = away > LIMITS.reach ? LIMITS.reach / away : 1;
  // Stay above the lowest height: the closer the camera, the less it may tilt.
  const level = Math.acos(clamp((LIMITS.lowest - lookHeight(distance)) / distance, 0, 1));
  return { x: view.x * back, z: view.z * back, turn: view.turn, tilt: clamp(view.tilt, LIMITS.tilt[0], Math.min(LIMITS.tilt[1], level)), distance };
}

// The camera's own place, and the spot it looks at
export function seat({ x, z, turn, tilt, distance }) {
  const y = lookHeight(distance);
  const flat = Math.sin(tilt) * distance;
  return { at: [x + Math.sin(turn) * flat, y + Math.cos(tilt) * distance, z + Math.cos(turn) * flat], toward: [x, y, z] };
}

// Where a point lands on the screen, from -1 to 1 both ways
export function onScreen([px, py, pz], view, aspect) {
  const { at, toward } = seat(view);
  const [sin, cos] = [Math.sin(view.turn), Math.cos(view.turn)];
  const forward = [toward[0] - at[0], toward[1] - at[1], toward[2] - at[2]].map((part) => part / view.distance);
  const right = [cos, 0, -sin];
  const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
  const way = [px - at[0], py - at[1], pz - at[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const depth = dot(way, forward) * Math.tan((FIELD / 360) * Math.PI);
  return [dot(way, right) / depth / aspect, dot(way, up) / depth];
}

// The view that shows all of Texas, as large as it fits and in the middle of the screen. corners
// are points all around the slab and above it. A tall phone screen looks from higher up, which
// makes Texas fill more of it.
const ROOM = { top: 0.86, bottom: -0.8, side: 0.95 }; // the part of the screen it may fill. Buttons sit along the bottom
export function homeView(corners, aspect) {
  const tall = clamp((1.15 - aspect) / 0.6, 0, 1);
  const view = { x: 0, z: 0, turn: -0.1 * (1 - tall), tilt: 0.86 - 0.3 * tall, distance: 24 };
  for (let i = 0; i < 24; i++) {
    const spots = corners.map((corner) => onScreen(corner, view, aspect));
    const [left, right] = [Math.min(...spots.map(([x]) => x)), Math.max(...spots.map(([x]) => x))];
    const [bottom, top] = [Math.min(...spots.map(([, y]) => y)), Math.max(...spots.map(([, y]) => y))];
    const half = Math.tan((FIELD / 360) * Math.PI) * view.distance;
    const [across, down] = [((left + right) / 2) * half * aspect, ((ROOM.top + ROOM.bottom - top - bottom) / 2) * (half / Math.cos(view.tilt))];
    view.x += across * Math.cos(view.turn) + down * Math.sin(view.turn);
    view.z += -across * Math.sin(view.turn) + down * Math.cos(view.turn);
    view.distance *= Math.max((right - left) / 2 / ROOM.side, (top - bottom) / (ROOM.top - ROOM.bottom));
  }
  return view;
}
