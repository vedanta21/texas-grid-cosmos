// The weather on the map has to be the recorded weather.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fillGrid, fillOrder, nearestPlace, windWay } from '../site/scene/nets.js';

const net = { x0: -1, y0: -2, step: 0.5, columns: 4, rows: 3, cells: [1, 2, 5, 6, 9] };

test('every place keeps its own reading, and empty corners stay in between', () => {
  const values = [10, 20, 30, 40, 50];
  const grid = new Float32Array(24).fill(-1);
  fillGrid(fillOrder(net), values, grid, 1, 2);
  net.cells.forEach((cell, i) => assert.equal(grid[cell * 2 + 1], values[i]));
  for (let cell = 0; cell < 12; cell++) assert.ok(grid[cell * 2 + 1] >= 10 && grid[cell * 2 + 1] <= 50);
  assert.equal(grid[0], -1, 'the other parts are left alone');
});

test('wind from the west blows east, and wind from the north blows south', () => {
  const close = (a, b) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 1e-12));
  close(windWay(69, 270), [1 / 60, 0]);
  close(windWay(69, 0), [0, 1 / 60]);
  close(windWay(69, 180), [0, -1 / 60]);
});

test('the nearest place is found', () => {
  assert.equal(nearestPlace(net, -0.4, -1.9), 0);
  assert.equal(nearestPlace(net, 0.1, -1.55), 3);
  assert.equal(nearestPlace(net, 9, -1.4), 3);
});
