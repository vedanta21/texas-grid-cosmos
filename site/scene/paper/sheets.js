// Cuts paper. Any surface with a number at every point, like the height of the land, becomes a pile
// of flat sheets with a cut edge at each level. Everything in the paper miniature is made this way.

import * as THREE from 'three';

// points are [x, y] in map units and values their numbers. levels rise from low to high: whatever
// lies between two of them is one sheet, and what's below the first isn't there at all. topOf gives the
// height at which a sheet lies. rim is for the outside of the whole shape: a list of [a, b, way], pairs of
// points, whose edge is cut down to floor. wayAt says which way an edge looks at a spot, [x, z]. Without
// it, an edge looks the way the values fall.
//
// Each corner of a triangle gets:
//   position    in the scene, where z points south
//   sheet       which sheet it's on, counted from 0
//   way         for a cut edge, which way it looks (x, z). For the flat top of a sheet it's 0, 0
//   near        for a top, how far it is to its own edge and to the foot of the next sheet, in map units.
//               For a cut edge, how far down from its top it is, and 1 on the outside of the whole shape
export function cutSheets({ points, triangles, values, levels, topOf, rim = [], floor = 0, wayAt = null }) {
  const out = { position: [], sheet: [], way: [], near: [] };
  const put = (x, high, y, sheet, wayX, wayZ, first, second) => {
    out.position.push(x, high, -y);
    out.sheet.push(sheet);
    out.way.push(wayX, wayZ);
    out.near.push(first, second);
  };
  const sheetOf = (value) => {
    let sheet = -1;
    while (sheet + 1 < levels.length && value >= levels[sheet + 1]) sheet++;
    return sheet;
  };
  // A cut edge between two spots, from high down to low
  const wall = (a, b, sheet, high, low, way, outside = 0) => {
    const [wayA, wayB] = [a, b].map(([x, y]) => (way ?? wayAt(x, y)));
    for (const [spot, down] of [[a, 0], [b, 0], [b, 1], [a, 0], [b, 1], [a, 1]]) put(spot[0], down ? low : high, spot[1], sheet, ...(spot === a ? wayA : wayB), down ? high - low : 0, outside);
  };

  for (let i = 0; i < triangles.length; i += 3) {
    const corners = [0, 1, 2].map((j) => [...points[triangles[i + j]], values[triangles[i + j]]]);
    const [least, most] = [Math.min(...corners.map((c) => c[2])), Math.max(...corners.map((c) => c[2]))];
    const [first, last] = [sheetOf(least), sheetOf(most)];
    if (last < 0) continue;
    // Which way the values fall, and how steeply
    const [[ax, ay, av], [bx, by, bv], [cx, cy, cv]] = corners;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    const [east, north] = [((bv - av) * (cy - ay) - (cv - av) * (by - ay)) / area, ((cv - av) * (bx - ax) - (bv - av) * (cx - ax)) / area];
    const steep = Math.hypot(east, north) || 1e-9;
    let rest = corners;
    for (let sheet = first; sheet <= last; sheet++) {
      const next = levels[sheet + 1] ?? Infinity;
      const [below, above, line] = sheet === last ? [rest, [], []] : split(rest, next);
      if (sheet >= 0) {
        for (let j = 1; j + 1 < below.length; j++) {
          for (const [x, y, value] of [below[0], below[j], below[j + 1]]) put(x, topOf(sheet), y, sheet, 0, 0, (value - levels[sheet]) / steep, Math.min(9, (next - value) / steep));
        }
      }
      if (line.length === 2) wall(line[0], line[1], sheet + 1, topOf(sheet + 1), sheet >= 0 ? topOf(sheet) : floor, wayAt ? null : [-east / steep, north / steep]);
      rest = above;
    }
  }

  for (const [a, b, way] of rim) {
    const ends = [a, b].map((i) => [...points[i], values[i]]).sort((p, q) => p[2] - q[2]);
    const [[, , low], [, , high]] = ends;
    const along = (value) => (high === low ? 0 : (value - low) / (high - low));
    const at = (share) => [ends[0][0] + (ends[1][0] - ends[0][0]) * share, ends[0][1] + (ends[1][1] - ends[0][1]) * share];
    for (let sheet = Math.max(0, sheetOf(low)); sheet <= sheetOf(high); sheet++) {
      const [from, to] = [Math.max(0, along(levels[sheet])), Math.min(1, along(levels[sheet + 1] ?? Infinity) || 1)];
      wall(at(from), at(to), sheet, topOf(sheet), floor, way, 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['sheet', 1], ['way', 2], ['near', 2]]) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(out[name]), size));
  return geometry;
}

// Cut a shape along the line where its values reach a level. Returns what's below, what's above, and the line.
function split(shape, level) {
  const [below, above, line] = [[], [], []];
  shape.forEach((a, i) => {
    const b = shape[(i + 1) % shape.length];
    (a[2] < level ? below : above).push(a);
    if (a[2] < level === b[2] < level) return;
    const share = (level - a[2]) / (b[2] - a[2]);
    const point = [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, level];
    below.push(point);
    above.push(point);
    line.push(point);
  });
  return [below, above, line];
}

// The outside edges of a mesh: those that only one triangle has
export function rimOf(points, triangles) {
  const names = new Map();
  const name = Int32Array.from(points, ([x, y]) => {
    const key = Math.round((x + 10) * 1e5) * 4e6 + Math.round((y + 10) * 1e5);
    if (!names.has(key)) names.set(key, names.size);
    return names.get(key);
  });
  const sides = new Map();
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const [a, b] = [triangles[i + j], triangles[i + ((j + 1) % 3)]];
      const key = Math.min(name[a], name[b]) * 1e7 + Math.max(name[a], name[b]);
      sides.set(key, sides.has(key) ? null : [a, b]);
    }
  }
  return [...sides.values()].filter((side) => side && name[side[0]] !== name[side[1]]);
}

// A mesh of small squares over a rectangle, with a number for each point. wanted leaves out squares
// that no sheet needs.
export function netOver([west, south, east, north], step, valueAt, wanted = () => true) {
  const [columns, rows] = [Math.ceil((east - west) / step) + 1, Math.ceil((north - south) / step) + 1];
  const [points, values, triangles] = [[], [], []];
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    points.push([west + i * step, south + j * step]);
    values.push(valueAt(west + i * step, south + j * step));
  }
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < columns - 1; i++) {
    const [a, b, c, d] = [j * columns + i, j * columns + i + 1, (j + 1) * columns + i + 1, (j + 1) * columns + i];
    if (wanted(...[a, b, c, d].map((k) => values[k]))) triangles.push(a, b, c, a, c, d);
  }
  return { points, values, triangles };
}
