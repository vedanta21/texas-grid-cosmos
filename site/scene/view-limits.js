// Where the camera may go. A view is the spot on the land it looks at (x east, z south), which way
// it's turned, how far it's tilted from straight down, and how far away it is.
//
// Every limit is soft: pushed past it, the view gives way a little, less and less, and slides back
// when the hand lets go (camera-motion.js). Only the height above the mountains is a hard floor.

export const FIELD = 30; // degrees the camera sees from top to bottom

const LIMITS = {
  tilt: [0.05, 1.5], // from nearly straight down to nearly level
  closest: 1.5,
  farthest: 1.35, // times the distance where all of Texas fits
  outside: [0.1, 0.07], // how far outside the border it may look: this much, and more from farther away
  lowest: 0.68, // the height above every mountain where the camera should stay
  floor: 0.6, // and where it always does
};
const GIVE = { tilt: 0.09, closest: 0.18, farthest: 0.1, outside: 0.03 }; // how far each one gives way at most. The last two grow with the distance
const LOOK_UP = 0.45; // from close by, the camera looks at the air under the clouds and not at the ground
const NEAR = 3.5; // where that begins
const FAR = 13;

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

// Keep a value in a range. With some give it may go past the end, but never farther than the give.
function softly(value, least, most, below, above = below) {
  const past = (over, give) => (give > 0 ? give * (1 - Math.exp(-over / give)) : 0);
  if (value > most) return most + past(value - most, above);
  if (value < least) return least - past(least - value, below);
  return value;
}

// How high above the land the spot is that the camera looks at
export function lookHeight(distance) {
  const near = clamp((FAR - distance) / (FAR - NEAR), 0, 1);
  return LOOK_UP * near * near * (3 - 2 * near);
}

// How far the camera can tilt before it gets lower than a height. The closer it is, the farther.
const levelAt = (height, distance) => Math.acos(clamp((height - lookHeight(distance)) / distance, 0.004, 1));

// The spot of a closed ring of points that's closest to x, y, and how far away it is. Inside, that's below 0.
function borderNear(ring, x, y) {
  let best = { far: Infinity };
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[ax, ay], [bx, by]] = [ring[j], ring[i]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const [dx, dy] = [bx - ax, by - ay];
    const share = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const spot = [ax + dx * share, ay + dy * share];
    const far = Math.hypot(spot[0] - x, spot[1] - y);
    if (far < best.far) best = { far, spot };
  }
  return { ...best, far: inside ? -best.far : best.far };
}

// Bring a view back within the limits. fitting is the distance where all of Texas fits, and ring its
// border. give is 0 for exactly within, and 1 to let the limits give way.
export function withinLimits(view, { fitting, ring }, give = 0) {
  const most = fitting * LIMITS.farthest;
  const distance = softly(view.distance, LIMITS.closest, most, GIVE.closest * give, GIVE.farthest * fitting * give);

  const level = Math.min(LIMITS.tilt[1], levelAt(LIMITS.lowest, distance));
  const above = Math.min(GIVE.tilt, levelAt(LIMITS.floor, distance) - level) * give;
  const tilt = softly(view.tilt, LIMITS.tilt[0], level, 0, above);

  // From close by, the look goes on past its aim before it meets the ground. That's the spot that counts.
  const past = lookHeight(distance) * Math.min(1, Math.tan(tilt));
  const ahead = [-Math.sin(view.turn) * past, -Math.cos(view.turn) * past];
  let { x, z } = view;
  const [east, north] = [x + ahead[0], -(z + ahead[1])];
  const { far, spot } = borderNear(ring, east, north);
  const allowed = LIMITS.outside[0] + LIMITS.outside[1] * distance;
  if (far > allowed) {
    const share = softly(far, 0, allowed, 0, GIVE.outside * distance * give) / far;
    x = spot[0] + (east - spot[0]) * share - ahead[0];
    z = -(spot[1] + (north - spot[1]) * share) - ahead[1];
  }
  return { x, z, turn: view.turn, tilt, distance };
}

// The last word, for a view halfway between two others: never lower than the floor
export const aboveLand = (view) => ({ ...view, tilt: Math.min(view.tilt, levelAt(LIMITS.floor, view.distance)) });

// The camera's own place, and the spot it looks at
export function seat({ x, z, turn, tilt, distance }) {
  const y = lookHeight(distance);
  const flat = Math.sin(tilt) * distance;
  return { at: [x + Math.sin(turn) * flat, y + Math.cos(tilt) * distance, z + Math.cos(turn) * flat], toward: [x, y, z] };
}

