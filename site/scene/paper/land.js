// The land of the paper miniature: the real relief as a pile of cut sheets, like a model that an
// architect would build. Each sheet covers everything above a height, so its edge is a contour line.

import * as THREE from 'three';
import { light as linear } from '../day.js';
import { FINISH, NOISE } from '../finish.js';
import { fromBorder, thinned } from '../land-shape.js';
import { LIGHTS } from '../lights.js';
import { blurred, cutUp, pictures, surfaceHeight } from '../miniature.js';
import { createPass, picture, PRECISE } from '../pass.js';
import { REACH } from '../settings.js';
import { CAST, NOTHING, PLACES } from '../shadows.js';
import { cutSheets, netOver, rimOf } from './sheets.js';

// The height in meters where each sheet begins. Closer together in the flat east, so it has some too.
const LEVELS = [0, 28, 62, 100, 142, 188, 238, 292, 350, 412, 480, 555, 635, 720, 810, 905, 1005, 1110, 1220, 1335, 1460, 1600, 1760, 1940, 2140];
const SHEET = 0.025; // how thick one is, in map units
const SMOOTH = 0.08; // details smaller than about this are too fine to cut
const TRIANGLE = 0.03;
const SLAB = 0.13; // from sea level down to the base

// The base: wider sheets underneath, each a step lower and farther out
const BASE = { sheets: 5, out: 0.085, down: 0.085 };
const BASE_COLORS = ['#f6c98f', '#ee9a6c', '#d96d63', '#a34d6c', '#5f3f70'];

const GROUND = ['#dd8455', '#ef9f68', '#f7cf72', '#e2775a', '#ead98a', '#b4cb70', '#cfd596', '#dfbf66', '#8cc06c', '#6bab66', '#a9d9a0', '#2f8f70'];
const SAND = '#fdeec6';
const SEA = '#38b3c4';
const EDGE = '#fff6e2'; // the paper's own color, seen where it's cut
const CARD = ['#f9c78e', '#ea8f66']; // the sheets under the land, seen from outside

const vec3 = (hex) => `vec3(${linear(hex).map((part) => part.toFixed(4))})`;

// Drawn once: the color of the ground with crisp borders between the regions, and how much is water
const PAINT = /* glsl */ `
  in vec2 at;
  out vec4 paint;
  uniform highp usampler2D regions;
  uniform vec4 net;
  uniform vec3 ground[12];
  ${PLACES}
  void main() {
    vec2 spot = (at - 0.5) * 2.0 * REACH;
    vec2 place = (vec2(spot.x, -spot.y) - net.xy) / net.z;
    ivec2 cell = ivec2(floor(place + 0.5)), most = textureSize(regions, 0) - 1;
    float amounts[12];
    for (int i = 0; i < 12; i++) amounts[i] = 0.0;
    float all = 0.0, wet = 0.0;
    for (int j = -4; j <= 4; j++) for (int i = -4; i <= 4; i++) {
      uint kind = texelFetch(regions, clamp(cell + ivec2(i, j), ivec2(0), most), 0).r;
      if (kind > 12u) continue;
      vec2 off = place - vec2(cell + ivec2(i, j));
      float close = exp(-0.5 * dot(off, off) / 0.45);
      all += close;
      if (kind == 12u) wet += close;
      else amounts[kind] += exp(-0.5 * dot(off, off) / 4.5);
    }
    vec3 color = vec3(0.0);
    float sum = 1e-20;
    for (int i = 0; i < 12; i++) {
      float share = pow(amounts[i] / 28.0, 18.0);
      color += share * ground[i];
      sum += share;
    }
    paint = vec4(color / sum, wet / max(all, 1e-6));
  }`;

