// The land of the miniature, and the paper that one of its styles is cut from.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { registerHooks } from 'node:module';

// The pages find three.js through an import map, which Node doesn't have
registerHooks({ resolve: (name, context, next) => next(name === 'three' ? new URL('../site/vendor/three/three.module.js', import.meta.url).href : name, context) });
const { cutUp, openMiniature, regionAt, sidesOf, stretched, surfaceHeight, WATER } = await import('../site/scene/miniature.js');
const { cutSheets, rimOf } = await import('../site/scene/paper/sheets.js');
const { balls, outside, sculpt } = await import('../site/scene/storybook/sculpt.js');
const { areaOf, isInside } = await import('../site/scene/land-shape.js');

const read = (name) => JSON.parse(readFileSync(new URL(`../frozen/site/${name}`, import.meta.url)));
const land = openMiniature(read('miniature.json'));
const ring = land.outline;
const heightOn = surfaceHeight(land, stretched(land, { wide: 11, hills: 34, over: 0.32 }));

test('the regions are where they are in Texas', () => {
  const at = { 'El Paso': [-5.42, 0.51, 1], Lubbock: [-1.57, 2.33, 2], Austin: [2.02, -0.98, 8], Lufkin: [4.49, 0.09, 11] };
  for (const [place, [x, y, region]] of Object.entries(at)) assert.equal(regionAt(land, x, y), region, place);
  assert.equal(regionAt(land, 99, 0), 255, 'nothing out there');
  assert.ok(land.kinds.includes(WATER), 'and the bays are water');
});

test('the mountains in the west are the highest, and the coast is flat', () => {
  let top = [0, 0, 0];
  for (let x = -5.6; x < 5.6; x += 0.01) for (let y = -5.3; y < 5.3; y += 0.01) if (heightOn(x, y) > top[0]) top = [heightOn(x, y), x, y];
  assert.ok(Math.hypot(top[1] + 4.059, top[2] - 0.721) < 0.05, `the highest spot is Guadalupe Peak, not ${top}`);
  assert.ok(top[0] > 0.35 && top[0] < 0.49, `${top[0]}, and the camera stays above 0.59`);
  assert.ok(heightOn(4.1, -1.35) < 0.02, 'near Houston');
});

test('the cut sides close the slab all the way around', () => {
  const sides = sidesOf(ring, heightOn, 0.6).attributes;
  const [spots, outward] = [sides.position.array, sides.outward.array];
  assert.ok(spots.every(Number.isFinite) && outward.every(Number.isFinite));
  let inside = 0;
  for (let i = 0; i < sides.position.count; i += 60) if (isInside(ring, spots[i * 3] + outward[i * 2] * 0.02, -(spots[i * 3 + 2] + outward[i * 2 + 1] * 0.02))) inside++;
  assert.ok(inside < (sides.position.count / 60) * 0.02, `${inside} of them look inward`);
});

test('cut sheets cover exactly the land they are cut from, each at its own height', () => {
  const { points, triangles } = cutUp(ring, 0.2);
  const values = points.map(([x, y]) => 3 + Math.sin(x) + Math.cos(y * 1.3));
  const levels = [0, 2, 2.5, 3, 3.5, 4, 4.5];
  const rim = rimOf(points, triangles).map(([a, b]) => [a, b, [1, 0]]);
  const { position, way, sheet } = cutSheets({ points, triangles, values, levels, topOf: (i) => i * 0.1, rim, floor: -1 }).attributes;
  let area = 0;
  for (let i = 0; i < position.count; i += 3) {
    if (way.getX(i) || way.getY(i)) continue;
    area += Math.abs(areaOf([0, 1, 2].map((j) => [position.getX(i + j), position.getZ(i + j)])));
    for (let j = 0; j < 3; j++) assert.ok(Math.abs(position.getY(i + j) - sheet.getX(i) * 0.1) < 1e-6);
  }
  assert.ok(Math.abs(area / Math.abs(areaOf(ring)) - 1) < 0.002, `${area}`);
  const around = rim.reduce((sum, [a, b]) => sum + Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]), 0);
  const real = ring.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - ring[i][0], y - ring[i][1]), 0);
  assert.ok(Math.abs(around / real - 1) < 0.002, `the rim is ${around} long, and the border ${real}`);
});

test('a sculpted cloud is closed, flat below, and looks outward', () => {
  const step = 0.05;
  const { positions, normals, open, index } = sculpt(1836, step);
  const sides = new Map();
  for (let i = 0; i < index.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const [a, b] = [index[i + j], index[i + ((j + 1) % 3)]];
      sides.set(`${a} ${b}`, (sides.get(`${a} ${b}`) ?? 0) + 1);
    }
  }
  for (const [side, times] of sides) assert.equal(times, sides.get(side.split(' ').reverse().join(' ')), 'every edge has a triangle on both sides');
  const list = balls(1836);
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3);
    assert.ok(Math.abs(outside(list, x, y, z)) < step && y > -step);
    assert.ok(outside(list, x + normals[i] * 0.03, y + normals[i + 1] * 0.03, z + normals[i + 2] * 0.03) > outside(list, x, y, z));
  }
  assert.ok(open.every((share) => share >= 0 && share <= 1));
});
