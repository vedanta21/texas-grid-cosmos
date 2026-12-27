// Opens the land's file (download_miniature.py writes it) and prepares what every art direction
// needs: the heights as they're drawn, the natural regions, and the mesh of the slab.

import * as THREE from 'three';
import { heightAt, openHeights } from './heights.js';
import { cutIntoTriangles } from './land-shape.js';

const METERS_IN_UNIT = 69 * 1609.344;
const BLANK = ' ';
export const WATER = 12; // the number for water. 0 to 11 are the regions, in the order of the file's script

export function openMiniature(file) {
  const { columns, rows, regions } = file;
  const meters = openHeights(file);
  const known = Float32Array.from({ length: columns * rows }, (_, i) => (file.heights[i * 2] === '~' ? 0 : 1));
  const kinds = Uint8Array.from({ length: columns * rows }, (_, i) => (regions[i] === 'W' ? WATER : regions[i] === BLANK ? 255 : regions.charCodeAt(i) - 65));
  return { ...file, meters, known, kinds };
}

// Heights in map units. The wide shape of the land is stretched by much less than the hills on it.
// Stretching both the same gives either invisible hills or a Panhandle as high as a tower.
export function stretched(land, { wide, hills, over }) {
  const base = blurred(land, land.meters, over);
  return land.meters.map((height, i) => Math.max(0, base[i] * wide + (height - base[i]) * hills) / METERS_IN_UNIT);
}

// The mean of the heights around each place, with closer ones counting more. over is how far, in map
// units. Places without a height don't count.
export function blurred({ columns, rows, step, known }, values, over) {
  const reach = Math.ceil((over / step) * 2.5);
  const weights = Float32Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-0.5 * (((i - reach) * step) / over) ** 2));
  let sums = Float32Array.from(values, (value, i) => value * known[i]);
  let counts = known;
  for (const [stride, count, other] of [[1, columns, rows], [columns, rows, columns]]) {
    const [nextSums, nextCounts] = [new Float32Array(sums.length), new Float32Array(sums.length)];
    for (let line = 0; line < other; line++) {
      const start = line * (stride === 1 ? columns : 1);
      for (let i = 0; i < count; i++) {
        let [sum, total] = [0, 0];
        for (let k = Math.max(0, i - reach); k <= Math.min(count - 1, i + reach); k++) {
          const at = start + k * stride;
          if (!counts[at]) continue;
          sum += sums[at] * weights[k - i + reach];
          total += counts[at] * weights[k - i + reach];
        }
        nextSums[start + i * stride] = sum;
        nextCounts[start + i * stride] = total;
      }
    }
    [sums, counts] = [nextSums, nextCounts];
  }
  return sums.map((sum, i) => (counts[i] > 1e-6 ? sum / counts[i] : values[i]));
}

export const cutUp = (ring, size) => cutIntoTriangles(ring, size, (piece) => THREE.ShapeUtils.triangulateShape(piece.map(([x, y]) => new THREE.Vector2(x, y)), []));
export const surfaceHeight = (land, heights) => (x, y) => heightAt(land, heights, x, y);

// The region at a spot, as its number
export function regionAt({ x0, y0, step, columns, rows, kinds }, x, y) {
  const [column, row] = [Math.round((x - x0) / step), Math.round((y - y0) / step)];
  return column >= 0 && column < columns && row >= 0 && row < rows ? kinds[row * columns + column] : 255;
}

// The grids as pictures for the graphics chip
export function pictures(land, heights) {
  const make = (data, type) => {
    const texture = new THREE.DataTexture(data, land.columns, land.rows, THREE.RedFormat, type);
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    return texture;
  };
  return { heights: make(heights, THREE.FloatType), regions: make(land.kinds, THREE.UnsignedByteType), net: new THREE.Vector4(land.x0, land.y0, land.step, 0) };
}

// The cut sides of the slab, from the surface down to -thick. outward is which way each spot looks,
// and depth how far it is below the surface.
export function sidesOf(outline, heightOn, thick) {
  const LONG = 0.012; // short pieces follow the hills on the border closely
  const ring = outline.slice(1).reduce((all, [x, y], i) => {
    const [fromX, fromY] = outline[i];
    const pieces = Math.ceil(Math.hypot(x - fromX, y - fromY) / LONG);
    for (let j = 1; j <= pieces; j++) all.push([fromX + ((x - fromX) * j) / pieces, fromY + ((y - fromY) * j) / pieces]);
    return all;
  }, [outline[0]]);
  const edge = ring.map(([x, y]) => [x, heightOn(x, y) + 0.002, -y]); // a hair higher, so no gap can show
  const turn = ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0) < 0 ? -1 : 1;
  const outward = edge.map((_, i) => {
    const [a, b] = [edge[(i - 1 + edge.length - 1) % (edge.length - 1)], edge[(i + 1) % (edge.length - 1)]];
    const [x, z] = [-(b[2] - a[2]) * turn, (b[0] - a[0]) * turn];
    const long = Math.hypot(x, z) || 1;
    return [x / long, z / long];
  });
  const wall = { position: [], outward: [], depth: [], along: [] };
  let along = 0;
  for (let i = 0; i < edge.length - 1; i++) {
    const [a, b] = [edge[i], edge[i + 1]];
    const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
    for (const [spot, end, deep] of [[a, i, 0], [b, i + 1, 0], [b, i + 1, 1], [a, i, 0], [b, i + 1, 1], [a, i, 1]]) {
      wall.position.push(spot[0], deep ? -thick : spot[1], spot[2]);
      wall.depth.push(deep ? thick + spot[1] : 0);
      wall.outward.push(...outward[end]);
      wall.along.push(end === i ? along : along + long);
    }
    along += long;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(wall.position, 3));
  geometry.setAttribute('outward', new THREE.Float32BufferAttribute(wall.outward, 2));
  geometry.setAttribute('depth', new THREE.Float32BufferAttribute(wall.depth, 1));
  geometry.setAttribute('along', new THREE.Float32BufferAttribute(wall.along, 1));
  return geometry;
}