// Which way the camera looks, and where the right and the top of the screen are
function sides(view) {
  const { at, toward } = seat(view);
  const forward = [toward[0] - at[0], toward[1] - at[1], toward[2] - at[2]].map((part) => part / view.distance);
  const right = [Math.cos(view.turn), 0, -Math.sin(view.turn)];
  const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
  return { at, forward, right, up };
}
const HALF = Math.tan((FIELD / 360) * Math.PI);

// Where a point lands on the screen, from -1 to 1 both ways
export function onScreen([px, py, pz], view, aspect) {
  const { at, forward, right, up } = sides(view);
  const way = [px - at[0], py - at[1], pz - at[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const depth = dot(way, forward) * HALF;
  return [dot(way, right) / depth / aspect, dot(way, up) / depth];
}

// The other way around: the spot on the ground under a point of the screen. Near the horizon a pixel
// covers miles, so there it counts as a little lower, or a small drag would fling the land away.
const GROUND = 0.08;
export function spotUnder([across, high], view, aspect) {
  const { at, forward, right, up } = sides(view);
  const way = forward.map((part, i) => part + right[i] * across * HALF * aspect + up[i] * high * HALF);
  const down = Math.max(-way[1], 0.12 * Math.hypot(...way));
  const far = Math.min((at[1] - GROUND) / down, view.distance * 1.7 + 1.5);
  return { x: at[0] + way[0] * far, z: at[2] + way[2] * far };
}

// The view after a slide that brings whatever is under one point of the screen under another
export function slidTo(view, from, to, aspect) {
  const [a, b] = [spotUnder(from, view, aspect), spotUnder(to, view, aspect)];
  return { ...view, x: view.x + a.x - b.x, z: view.z + a.z - b.z };
}

// The view from another distance, with the same spot of the ground under this point of the screen
export function zoomedTo(view, distance, point, aspect) {
  const next = { ...view, distance, tilt: Math.min(view.tilt, levelAt(LIMITS.floor, distance)) };
  const [a, b] = [spotUnder(point, view, aspect), spotUnder(point, next, aspect)];
  return { ...view, distance, x: view.x + a.x - b.x, z: view.z + a.z - b.z };
}

// The view that has a spot of the ground in the middle of the screen
export function centeredOn({ x, z }, view, distance) {
  const tilt = Math.min(view.tilt, 1.2);
  const short = (lookHeight(distance) - GROUND) * Math.tan(tilt); // the look goes on for this far behind its aim
  return { ...view, tilt, distance, x: x + Math.sin(view.turn) * short, z: z + Math.cos(view.turn) * short };
}

// The starting view: all of Texas and the clouds above it, as large as they fit. It looks from low
// enough to see how high the hills and clouds are, with a strip of sky behind them. corners are points
// all around the slab and as high as clouds get. A tall phone screen looks from higher up, which makes
// Texas fill more of it.
const ROOM = { top: 0.93, bottom: -0.8, side: 0.95 }; // the part of the screen it may fill. Buttons sit along the bottom
const HERO = { turn: -0.2, tilt: 1.03, tallTurn: -0.12, tallTilt: 0.8 };
export function homeView(corners, aspect) {
  const tall = clamp((1.15 - aspect) / 0.6, 0, 1);
  const mix = (a, b) => a + (b - a) * tall;
  const view = { x: 0, z: 0, turn: mix(HERO.turn, HERO.tallTurn), tilt: mix(HERO.tilt, HERO.tallTilt), distance: 24 };
  for (let i = 0; i < 40; i++) {
    const spots = corners.map((corner) => onScreen(corner, view, aspect));
    const [left, right] = [Math.min(...spots.map(([x]) => x)), Math.max(...spots.map(([x]) => x))];
    const [bottom, top] = [Math.min(...spots.map(([, y]) => y)), Math.max(...spots.map(([, y]) => y))];
    const half = HALF * view.distance;
    const [across, down] = [((left + right) / 2) * half * aspect, ((ROOM.top + ROOM.bottom - top - bottom) / 2) * (half / Math.cos(view.tilt))];
    view.x += across * Math.cos(view.turn) + down * Math.sin(view.turn);
    view.z += -across * Math.sin(view.turn) + down * Math.cos(view.turn);
    view.distance *= Math.max((right - left) / 2 / ROOM.side, (top - bottom) / (ROOM.top - ROOM.bottom));
  }
  return view;
}
