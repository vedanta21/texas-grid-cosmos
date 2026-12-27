// Decides where there's a cloud, how big it is and how much rain it carries. How a cloud looks is up
// to the art direction. The weather decides everything here:
//
// - Every cloud has a place on a loose net and a number of its own. It's there while the recorded
//   cover at its spot is above that number, and grows with it. So more cover means more clouds and larger ones.
// - All of them drift with the recorded wind, averaged over Texas. So they keep their distance, and
//   never pile up. What drifts out on one side comes back in on the other, where nobody sees it.
// - Even a fully covered sky leaves gaps, so Texas stays in view. The land gets darker instead.

import { seededRandom } from '../js/random.js';
import { blendAt, driftSince, heldAt } from './blend.js';
import { fromBorder, thinned } from './land-shape.js';
import { fillGrid, fillOrder, windWay } from './nets.js';
import { REACH } from './settings.js';

export const MOST_RAIN = 25; // millimeters an hour that count as the heaviest

// For each kind of cloud: how far apart they stay and how high they float, in map units, and the
// width of the largest ones.
export const KINDS = {
  low: { apart: 1.12, height: 0.74, wide: [1.0, 1.6], seed: 41 },
  mid: { apart: 1.8, height: 1.24, wide: [1.0, 1.5], seed: 57 },
  high: { apart: 2.0, height: 1.72, wide: [1.7, 2.6], seed: 73 },
};
const FADE = [0.1, 0.6]; // clouds shrink away this far outside the border
const VARIANTS = 8; // different shapes

const clamp = (value) => Math.min(1, Math.max(0, value));
const smooth = (from, to, value) => {
  const share = clamp((value - from) / (to - from));
  return share * share * (3 - 2 * share);
};
const wrapped = (value, reach) => value - 2 * reach * Math.floor((value + reach) / (2 * reach));

// Spots at random, but never closer than apart. The rectangle repeats, so the sides match too.
export function scatter(apart, seed, [reachX, reachZ] = REACH) {
  const random = seededRandom(seed);
  const spots = [];
  for (let tries = 0; tries < 2500; tries++) {
    const [x, z] = [(random() * 2 - 1) * reachX, (random() * 2 - 1) * reachZ];
    if (spots.every((other) => Math.hypot(wrapped(other.x - x, reachX), wrapped(other.z - z, reachZ)) >= apart)) spots.push({ x, z });
  }
  // Numbers spread evenly from 0 to 1 and then shuffled, so a half covered sky really is about half full
  const ranks = spots.map((_, i) => (i + 0.5) / spots.length);
  for (let i = ranks.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
  }
  return spots.map((spot, i) => ({ ...spot, rank: ranks[i], own: random(), turn: random(), variant: i % VARIANTS }));
}

