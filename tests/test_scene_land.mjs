// The land has to have the real shape and the real heights.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { heightAt, openHeights, sharpened } from '../site/scene/heights.js';
import { areaOf, cutIntoTriangles, fromBorder, isInside } from '../site/scene/land-shape.js';
import { ShapeUtils, Vector2 } from '../site/vendor/three/three.core.js';

const texas = JSON.parse(readFileSync(new URL('../frozen/site/texas.json', import.meta.url)));
const ring = texas.outline[0];
const triangulate = (shape) => ShapeUtils.triangulateShape(shape.map(([x, y]) => new Vector2(x, y)), []);

test('the triangles cover all of Texas and nothing else', () => {
  const { points, triangles } = cutIntoTriangles(ring, 0.1, triangulate);
  let area = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const corners = triangles.slice(i, i + 3).map((point) => points[point]);
    area += areaOf(corners);
    const middle = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / 3);
    assert.ok(fromBorder(ring, ...middle) < 0.004, `a triangle at ${middle} is outside`);
  }
  assert.ok(Math.abs(area / areaOf(ring) - 1) < 0.002, `${area} against ${areaOf(ring)}`);
  assert.ok(Math.abs((areaOf(ring) * 69 ** 2) / 268600 - 1) < 0.03, 'and that is the size of the real Texas, in square miles');
});

test('cities are inside Texas and their neighbors are not', () => {
  assert.ok(isInside(ring, 2.018, -0.903), 'Austin');
  assert.ok(isInside(ring, -1.695, 0.827), 'Midland');
  assert.ok(!isInside(ring, -3.9, 3.9), 'Santa Fe');
  assert.ok(!isInside(ring, 4, -3.4), 'the Gulf of Mexico');
});

const letters = (heights) => heights.map((height) => (height === null ? '~~' : String.fromCharCode(35 + Math.floor(height / 91), 35 + (height % 91)))).join('');

test('heights come out as they went in, and a blank gets the mean of its neighbors', () => {
  const file = { x0: 0, y0: 0, step: 1, columns: 3, rows: 3, heights: letters([0, 90, 91, 300, null, 500, 2600, 1200, 8280]) };
  assert.deepEqual([...openHeights(file)], [0, 90, 91, 300, (90 + 300 + 500 + 1200) / 4, 500, 2600, 1200, 8280]);
});

test('the surface stays close to the real heights and keeps the peaks', () => {
  const file = JSON.parse(readFileSync(new URL('../frozen/site/land.json', import.meta.url)));
  const heights = openHeights(file);
  const sharp = sharpened(file, heights);
  let [far, count, highest, real] = [0, 0, 0, 0];
  heights.forEach((height, i) => {
    const [x, y] = [file.x0 + (i % file.columns) * file.step, file.y0 + Math.floor(i / file.columns) * file.step];
    if (!isInside(ring, x, y)) return;
    const drawn = heightAt(file, sharp, x, y);
    [far, count] = [far + Math.abs(drawn - height), count + 1];
    [highest, real] = [Math.max(highest, drawn), Math.max(real, height)];
  });
  assert.ok(count > 6000);
  assert.ok(far / count < 12, `${far / count} meters off on average`);
  assert.ok(real > 2000 && Math.abs(highest / real - 1) < 0.12, `the highest is ${highest}, not ${real}`);
});

test('flat land stays flat', () => {
  const file = { x0: -1, y0: 2, step: 0.5, columns: 5, rows: 5 };
  const heights = sharpened(file, new Float32Array(25).fill(700));
  for (let x = -1; x <= 1; x += 0.07) assert.ok(Math.abs(heightAt(file, heights, x, 2.9) - 700) < 0.01);
});