const VERTEX = /* glsl */ `
  in vec3 position;
  in float sheet;
  in vec2 way, near;
  uniform mat4 viewMatrix, projectionMatrix;
  out vec3 world;
  out vec2 facing, close;
  flat out float number;
  void main() {
    world = position;
    facing = way;
    close = near;
    number = sheet;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

// What every sheet of paper has in common: how light falls on it, and its faint fibers
export const PAPER = /* glsl */ `
  float fibers(vec2 spot) {
    float seen = 1.0 - smoothstep(0.25, 0.9, fwidth(spot.x * 46.0) + fwidth(spot.y * 46.0));
    return 1.0 + (bumps(spot * vec2(46.0, 31.0)) + bumps(spot * vec2(19.0, 60.0) + 5.0) - 1.0) * 0.045 * seen;
  }
  // The flat top of a sheet. foot is how far away the next sheet stands on it, which keeps some of the sky away
  vec3 onTop(vec3 color, vec3 p, float foot) {
    float shade = mix(0.32, 1.0, lightAt(p, 1.3, 0.006));
    float corner = 1.0 - 0.3 * exp(-foot * 42.0);
    return color * (lightHere(p) * shade * mix(0.9, 1.0, corner) + skyHere(p) * 0.62 * corner);
  }
  // A cut edge. Where the light falls on it, it shows the paper's own light color. In the shade it's a
  // deeper tone of the sheet, never gray.
  vec3 onEdge(vec3 color, vec3 p, vec2 way) {
    float lit = smoothstep(0.0, 0.75, dot(vec3(way.x, 0.2, way.y), toLight));
    vec3 deeper = color * mix(vec3(0.66, 0.6, 0.7), vec3(1.0), 0.15);
    return mix(deeper * (lightHere(p) * 0.62 + skyHere(p) * 0.5), mix(color, byNight(EDGE), 0.6) * (lightHere(p) + skyHere(p) * 0.4), lit);
  }
