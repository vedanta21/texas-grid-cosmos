// The land. On the map it's a sheet of dark glass with engraved county lines. As a
// constellation it's straight lines between points of light, filled with dust.

import * as THREE from 'three';
import { seededRandom } from '../js/random.js';
import { SOFT } from '../js/weather.js';
import { color } from '../sky/look.js';

export const GLOWING = { blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true };

export const NOISE = /* glsl */ `
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x),
      mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), f.x), f.y);
  }
`;

// The colored light each star throws on the land around it.
const LIGHT_POOLS = /* glsl */ `
  uniform vec2 starPlace[STARS];
  uniform vec3 starColor[STARS];
  uniform float starGlow[STARS];
  vec3 lightAt(vec2 place) {
    vec3 light = vec3(0.0);
    for (int i = 0; i < STARS; i++) {
      vec2 away = place - starPlace[i];
      float reach = 0.30 + 1.0 * starGlow[i];
      light += starColor[i] * starGlow[i] * starGlow[i] * exp(-dot(away, away) / (reach * reach));
    }
    return 1.0 - exp(-light); // so three stars side by side don't burn out the ground
  }
`;

// The sun's strength at any spot on the land, blended between the places with a
// forecast just like js/weather.js does it.
const SUNSHINE = /* glsl */ `
  uniform vec2 sunPlace[SUNS];
  uniform float sunLight[SUNS];
  float sunAt(vec2 place) {
    float light = 0.0, total = 0.0;
    for (int i = 0; i < SUNS; i++) {
      vec2 away = place - sunPlace[i];
      float weight = 1.0 / pow(dot(away, away) + ${SOFT.toFixed(3)}, 2.0);
      light += sunLight[i] * weight;
      total += weight;
    }
    return light / total;
  }
`;

