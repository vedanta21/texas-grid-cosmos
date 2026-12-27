// Sculpts the storybook clouds: a pile of balls, melted together, with a flat underside. Each shape
// becomes a real surface of triangles, so its outline is as sharp as the screen allows.

import { seededRandom } from '../../js/random.js';

const MELT = 0.013; // how softly the balls melt into each other
const FLOOR = 0.05; // how round the edge of the underside is

// The balls of a cloud that's about 1 wide. x is its long side and y points up.
export function balls(seed) {
  const random = seededRandom(seed);
  const between = (from, to) => from + (to - from) * random();
  const list = [];
  const add = (x, y, z, r) => list.push([x, y, z, r]);
  // A row of large ones, highest near the middle
  const lean = between(-0.12, 0.12);
  const count = 5;
  for (let i = 0; i < count; i++) {
    const along = (i / (count - 1)) * 2 - 1;
    const r = (0.2 - 0.085 * Math.abs(along) ** 1.5) * between(0.92, 1.1);
    add(along * 0.36, r * between(0.45, 0.7), between(-0.07, 0.07), r);
  }
  // A few on top, for the tower
  for (let i = 0; i < 4; i++) {
    const r = between(0.105, 0.155);
    add(lean + between(-0.17, 0.17), between(0.2, 0.31), between(-0.08, 0.08), r);
  }
  // Some in front and behind, so it isn't flat
  for (let i = 0; i < 5; i++) {
    const r = between(0.09, 0.14);
    add(between(-0.3, 0.3), r * 0.55, (i % 2 ? 1 : -1) * between(0.12, 0.2), r);
  }
  // Small ones all over the outside, which give it the look of a cauliflower
  const large = list.length;
  for (let tries = 0, small = 0; tries < 400 && small < 46; tries++) {
    const [x, y, z, r] = list[Math.floor(random() * large)];
    const [up, turn] = [between(-0.05, 1), between(0, 2 * Math.PI)];
    const flat = Math.sqrt(1 - up * up);
    const spot = [x + r * flat * Math.cos(turn), y + r * up, z + r * flat * Math.sin(turn)];
    const buried = list.slice(0, large).some(([a, b, c, s]) => Math.hypot(a - spot[0], b - spot[1], c - spot[2]) < s * 0.93);
    if (buried || spot[1] < 0.03) continue;
    add(...spot, between(0.05, 0.1));
    small++;
  }
  return list;
}

// How far a spot is outside of the cloud. Below zero is inside.
export function outside(list, x, y, z) {
  let sum = 0;
  let least = Infinity;
  for (const [a, b, c, r] of list) {
    const far = Math.sqrt((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) - r;
    if (far < least) least = far;
    if (far < least + 0.2) sum += Math.exp(-far / MELT);
  }
  const body = sum > 1e-30 ? -MELT * Math.log(sum) : least;
  // Cut off at the floor, with a rounded edge
  const [a, b] = [Math.max(0, body + FLOOR), Math.max(0, FLOOR - y)];
  return Math.min(Math.max(body, -y), -FLOOR) + Math.hypot(a, b);
}

// The surface, as a net with one point in every small cube that it passes through
export function sculpt(seed, step) {
  const list = balls(seed);
  const low = [-0.66, -0.06, -0.42];
  const count = [1.32, 0.66, 0.84].map((long) => Math.ceil(long / step) + 1);
  const [nx, ny, nz] = count;
  const place = (i, j, k) => i + nx * (j + ny * k);
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) values[place(i, j, k)] = outside(list, low[0] + i * step, low[1] + j * step, low[2] + k * step);

  const points = [];
  const pointIn = new Int32Array(values.length).fill(-1);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [n & 1, (n >> 1) & 1, (n >> 2) & 1]);
  const edges = corners.flatMap((a, i) => corners.flatMap((b, j) => (j > i && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) === 1 ? [[i, j]] : [])));
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const here = corners.map(([a, b, c]) => values[place(i + a, j + b, k + c)]);
    const inside = here.filter((value) => value < 0).length;
    if (inside === 0 || inside === 8) continue;
    const sum = [0, 0, 0];
    let crossings = 0;
    for (const [a, b] of edges) {
      if (here[a] < 0 === here[b] < 0) continue;
      const share = here[a] / (here[a] - here[b]);
      for (let axis = 0; axis < 3; axis++) sum[axis] += corners[a][axis] + (corners[b][axis] - corners[a][axis]) * share;
      crossings++;
    }
    pointIn[place(i, j, k)] = points.push([i, j, k].map((cell, axis) => low[axis] + (cell + sum[axis] / crossings) * step)) - 1;
  }

  const index = [];
  const across = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = values[place(i, j, k)] < 0;
    across.forEach(([a, b, c], axis) => {
      if (here === values[place(i + a, j + b, k + c)] < 0) return;
      const [u, v] = [across[(axis + 1) % 3], across[(axis + 2) % 3]];
      const at = (m, n) => pointIn[place(i - m * u[0] - n * v[0], j - m * u[1] - n * v[1], k - m * u[2] - n * v[2])];
      const [p, q, r, s] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
      index.push(...(here ? [p, q, r, p, r, s] : [p, r, q, p, s, r]));
    });
  }

  const normals = [];
  const open = [];
  for (const [x, y, z] of points) {
    const e = 0.006;
    const way = [outside(list, x + e, y, z) - outside(list, x - e, y, z), outside(list, x, y + e, z) - outside(list, x, y - e, z), outside(list, x, y, z + e) - outside(list, x, y, z - e)];
    const long = Math.hypot(...way) || 1;
    const normal = way.map((part) => part / long);
    normals.push(...normal);
    // Creases between the balls see less light. Step away from the surface, and see how much farther out that is
    const free = (far) => Math.min(1, Math.max(0, outside(list, x + normal[0] * far, y + normal[1] * far, z + normal[2] * far) / far));
    open.push(0.45 * free(0.05) + 0.55 * free(0.13));
  }
  return { positions: new Float32Array(points.flat()), normals: new Float32Array(normals), open: new Float32Array(open), index: new Uint32Array(index) };
}