`;

const SURFACE = /* glsl */ `
  in vec3 world;
  in vec2 facing, close;
  flat in float number;
  out vec4 shown;
  uniform sampler2D paint;
  ${LIGHTS}
  ${PAPER}
  ${FINISH}
  void main() {
    vec4 painted = texture(paint, onMap(world.xz - facing * 0.012));
    vec3 ground = painted.rgb * (0.88 + 0.012 * number + 0.05 * mod(number, 2.0)); // so that sheets next to each other differ
    float line = max(fwidth(painted.a), 0.003);
    ground = mix(ground, SAND, smoothstep(0.1 - line, 0.1 + line, painted.a));
    ground = mix(ground, SEA, smoothstep(0.5 - line, 0.5 + line, painted.a));
    ground = byNight(ground);
    if (dot(facing, facing) > 0.1) {
      // On the outside of the slab, many sheets lie on top of each other
      if (close.y > 0.5 && close.x > SHEET) {
        float layer = -world.y / 0.062 + 40.0, line = fwidth(layer) * 0.7;
        ground = byNight(mix(CARD_0, CARD_1, clamp(close.x * 1.7, 0.0, 1.0)));
        ground *= 1.0 - 0.24 * smoothstep(0.8 - line, 0.8 + line, fract(layer)) * smoothstep(1.0, 1.0 - line, fract(layer));
      }
      shown = vec4(grained(finish(onEdge(ground, world, facing))), 1.0);
      return;
    }
    vec4 cover = coverAt(world.xz);
    float overcast = clamp(max(cover.x, cover.y) * 0.75 + cover.w * 0.5, 0.0, 1.0);
    // A thin light line where the sheet was cut, so its shape shows from every side
    float pixel = length(fwidth(world.xz)) * 0.75;
    ground = mix(ground, byNight(EDGE), 0.42 * (1.0 - smoothstep(pixel, pixel * 2.0, close.x)) * step(0.5, number));
    vec3 light = onTop(ground * fibers(world.xz), world, close.y) * mix(1.0, 0.8, overcast);
    shown = vec4(grained(finish(light)), 1.0);
  }`;

const BASE_FRAGMENT = /* glsl */ `
  in vec3 world;
  in vec2 facing, close;
  flat in float number;
  out vec4 shown;
  uniform vec3 colors[BASE_SHEETS];
  ${LIGHTS}
  ${PAPER}
  ${FINISH}
  void main() {
    vec3 color = byNight(colors[BASE_SHEETS - 1 - int(number + 0.5)]);
    vec3 light = dot(facing, facing) > 0.1 ? onEdge(color, world, facing) : onTop(color * fibers(world.xz), world, close.y);
    shown = vec4(grained(finish(light)), 1.0);
  }`;

const LAND_CAST = /* glsl */ `
  in vec3 position;
  ${PLACES}
  ${CAST}
  void main() { gl_Position = inShadowMap(position); }`;

export const DEFINES = { EDGE: vec3(EDGE) }; // that PAPER needs

export function createLand(land, lights, { small }) {
  const ring = land.outline;
  const meters = blurred(land, land.meters, SMOOTH);
  const metersOn = surfaceHeight(land, meters);
  const topOf = (sheet) => sheet * SHEET;
  const heightOn = (x, y) => topOf(Math.max(0, LEVELS.findLastIndex((level) => metersOn(x, y) >= level)));

  const edge = thinned(ring, 0.04);
  const { points, triangles } = cutUp(ring, small ? TRIANGLE * 1.5 : TRIANGLE);
  const values = points.map(([x, y]) => Math.max(0.01, metersOn(x, y)));
  // Which way the border looks. It's measured across a good distance, because a river's small bends
  // would show as stripes of light and dark.
  const outward = (x, y) => {
    const [east, north] = [fromBorder(edge, x + 0.3, y) - fromBorder(edge, x - 0.3, y), fromBorder(edge, x, y + 0.3) - fromBorder(edge, x, y - 0.3)];
    const steep = Math.hypot(east, north) || 1;
    return [east / steep, -north / steep];
  };
  const downhill = (x, y) => {
    const [east, north] = [metersOn(x + 0.04, y) - metersOn(x - 0.04, y), metersOn(x, y + 0.04) - metersOn(x, y - 0.04)];
    const steep = Math.hypot(east, north) || 1;
    return [-east / steep, north / steep];
  };
  const rim = rimOf(points, triangles).map(([a, b]) => [a, b, outward((points[a][0] + points[b][0]) / 2, (points[a][1] + points[b][1]) / 2)]);
  const surface = cutSheets({ points, triangles, values, levels: LEVELS, topOf, rim, floor: -SLAB, wayAt: downhill });

  // The base is cut from the distance to the border, as if that were a height
  const farthest = BASE.sheets * BASE.out;
  const net = netOver([-6.2, -5.9, 6.2, 5.9], 0.05, (x, y) => -fromBorder(edge, x, y), (...corners) => Math.max(...corners) > -farthest - 0.01 && Math.min(...corners) < 0.1);
  const base = cutSheets({
    ...net, levels: Array.from({ length: BASE.sheets }, (_, i) => -farthest + i * BASE.out),
    topOf: (sheet) => -SLAB - (BASE.sheets - 1 - sheet) * BASE.down, floor: -SLAB - BASE.sheets * BASE.down, wayAt: outward,
  });

  const chip = pictures(land, meters);
  chip.regions.format = THREE.RedIntegerFormat;
  chip.regions.internalFormat = 'R8UI';
  const wide = small ? 2048 : 4096;
  const paint = picture([wide, Math.round((wide * REACH[1]) / REACH[0])], { type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  paint.texture.anisotropy = 8;
  const painting = createPass(PAINT, { regions: { value: chip.regions }, net: { value: chip.net }, ground: { value: GROUND.map((color) => new THREE.Vector3(...linear(color))) } });

  const uniforms = { ...lights.uniforms, paint: { value: paint.texture }, colors: { value: BASE_COLORS.map((color) => new THREE.Vector3(...linear(color))) } };
  const defines = { SAND: vec3(SAND), SEA: vec3(SEA), ...DEFINES, CARD_0: vec3(CARD[0]), CARD_1: vec3(CARD[1]), SHEET: SHEET.toFixed(4), BASE_SHEETS: BASE.sheets };
  const material = (vertex, fragment, options) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PRECISE + vertex, fragmentShader: PRECISE + fragment, uniforms, defines, side: THREE.DoubleSide, ...options });
  const looks = [material(VERTEX, SURFACE), material(VERTEX, BASE_FRAGMENT), material(LAND_CAST, NOTHING, { colorWrite: false })];
  const add = (scene, geometry, look) => {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.frustumCulled = false;
    scene.add(mesh);
  };

  return {
    heightOn,
    thick: SLAB + BASE.sheets * BASE.down,
    wider: farthest,
    addTo(scene) {
      add(scene, surface, looks[0]);
      add(scene, base, looks[1]);
    },
    addShadowsTo(scene) {
      add(scene, surface, looks[2]);
      add(scene, base, looks[2]);
    },
    prepare: (renderer) => painting.draw(renderer, paint),
    dispose() {
      for (const thing of [surface, base, paint, painting, chip.heights, chip.regions, ...looks]) thing.dispose();
    },
  };
}
