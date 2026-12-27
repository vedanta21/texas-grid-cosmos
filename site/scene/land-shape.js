// Cuts Texas into small triangles, so its surface can follow the real heights and its edge the
// real border.

// Keep the part of a shape on one side of a straight line. axis is 0 for x and 1 for y, and side is
// 1 to keep what's above the line and -1 to keep what's below. Where the border crosses the line
// more than once, the pieces stay joined by edges along the line. They have no area, so they do no harm.
function cut(shape, axis, line, side) {
  const kept = [];
  for (let i = 0; i < shape.length; i++) {
    const [a, b] = [shape[i], shape[(i + 1) % shape.length]];
    const [before, after] = [(a[axis] - line) * side, (b[axis] - line) * side];
    if (before >= 0) kept.push(a);
    if ((before > 0 && after < 0) || (before < 0 && after > 0)) {
      const share = before / (before - after);
      const point = [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
      point[axis] = line;
      kept.push(point);
    }
  }
  return kept;
}

export const areaOf = (shape) => Math.abs(shape.reduce((sum, [x, y], i) => {
  const [nextX, nextY] = shape[(i + 1) % shape.length];
  return sum + x * nextY - nextX * y;
}, 0)) / 2;

// Cut a ring of points into squares of a size. Whole squares become two triangles. Along the border,
// triangulate gets the odd shape that's left and returns triangles, as three.js's ShapeUtils does.
export function cutIntoTriangles(ring, size, triangulate) {
  const points = [];
  const triangles = [];
  const corners = new Map();
  const corner = (column, row) => {
    const name = column * 100003 + row;
    if (!corners.has(name)) corners.set(name, points.push([column * size, row * size]) - 1);
    return corners.get(name);
  };
  const range = (shape, axis) => {
    let [least, most] = [Infinity, -Infinity];
    for (const point of shape) [least, most] = [Math.min(least, point[axis]), Math.max(most, point[axis])];
    return [Math.floor(least / size), Math.ceil(most / size)];
  };
  const whole = size * size;

  let above = ring;
  const [bottom, top] = range(ring, 1);
  for (let row = bottom; row < top; row++) {
    const strip = cut(above, 1, (row + 1) * size, -1);
    above = cut(above, 1, (row + 1) * size, 1);
    if (strip.length < 3) continue;
    let rest = strip;
    const [left, right] = range(strip, 0);
    for (let column = left; column < right; column++) {
      const piece = cut(rest, 0, (column + 1) * size, -1);
      rest = cut(rest, 0, (column + 1) * size, 1);
      const area = areaOf(piece);
      if (piece.length < 3 || area < whole * 1e-7) continue;
      if (area > whole * (1 - 1e-9)) {
        const [a, b, c, d] = [corner(column, row), corner(column + 1, row), corner(column + 1, row + 1), corner(column, row + 1)];
        triangles.push(a, b, c, a, c, d);
      } else {
        const first = points.length;
        points.push(...piece);
        for (const triangle of triangulate(piece)) {
          const [a, b, c] = triangle.map((i) => piece[i]);
          const turn = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
          if (turn === 0) continue;
          const [i, j, k] = triangle.map((index) => index + first);
          triangles.push(...(turn > 0 ? [i, j, k] : [i, k, j])); // so they all face up
        }
      }
    }
  }
  return { points, triangles };
}

// Leave out points that are close to the one before, for sums that don't need every bend
export function thinned(ring, apart) {
  const kept = [ring[0]];
  for (const point of ring) if (Math.hypot(point[0] - kept.at(-1)[0], point[1] - kept.at(-1)[1]) >= apart) kept.push(point);
  return kept;
}

export function isInside(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[ax, ay], [bx, by]] = [ring[i], ring[j]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

// How far a spot is from the border. Below zero means it's inside.
export function fromBorder(ring, x, y) {
  let least = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[ax, ay], [bx, by]] = [ring[j], ring[i]];
    const [dx, dy] = [bx - ax, by - ay];
    const share = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    least = Math.min(least, (ax + dx * share - x) ** 2 + (ay + dy * share - y) ** 2);
  }
  return Math.sqrt(least) * (isInside(ring, x, y) ? -1 : 1);
}