export function createCloudField(outline) {
  const clouds = Object.entries(KINDS).flatMap(([kind, { apart, seed }]) => scatter(apart, seed).map((spot) => ({ ...spot, kind, home: spot, y: 0, size: 0, wet: 0, cover: 0 })));
  const border = borderGrid(outline);

  let nets = null;
  let orders;
  let readings = [];
  let wind = { east: [], south: [] };
  let now = null; // the blended reading: low, middle, high clouds and rain for every place of the grid

  function reading(sky, hour) {
    if (!readings[hour]) {
      const { cloudLow, cloudMid, cloudHigh, rain } = sky.reading(hour);
      const values = new Float32Array(nets.fine.columns * nets.fine.rows * 4);
      [cloudLow, cloudMid, cloudHigh].forEach((part, i) => fillGrid(orders, part, values, i, 4, (percent) => Math.min(1, percent / 100)));
      fillGrid(orders, rain, values, 3, 4, (mm) => Math.min(1, Math.sqrt(mm / MOST_RAIN)));
      readings[hour] = values;
    }
    return readings[hour];
  }

  function windUpTo(sky) {
    for (let hour = wind.east.length; hour < sky.hours; hour++) {
      const { wind: mph, windFrom } = sky.reading(hour);
      const ways = Array.from(mph, (speed, i) => windWay(speed, windFrom[i]));
      [wind.east[hour], wind.south[hour]] = [0, 1].map((part) => ways.reduce((sum, way) => sum + way[part], 0) / ways.length);
    }
  }

  // The blended value at a spot, between the four closest places
  function at(x, z, part) {
    const { x0, y0, step, columns, rows } = nets.fine;
    const [across, up] = [Math.min(columns - 1.001, Math.max(0, (x - x0) / step)), Math.min(rows - 1.001, Math.max(0, (-z - y0) / step))];
    const [column, row] = [Math.floor(across), Math.floor(up)];
    const [right, above] = [across - column, up - row];
    const value = (i, j) => now[((row + j) * columns + column + i) * 4 + part];
    return (value(0, 0) * (1 - right) + value(1, 0) * right) * (1 - above) + (value(0, 1) * (1 - right) + value(1, 1) * right) * above;
  }

  let from = null; // the day the kept readings belong to
  return {
    clouds,
    at: (x, z, part) => (now ? at(x, z, part) : 0),
    get grid() { return now && { ...nets.fine, values: now }; },
    // Work out the clouds for a minute. clearance says how much of a cloud may stay at a spot, from
    // 0 to 1. The scene uses it to part the clouds around the player's city.
    set(minute, sky, held, clearance = () => 1) {
      if (sky.nets !== nets) {
        nets = sky.nets;
        orders = fillOrder(nets.fine);
      }
      if (from !== sky.reading(0)) { // another day
        from = sky.reading(0);
        readings = [];
        wind = { east: [], south: [] };
      }
      const blend = (held ? heldAt : blendAt)(minute, sky.hours);
      const [older, newer] = [reading(sky, blend.from), reading(sky, blend.to)];
      now ??= new Float32Array(newer.length);
      for (let i = 0; i < newer.length; i++) now[i] = older[i] + (newer[i] - older[i]) * blend.share;
      windUpTo(sky);
      const drifted = Math.min(minute, sky.hours * 60);
      const [east, south] = [driftSince(drifted, wind.east), driftSince(drifted, wind.south)];

      for (const cloud of clouds) {
        const kind = KINDS[cloud.kind];
        cloud.x = wrapped(cloud.home.x + east, REACH[0]);
        cloud.z = wrapped(cloud.home.z + south, REACH[1]);
        cloud.y = kind.height + (cloud.own - 0.5) * 0.12;
        cloud.size = cloud.cover = cloud.wet = 0;
        const inside = 1 - smooth(...FADE, border(cloud.x, cloud.z));
        if (!inside) continue;
        cloud.cover = at(cloud.x, cloud.z, ['low', 'mid', 'high'].indexOf(cloud.kind));
        cloud.wet = at(cloud.x, cloud.z, 3);
        const least = 0.08 + cloud.rank * 0.62;
        const above = clamp((cloud.cover - least) / 0.3) * inside;
        if (!above) continue;
        // It comes in quickly up to two thirds of its size and then grows slowly, and it leaves the same
        // way. So there are hardly ever crumbs.
        const [small, large] = kind.wide;
        const share = (0.68 * smooth(0, 0.03, above) + 0.32 * smooth(0, 1, above)) * clearance(cloud.x, cloud.y, cloud.z);
        cloud.size = (small + (large - small) * cloud.own) * share * smooth(0.3, 0.42, share);
      }
    },
  };
}

// How far a spot is from the border, from a table made once. Below zero is inside.
function borderGrid(outline) {
  const STEP = 0.2;
  const ring = thinned(outline, 0.08);
  const [columns, rows] = REACH.map((reach) => Math.round((2 * reach) / STEP) + 1);
  const far = Float32Array.from({ length: columns * rows }, (_, i) => fromBorder(ring, (i % columns) * STEP - REACH[0], REACH[1] - Math.floor(i / columns) * STEP));
  return (x, z) => {
    const [across, down] = [Math.min(columns - 1.001, Math.max(0, (x + REACH[0]) / STEP)), Math.min(rows - 1.001, Math.max(0, (z + REACH[1]) / STEP))];
    const [column, row] = [Math.floor(across), Math.floor(down)];
    const [right, below] = [across - column, down - row];
    const value = (i, j) => far[(row + j) * columns + column + i];
    return (value(0, 0) * (1 - right) + value(1, 0) * right) * (1 - below) + (value(0, 1) * (1 - right) + value(1, 1) * right) * below;
  };
}