const flat = /* glsl */ `
  varying vec3 world;
  void main() {
    world = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

export function addLand(group, texas, light, sun, map, mood) {
  const defines = { STARS: light.starPlace.value.length, SUNS: sun.sunPlace.value.length };

  const shapes = texas.outline.map((ring) => new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y))));
  const glass = new THREE.Mesh(
    new THREE.ShapeGeometry(shapes).rotateX(-Math.PI / 2), // lay it flat
    new THREE.ShaderMaterial({
      vertexShader: flat,
      fragmentShader: /* glsl */ `
        varying vec3 world;
        uniform float map;
        uniform float mood;
        uniform vec3 emerald;
        uniform vec3 crimson;
        ${NOISE}
        ${LIGHT_POOLS}
        ${SUNSHINE}
        void main() {
          // Glass mirrors more of the sky the flatter you look at it. What it
          // mirrors is the nebula, so crimson comes in from the north here too.
          vec3 toEye = normalize(cameraPosition - world);
          float mirror = 0.05 + pow(1.0 - toEye.y, 2.5) * 0.55;
          float ripple = noise(world.xz * 0.55 + 3.0) * 0.6 + noise(world.xz * 1.7) * 0.4;
          float south = (world.z + 5.4) / 10.8 + (ripple - 0.5) * 0.35;
          float line = mix(-0.25, 1.25, mood);
          vec3 sky = mix(emerald, crimson, step(south, line)) * smoothstep(0.0, 0.12, abs(south - line));
          vec3 light = vec3(0.012, 0.012, 0.017) + sky * mirror * ripple * ripple * 0.55 + lightAt(world.xz) * 0.24;
          light += vec3(1.0, 0.97, 0.91) * sunAt(world.xz) * (0.35 + 0.65 * ripple) * 0.045;
          gl_FragColor = vec4(light * map, 0.74 * map);
        }`,
      uniforms: {
        ...light, ...sun, map, mood,
        emerald: { value: new THREE.Vector3(...color('--emerald')) },
        crimson: { value: new THREE.Vector3(...color('--crimson')) },
      },
      defines,
      side: THREE.DoubleSide,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  glass.renderOrder = 0;

  const corners = texas.counties.flatMap(([x1, y1, x2, y2]) => [x1, 0, -y1, x2, 0, -y2]);
  const engraving = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(corners, 3)),
    new THREE.ShaderMaterial({
      vertexShader: flat,
      fragmentShader: /* glsl */ `
        varying vec3 world;
        uniform float map;
        ${LIGHT_POOLS}
        ${SUNSHINE}
        void main() {
          vec3 daylight = vec3(1.0, 0.97, 0.91) * sunAt(world.xz) * 0.11;
          gl_FragColor = vec4((vec3(0.034, 0.033, 0.034) + lightAt(world.xz) * 0.20 + daylight) * map, 1.0);
        }`,
      uniforms: { ...light, ...sun, map },
      defines,
      ...GLOWING,
    }),
  );
  engraving.renderOrder = 1;
  group.add(glass, engraving);
}

// Lines that stay the same width on screen however far away they are. Each has a
// place along the whole drawing, from 0 to 1, so they can be drawn bit by bit.
const thinLine = {
  vertex: /* glsl */ `
    attribute vec3 from;
    attribute vec3 to;
    attribute vec2 along;
    attribute float light;
    uniform vec2 screen;
    uniform float width;
    uniform float drawn;
    varying float across;
    varying float visible;
    varying float place;
    void main() {
      float share = clamp((drawn - along.x) / max(along.y - along.x, 0.00001), 0.0, 1.0);
      place = mix(along.x, along.y, position.x);
      vec4 a = projectionMatrix * modelViewMatrix * vec4(from, 1.0);
      vec4 b = projectionMatrix * modelViewMatrix * vec4(mix(from, to, share), 1.0);
      if (a.w < 0.1) a = mix(a, b, (0.1 - a.w) / (b.w - a.w));
      if (b.w < 0.1) b = mix(b, a, (0.1 - b.w) / (a.w - b.w));
      vec2 run = (b.xy / b.w - a.xy / a.w) * screen;
      vec2 side = normalize(vec2(-run.y, run.x) + 0.00001);
      across = position.y;
      visible = step(0.00001, share) * light;
      gl_Position = mix(a, b, position.x);
      gl_Position.xy += side * across * (width + 1.0) / screen * gl_Position.w;
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    uniform float strength;
    uniform float width;
    uniform float broken;  // 1 for a line that fades away in places
    varying float across;
    varying float visible;
    varying float place;
    ${NOISE}
    void main() {
      float edge = 1.0 - smoothstep(width / (width + 1.0) - 0.3, 1.0, abs(across));
      float gaps = 0.12 + 0.88 * smoothstep(0.28, 0.72, noise(vec2(place * 130.0, 7.0)) * 0.7 + noise(vec2(place * 420.0, 2.0)) * 0.3);
      gl_FragColor = vec4(color * strength * edge * visible * mix(1.0, gaps, broken), 1.0);
    }`,
};

export function lineMesh(segments, { screen, drawn, strength, width, tint, broken = 0 }) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const column = (name, values, size) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), size));
  column('from', segments.flatMap((s) => s.from), 3);
  column('to', segments.flatMap((s) => s.to), 3);
  column('along', segments.flatMap((s) => s.along), 2);
  column('light', segments.map((s) => s.light ?? 1), 1); // each piece can have its own brightness
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: thinLine.vertex,
      fragmentShader: thinLine.fragment,
      uniforms: { screen, drawn, strength, width, broken: { value: broken }, color: { value: new THREE.Vector3(...tint) } },
      side: THREE.DoubleSide,
      ...GLOWING,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

// Join a closed ring of points into segments, and note how far along each one is.
function ringSegments(ring) {
  const lengths = ring.slice(1).map(([x, y], i) => Math.hypot(x - ring[i][0], y - ring[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let sofar = 0;
  return lengths.map((length, i) => {
    const along = [sofar / total, (sofar + length) / total];
    sofar += length;
    return { from: [ring[i][0], 0, -ring[i][1]], to: [ring[i + 1][0], 0, -ring[i + 1][1]], along };
  });
}

// The border is a hairline that dissolves into dust.
export function addBorder(group, texas, { screen, strength, width }) {
  const border = lineMesh(texas.outline.flatMap(ringSegments), {
    screen, strength, width, drawn: { value: 1 }, tint: color('--starlight'), broken: 1,
  });
  border.renderOrder = 2;
  group.add(border);
}

export function addConstellation(group, texas, { screen, strength, width, drawn, pixelRatio }) {
  const ring = simplify(withoutInlets(mainland(texas)), 0.24);
  const segments = ringSegments(ring);
  const lines = lineMesh(segments, { screen, strength, width, drawn, tint: color('--starlight') });
  lines.renderOrder = 2;

  // A point of light at every corner. It lights up when the line gets there.
  const random = seededRandom(48);
  const points = pointCloud(
    segments.map(({ from, along }) => ({ position: from, size: 2.6 + random() * 2.4, light: 0.55 + random() * 0.45, along: along[0], inside: 0 })),
    { strength, drawn, pixelRatio },
  );
  points.renderOrder = 3;
  group.add(lines, points);
}

// Dust along the border, and dust that fills the shape. The second kind belongs to
// the constellation and fades out as it turns into the map.
const GRAINS = 5200; // along the border, and as many again inside it

export function addDust(group, texas, { map, strength, pixelRatio }) {
  const random = seededRandom(254);
  const bell = () => (random() + random() + random() + random() - 2) / 0.58; // close to a normal curve
  const list = [];

  // Walk along the border, dropping a grain every so often. Picking its little segments
  // by chance instead would pile the grains up wherever a river makes it jagged.
  const edges = texas.outline.flatMap(ringSegments);
  const lengths = edges.map(({ from, to }) => Math.hypot(to[0] - from[0], to[2] - from[2]));
  const apart = lengths.reduce((sum, length) => sum + length, 0) / GRAINS;
  let next = 0; // how far into this segment the next grain falls
  edges.forEach(({ from, to }, i) => {
    for (; next < lengths[i]; next += apart * 2 * random()) {
      const share = next / lengths[i];
      const away = Math.abs(bell()) * 0.13;
      const angle = random() * Math.PI * 2;
      list.push({
        position: [
          from[0] + (to[0] - from[0]) * share + Math.cos(angle) * away,
          bell() * 0.02,
          from[2] + (to[2] - from[2]) * share + Math.sin(angle) * away,
        ],
        size: 1 + random() * 0.7, light: 0.4 * Math.exp(-away * 5) * (0.2 + random()), along: 0, inside: 0,
      });
    }
    next -= lengths[i];
  });

  const ring = simplify(mainland(texas), 0.05);
  const onBorder = list.length;
  while (list.length < onBorder + GRAINS) {
    const x = (random() - 0.5) * 12;
    const y = (random() - 0.5) * 12;
    if (!isInside(ring, x, y)) continue;
    list.push({ position: [x, bell() * 0.10, -y], size: 1 + random() * 0.9, light: 0.05 + 0.42 * random() ** 3, along: 0, inside: 1 });
  }

  const dust = pointCloud(list, { strength, drawn: { value: 1 }, pixelRatio, map });
  dust.renderOrder = 2;
  group.add(dust);
}

function pointCloud(list, { strength, drawn, pixelRatio, map = { value: 0 } }) {
  const geometry = new THREE.BufferGeometry();
  const column = (name, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(list.flatMap((dot) => dot[name]), size));
  column('position', 3);
  for (const name of ['size', 'light', 'along', 'inside']) column(name, 1);
  const cloud = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute float size;
        attribute float light;
        attribute float along;
        attribute float inside;
        uniform float strength;
        uniform float drawn;
        uniform float pixelRatio;
        uniform float map;
        varying float glow;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * pixelRatio;
          // On the map, dust stays well below the price stars.
          float quieter = 1.0 - map * mix(0.5, 1.0, inside);
          glow = light * strength * smoothstep(along, along + 0.02, drawn + 0.02) * quieter;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        varying float glow;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(color * glow * (1.0 - smoothstep(0.3, 1.0, r)), 1.0);
        }`,
      uniforms: { strength, drawn, pixelRatio, map, color: { value: new THREE.Vector3(...color('--starlight')) } },
      ...GLOWING,
    }),
  );
  cloud.frustumCulled = false;
  return cloud;
}

