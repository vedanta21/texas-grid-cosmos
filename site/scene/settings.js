// Every setting of the scene's look and cost, in one place. Heights and lengths are in map units:
// one unit is 69 miles. Colors are amounts of red, green and blue light, and can go above 1.

export const LAND = {
  stretch: 20, // the relief is drawn this many times taller than it is
  slopes: 1.9, // and slopes are lit as if they were this much steeper, so hills show even at noon
  thick: 0.62, // the slab, from sea level down to its underside
  east: [0.0072, 0.0148, 0.0122], // forest and farmland
  middle: [0.0118, 0.0192, 0.0192], // the plains
  west: [0.02, 0.0262, 0.0335], // dry slate country
  rock: [0.044, 0.053, 0.063], // steep slopes and high mountains
  side: [0.05, 0.06, 0.074], // the cut sides
  border: [0.75, 0.86, 0.92],
  borderWidth: 1.1, // in CSS pixels
};
const METERS_IN_UNIT = 69 * 1609.344;
export const tall = (meters) => (meters / METERS_IN_UNIT) * LAND.stretch;

// The rectangle that the weather is worked out for: from -x to x and from -z to z
export const REACH = [7, 6.4];

// The three layers of clouds: their underside and how thick they can get. Only the low ones get
// thick, where it rains. fade is where clouds end, in units outside the border.
export const CLOUDS = {
  low: { base: 0.64, thick: 0.52, dense: 21 },
  mid: { base: 1.21, thick: 0.25, dense: 11 },
  high: { base: 1.55, thick: 0.1, dense: 6 },
  bright: 0.29, // how much of the light on a cloud reaches the camera
  tile: 2.3, // the shapes repeat after this far, but the weather under them never does
  fade: [0.02, 0.42],
  shapeHours: 3, // a cloud's shape lasts about this long, and then a new one has grown in its place
};

// Light by the sun's height in degrees: what comes straight from the sun, and what the sky gives
// from everywhere. The colors in between are blended.
export const LIGHT = [
  { up: -18, sun: [0, 0, 0], sky: [0.05, 0.075, 0.14] },
  { up: -8, sun: [0, 0, 0], sky: [0.055, 0.08, 0.165] },
  { up: -6, sun: [0.1, 0.02, 0.03], sky: [0.08, 0.11, 0.225] },
  { up: -3, sun: [0.75, 0.16, 0.1], sky: [0.115, 0.135, 0.27] },
  { up: 0, sun: [2.0, 0.55, 0.2], sky: [0.17, 0.18, 0.33] },
  { up: 4, sun: [2.7, 1.02, 0.4], sky: [0.2, 0.23, 0.39] },
  { up: 10, sun: [3.1, 1.75, 0.88], sky: [0.21, 0.26, 0.41] },
  { up: 22, sun: [3.4, 2.65, 1.85], sky: [0.23, 0.34, 0.56] },
  { up: 45, sun: [3.4, 3.02, 2.45], sky: [0.25, 0.38, 0.64] },
  { up: 90, sun: [3.4, 3.1, 2.65], sky: [0.26, 0.39, 0.66] },
];
// At night one faint, cool light keeps the land readable. It isn't the real moon.
export const NIGHT = { toward: [-0.42, 0.72, 0.55], light: [0.24, 0.34, 0.56], from: -13, full: -19 };

export const LOWEST_SHADOW_SUN = 13; // degrees. Lower than this, shadows would be endless
export const EXPOSURE = 0.92;

// What detail costs. The scene moves between least and most by itself, in steps nobody can see.
export const DETAIL = {
  least: { scale: 0.36, steps: 0.5 },
  most: { scale: 0.8, steps: 1 }, // scale is the clouds' picture against the page, before it's scaled up
  mostPixels: 900000, // of the clouds' picture, so a huge window isn't slower
  // From close by, clouds fill the whole screen and cost the most, but each bump is large. So a
  // smaller picture shows just as much. Between these two distances of the camera it shrinks to that share.
  closeUp: { between: [3.5, 11], share: 0.6 },
};
export const SHADE_SIZE = [512, 468]; // the map of how much cloud there is toward the sun
export const COVER_SIZE = [384, 352]; // the map of the clouds
export const RELIEF_SIZE = [1024, 936]; // slopes and hollows of the land
export const LAND_SHADE_SIZE = [448, 410]; // the shadows that the land throws on itself
export const MOST_PIXEL_RATIO = 3;
