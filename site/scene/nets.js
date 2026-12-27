// Turns readings on a net of places into full grids, which the graphics chip can blend between.

const MILES_IN_UNIT = 69;

// The net has places only in and near Texas, but a blend needs a value in every corner of the grid.
// So each empty corner borrows from the few places closest to it. Nothing is ever drawn that far
// out. It only keeps the clouds along the border from being pulled toward zero.
export function fillOrder({ columns, rows, cells }) {
  const known = new Map(cells.map((cell, i) => [cell, i]));
  return Array.from({ length: columns * rows }, (_, cell) => {
    if (known.has(cell)) return [[known.get(cell), 1]];
    const [row, column] = [Math.floor(cell / columns), cell % columns];
    const near = cells
      .map((other, i) => [i, (Math.floor(other / columns) - row) ** 2 + ((other % columns) - column) ** 2])
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .map(([i, away]) => [i, 1 / away]);
    const total = near.reduce((sum, [, weight]) => sum + weight, 0);
    return near.map(([i, weight]) => [i, weight / total]);
  });
}

// Write one part of a reading into every so many numbers of a grid.
export function fillGrid(order, values, grid, offset, every, scale = (value) => value) {
  for (let cell = 0; cell < order.length; cell++) {
    let sum = 0;
    for (const [i, weight] of order[cell]) sum += scale(values[i]) * weight;
    grid[cell * every + offset] = sum;
  }
}

// The wind as the way it blows, in map units a minute: [east, south]. from is where it comes from.
export function windWay(mph, from) {
  const speed = mph / 60 / MILES_IN_UNIT;
  const angle = (from * Math.PI) / 180;
  return [-speed * Math.sin(angle), speed * Math.cos(angle)];
}

// The place of a net that's nearest to a spot, as its number in the net's list
export function nearestPlace({ x0, y0, step, columns, cells }, x, y) {
  let best = 0;
  let least = Infinity;
  cells.forEach((cell, i) => {
    const away = (x0 + (cell % columns) * step - x) ** 2 + (y0 + Math.floor(cell / columns) * step - y) ** 2;
    if (away < least) [best, least] = [i, away];
  });
  return best;
}
