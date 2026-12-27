// Unpacks the real heights of the land. GAME.md describes the file, and download_land.py writes it.

const FIRST = 35;
const LEVELS = 91;
const BLANK = '~'; // a place outside Texas that has no height

// Heights in meters, row by row from the south. A blank gets the mean of the neighbors that have
// one, ring after ring, so the land is smooth right up to the border. Nobody sees any farther.
export function openHeights({ columns, rows, heights: letters }) {
  const heights = new Float32Array(columns * rows);
  let blanks = [];
  for (let i = 0; i < heights.length; i++) {
    if (letters[i * 2] === BLANK) blanks.push(i);
    else heights[i] = (letters.charCodeAt(i * 2) - FIRST) * LEVELS + letters.charCodeAt(i * 2 + 1) - FIRST;
  }
  const blank = new Set(blanks);
  for (let round = 0; round < 4 && blanks.length; round++) {
    const found = [];
    for (const i of blanks) {
      let [sum, count] = [0, 0];
      for (const [across, up] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [column, row] = [(i % columns) + across, Math.floor(i / columns) + up];
        const other = row * columns + column;
        if (column >= 0 && column < columns && row >= 0 && row < rows && !blank.has(other)) [sum, count] = [sum + heights[other], count + 1];
      }
      if (count) found.push([i, sum / count]);
    }
    for (const [i, height] of found) {
      heights[i] = height;
      blank.delete(i);
    }
    blanks = blanks.filter((i) => blank.has(i));
  }
  return heights;
}

// The surface bends smoothly over the places, with no kinks to catch the light. That alone would
// flatten the peaks, so first make each height stand out from its neighbors a little more.
export function sharpened({ columns, rows }, heights) {
  const inside = (value, count) => Math.min(count - 1, Math.max(0, value));
  return heights.map((height, i) => {
    const [column, row] = [i % columns, Math.floor(i / columns)];
    let around = 0;
    for (let up = -1; up <= 1; up++) {
      for (let across = -1; across <= 1; across++) {
        const weight = (up ? 1 : 4) * (across ? 1 : 4);
        around += (weight / 36) * heights[inside(row + up, rows) * columns + inside(column + across, columns)];
      }
    }
    return Math.max(0, height + 1.2 * (height - around));
  });
}

// The weights of four numbers in a row for a smooth curve near them, t of the way from the second
// to the third. The shader in land.js does the same sum.
const curve = (t) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];

// The height at any spot, in the file's units: x goes east and y north. heights are sharpened.
export function heightAt({ x0, y0, step, columns, rows }, heights, x, y) {
  const [across, up] = [(x - x0) / step, (y - y0) / step];
  const [column, row] = [Math.floor(across), Math.floor(up)];
  const [alongX, alongY] = [curve(across - column), curve(up - row)];
  const inside = (value, count) => Math.min(count - 1, Math.max(0, value));
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      sum += heights[inside(row + j - 1, rows) * columns + inside(column + i - 1, columns)] * alongX[i] * alongY[j];
    }
  }
  return sum;
}