// Texas without its islands
export const mainland = (texas) => texas.outline.reduce((longest, ring) => (ring.length > longest.length ? ring : longest));

// Close narrow inlets and leave out thin islands, which would tangle the lines. From
// each point, look ahead for one that's close by but a long walk along the coast, and
// jump straight to it.
export function withoutInlets(ring, mouth = 0.34, longest = 9) {
  const distance = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
  const kept = [];
  for (let i = 0; i < ring.length; i++) {
    kept.push(ring[i]);
    let walked = 0;
    let jump = i + 1;
    for (let j = i + 1; j < ring.length && walked < longest; j++) {
      walked += distance(ring[j - 1], ring[j]);
      if (walked > mouth * 3 && distance(ring[i], ring[j]) < mouth) jump = j;
    }
    i = jump - 1; // the loop adds 1
  }
  return kept;
}

// Keep only the corners that matter. Draw a straight line from one end to the
// other. If some point strays further than the limit, keep the one that strays
// most, and do the same on both sides of it.
export function simplify(path, limit) {
  const strays = (points) => {
    if (points.length < 3) return points;
    const [first, last] = [points[0], points.at(-1)];
    let most = 0;
    let at = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const away = distanceToLine(points[i], first, last);
      if (away > most) [most, at] = [away, i];
    }
    if (most <= limit) return [first, last];
    return [...strays(points.slice(0, at + 1)).slice(0, -1), ...strays(points.slice(at))];
  };
  // A closed ring starts and ends at the same point, so cut it in two first.
  const half = Math.floor(path.length / 2);
  return [...strays(path.slice(0, half + 1)).slice(0, -1), ...strays(path.slice(half))];
}

function distanceToLine([x, y], [x1, y1], [x2, y2]) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length === 0) return Math.hypot(x - x1, y - y1);
  return Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / length;
}

// Walk east from the point. From inside, you cross the border an odd number of times.
export function isInside(ring, x, y) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1];
    const [x2, y2] = ring[i];
    if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) inside = !inside;
  }
  return inside;
}
