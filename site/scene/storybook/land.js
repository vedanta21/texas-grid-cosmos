// The land of the storybook miniature: a sculpted slab with real hills, one clear color for each
// natural region, turquoise bays, and tiny trees where Texas has woods.

import * as THREE from 'three';
import { seededRandom } from '../../js/random.js';
import { light as linear } from '../day.js';
import { FINISH, NOISE } from '../finish.js';
import { fromBorder, thinned } from '../land-shape.js';
import { LIGHTS } from '../lights.js';
import { cutUp, pictures, regionAt, sidesOf, stretched, surfaceHeight, WATER } from '../miniature.js';
import { createPass, picture, PRECISE } from '../pass.js';
import { REACH } from '../settings.js';
import { CAST, NOTHING, PLACES } from '../shadows.js';

const SHAPE = { wide: 11, hills: 34, over: 0.32 }; // see stretched()
const THICK = 0.6;
const TRIANGLE = 0.03;
const SLOPES = 1.5; // slopes are lit as if they were this much steeper

// One color for each region, in the order of the land's file
const GROUND = ['#e09a68', '#eeb177', '#f3d481', '#dd8f63', '#d9cf7c', '#a8c767', '#bfcd84', '#cfc873', '#8fc45f', '#77b85c', '#a4d583', '#3f9d63'];
const SAND = '#fbe8b6';
const SEA = ['#57d0d0', '#2fa9c9'];
const ROCKS = { west: '#ea8259', middle: '#f6e6b0' };
const LAYERS = ['#f3c088', '#e08a5e', '#b95f63', '#80507f']; // of the cut sides, from the top down

const vec3 = (hex) => `vec3(${linear(hex).map((part) => part.toFixed(4))})`;

// Drawn once: the height, slopes and openness of every spot
const RELIEF = /* glsl */ `
  in vec2 at;
  out vec4 relief; // height, slope east, slope south, and how open the spot is to the sky
  uniform sampler2D heights;
  uniform vec4 net;
  ${PLACES}
  vec4 curve(float t) {
    return vec4((1.0 - t) * (1.0 - t) * (1.0 - t), (3.0 * t - 6.0) * t * t + 4.0, ((-3.0 * t + 3.0) * t + 3.0) * t + 1.0, t * t * t) / 6.0;
  }
  float heightAt(vec2 spot) { // the same as in heights.js
    vec2 place = (vec2(spot.x, -spot.y) - net.xy) / net.z;
    ivec2 cell = ivec2(floor(place)), most = textureSize(heights, 0) - 1;
    vec4 across = curve(fract(place.x)), up = curve(fract(place.y));
    float sum = 0.0;
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++)
      sum += across[i] * up[j] * texelFetch(heights, clamp(cell + ivec2(i - 1, j - 1), ivec2(0), most), 0).r;
    return sum;
  }
  void main() {
    vec2 spot = (at - 0.5) * 2.0 * REACH;
    float here = heightAt(spot);
    vec2 slope = vec2(heightAt(spot + vec2(0.008, 0.0)) - heightAt(spot - vec2(0.008, 0.0)), heightAt(spot + vec2(0.0, 0.008)) - heightAt(spot - vec2(0.0, 0.008))) / 0.016;
    float walls = 0.0, around = 0.0;
    for (int i = 0; i < 10; i++) {
      float turn = float(i) * 0.6283, steepest = 0.0;
      for (int j = 0; j < 4; j++) {
        float away = 0.022 * pow(1.9, float(j));
        float there = heightAt(spot + away * vec2(cos(turn), sin(turn)));
        steepest = max(steepest, (there - here) / away);
        if (j == 1) around += there / 10.0;
      }
      walls += steepest / sqrt(1.0 + steepest * steepest) / 10.0;
    }
    // Below 1 in valleys, and above 1 on ridges
    relief = vec4(here, slope, clamp(1.0 - 1.5 * walls + clamp((here - around) * 42.0, -0.4, 0.5), 0.0, 1.5));
  }`;

// Drawn once: the color of the ground, and in the last number how much of it is water
const PAINT = /* glsl */ `
  in vec2 at;
  out vec4 paint;
  uniform highp usampler2D regions;
  uniform vec4 net;
  uniform vec3 ground[12];
  ${PLACES}
  ${NOISE}
  void main() {
    vec2 spot = (at - 0.5) * 2.0 * REACH;
    vec2 place = (vec2(spot.x, -spot.y) - net.xy) / net.z;
    ivec2 cell = ivec2(floor(place + 0.5)), most = textureSize(regions, 0) - 1;
    float amounts[13];
    for (int i = 0; i < 13; i++) amounts[i] = 0.0;
    float all = 0.0, wet = 0.0;
    for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
      ivec2 there = clamp(cell + ivec2(i, j), ivec2(0), most);
      uint kind = texelFetch(regions, there, 0).r;
      if (kind > 12u) continue;
      vec2 off = place - vec2(cell + ivec2(i, j));
      float weight = exp(-0.5 * dot(off, off) / 2.6);
      float close = exp(-0.5 * dot(off, off) / 0.45);
      all += close;
      if (kind == 12u) wet += close;
      else amounts[kind] += weight;
    }
    vec3 color = vec3(0.0);
    float sum = 1e-9;
    for (int i = 0; i < 12; i++) {
      float share = pow(amounts[i] / 12.0, 5.0);
      color += share * ground[i];
      sum += share;
    }
    color /= sum;
    // Uneven like something painted by hand: a little lighter here, a little darker there
    color *= 0.93 + 0.16 * layers(spot * 2.6) + 0.05 * (bumps(spot * 21.0) - 0.5);
    paint = vec4(color, wet / max(all, 1e-6));
  }`;

const VERTEX = /* glsl */ `
  in vec3 position;
  uniform mat4 viewMatrix, projectionMatrix;
  out vec3 world;
  void main() {
    world = position;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

const SURFACE = /* glsl */ `
  in vec3 world;
  out vec4 shown;
  uniform sampler2D relief, paint;
  ${LIGHTS}
  ${FINISH}
  void main() {
    vec2 at = onMap(world.xz);
    vec4 here = texture(relief, at);
    vec4 painted = texture(paint, at);
    vec3 normal = normalize(vec3(-here.y * SLOPES, 1.0, -here.z * SLOPES));
    vec3 ground = painted.rgb;

    // Bare rock where it's steep, rust red in the west and pale limestone farther east
    float steep = length(here.yz);
    vec3 rock = mix(ROCK_WEST, ROCK_MIDDLE, smoothstep(-2.6, -0.6, world.x));
    float bare = smoothstep(0.42, 0.72, steep) * smoothstep(2.6, 0.4, world.x);
    ground = mix(ground, rock, bare * 0.85);
    // Rock is carved in flat faces with hard edges, instead of round like a hill
    vec3 face = normalize(cross(dFdy(world), dFdx(world)));
    face = normalize(vec3(face.x * SLOPES, abs(face.y), face.z * SLOPES) * vec3(sign(face.y), 1.0, sign(face.y)));
    normal = normalize(mix(normal, face, bare * 0.8));
    ground *= mix(0.9, 1.1, smoothstep(0.55, 1.25, here.a)); // crisp ridges and creases

    // Water with a clean shore: sand, then a light line, then shallow and deeper water
    float line = max(fwidth(painted.a), 0.004);
    float wet = smoothstep(0.5 - line, 0.5 + line, painted.a);
    ground = mix(ground, SAND, smoothstep(0.08, 0.3, painted.a));
    vec3 sea = mix(SHALLOW, DEEP, smoothstep(0.6, 1.0, painted.a));
    sea = mix(vec3(0.9, 1.0, 0.98), sea, smoothstep(0.5, 0.5 + 0.1 + line, painted.a));
    ground = mix(ground, sea, wet);

    // Flat land counts as fully lit, however low the sun is. So Texas is bright at every hour, and
    // the slopes that face away from the light still stand out.
    float facing = dot(normal, toLight) / toLight.y;
    float lit = max(smoothstep(0.05, 1.0, facing), 0.3 * bare) + 0.28 * clamp(facing - 1.0, 0.0, 1.2); // rock throws light on rock
    float shade = mix(0.36, 1.0, lightAt(world, 3.2, 0.012));
    vec4 cover = coverAt(world.xz);
    float overcast = clamp(max(cover.x, cover.y) * 0.75 + cover.w * 0.5, 0.0, 1.0);
    vec3 light = lightHere(world) * lit * shade * mix(1.0, 0.72, overcast);
    light += (skyHere(world) * (0.5 + 0.28 * min(here.a, 1.2)) + lightHere(world) * 0.14) * mix(1.0, 0.9, overcast); // the last part is light that the land itself throws back
    shown = vec4(grained(finish(byNight(ground) * light)), 1.0);
  }`;

const SIDES_VERTEX = /* glsl */ `
  in vec3 position;
  in vec2 outward;
  in float depth, along;
  uniform mat4 viewMatrix, projectionMatrix;
  out vec3 world;
  out vec2 facing;
  out float below, way;
  void main() {
    world = position;
    facing = outward;
    below = depth;
    way = along;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

const SIDES = /* glsl */ `
  in vec3 world;
  in vec2 facing;
  in float below, way;
  out vec4 shown;
  uniform sampler2D paint;
  ${LIGHTS}
  ${FINISH}
  float over(float edge, float x, float blur) { return smoothstep(edge - blur, edge + blur, x); }
  void main() {
    vec3 normal = normalize(vec3(facing.x, 0.12, facing.y));
    // Four layers of earth with gently waving borders, under a lip of the ground on top
    float wave = 0.022 * sin(way * 2.1) + 0.014 * sin(way * 5.3 + 1.0);
    float deep = -world.y + wave * smoothstep(0.0, 0.2, -world.y);
    float blur = fwidth(deep) * 0.8 + 1e-5;
    vec3 earth = mix(LAYER_0, LAYER_1, over(0.08, deep, blur));
    earth = mix(earth, LAYER_2, over(0.25, deep, blur));
    earth = mix(earth, LAYER_3, over(0.43, deep, blur));
    // A thin light line on top of each layer, where the light would catch it
    for (int i = 0; i < 3; i++) {
      float edge = i == 0 ? 0.08 : i == 1 ? 0.25 : 0.43;
      earth *= 1.0 + 0.22 * over(edge, deep, blur) * (1.0 - over(edge + 0.012, deep, blur));
    }
    float lip = 0.034 + 0.012 * sin(way * 17.0) * sin(way * 7.0);
    float under = over(lip, below, fwidth(below) * 0.8);
    earth *= mix(0.72, 1.0, smoothstep(lip, lip + 0.05, below)); // the shade right under the lip
    earth = mix(texture(paint, onMap(world.xz - facing * 0.02)).rgb * 0.86, earth, under);

    float lit = max(dot(normal, toLight), 0.0);
    vec3 light = lightHere(world) * (0.2 + lit * 0.85 * lightAt(world + vec3(facing.x, 0.0, facing.y) * 0.03, 1.6, 0.02)) + (skyHere(world) * 0.72 + lightHere(world) * 0.3) * mix(1.1, 0.8, smoothstep(0.0, ${THICK.toFixed(2)}, below));
    shown = vec4(grained(finish(byNight(earth) * light)), 1.0);
  }`;

// How close together trees stand in each region, how many of those spots have one, and their kind
const WOODS = {
  4: { share: 0.14, kind: 1, colors: ['#9ab552', '#86a84c'] },
  5: { share: 0.42, kind: 1, colors: ['#7fae4a', '#6a9f48'] },
  6: { share: 0.36, kind: 1, colors: ['#7f9f4f', '#6d9450'] },
  8: { share: 0.2, kind: 1, colors: ['#6fae4c', '#5e9e4a'] },
  9: { share: 0.5, kind: 1, colors: ['#569f4b', '#468f4a'] },
  10: { share: 0.2, kind: 1, colors: ['#66b45c', '#55a656'] },
  11: { share: 0.92, kind: 0, colors: ['#2f8a55', '#23774c', '#3b9a5a'] },
};
const TREES_APART = 0.066;

const TREES = /* glsl */ `
  in vec3 position, normal;
  in vec4 spot; // where it stands and how large it is
  in vec3 tint;
`;
const TREES_VERTEX = /* glsl */ `
  ${TREES}
  uniform mat4 viewMatrix, projectionMatrix;
  ${LIGHTS}
  out vec3 color;
  void main() {
    vec3 world = position * spot.w + spot.xyz;
    float facing = dot(normal, toLight);
    float shade = textureLod(shadowMap, vec3(onMap(world.xz - lean * world.y), (2.4 - world.y - 0.03) / 3.6), 0.0);
    vec3 light = lightHere(world) * smoothstep(-0.35, 0.75, facing) * 1.15 * mix(0.0, 1.0, shade) + skyHere(world) * (0.4 + 0.45 * position.y);
    color = byNight(tint) * light * mix(0.8, 1.18, position.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`;
const PLAIN = /* glsl */ `
  in vec3 color;
  out vec4 shown;
  ${FINISH}
  void main() { shown = vec4(finish(color), 1.0); }`;

const LAND_CAST = /* glsl */ `
  in vec3 position;
  ${PLACES}
  ${CAST}
  void main() { gl_Position = inShadowMap(position); }`;
const TREES_CAST = /* glsl */ `
  ${TREES}
  ${PLACES}
  ${CAST}
  void main() { gl_Position = inShadowMap(position * spot.w + spot.xyz); }`;
// A tree turned like on a lathe: rings of a width at a height, from the ground up
function turned(rings, around) {
  const [positions, normals, index] = [[], [], []];
  rings.forEach(([wide, high], i) => {
    const [before, after] = [rings[Math.max(0, i - 1)], rings[Math.min(rings.length - 1, i + 1)]];
    const [out, up] = [after[1] - before[1], before[0] - after[0]];
    const long = Math.hypot(out, up) || 1;
    for (let j = 0; j < around; j++) {
      const angle = (j / around) * 2 * Math.PI;
      positions.push(wide * Math.cos(angle), high, wide * Math.sin(angle));
      normals.push((out / long) * Math.cos(angle), up / long, (out / long) * Math.sin(angle));
      if (!i) continue;
      const [a, b, c, d] = [(i - 1) * around + j, (i - 1) * around + ((j + 1) % around), i * around + j, i * around + ((j + 1) % around)];
      index.push(a, c, b, b, c, d);
    }
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}
const PINE = [[0.02, 0], [0.4, 0.12], [0.22, 0.45], [0.3, 0.45], [0.13, 0.78], [0.0, 1.12]];
const OAK = [[0.05, 0], [0.42, 0.14], [0.52, 0.4], [0.4, 0.68], [0.0, 0.82]];

function plant(land, heightOn, ring) {
  const random = seededRandom(1836);
  const edge = thinned(ring, 0.05);
  const kinds = [{ shape: PINE, spots: [], tints: [] }, { shape: OAK, spots: [], tints: [] }];
  for (let y = -5.4; y < 5.4; y += TREES_APART * 0.87) {
    const shift = random() * TREES_APART;
    for (let x = -5.7 + shift; x < 5.8; x += TREES_APART) {
      const [px, py] = [x + (random() - 0.5) * TREES_APART * 0.7, y + (random() - 0.5) * TREES_APART * 0.7];
      const wood = WOODS[regionAt(land, px, py)];
      // Trees outside of the thick woods stand in groves
      const grove = 0.5 + 0.5 * Math.sin(px * 5.1 + Math.sin(py * 3.3) * 1.7) * Math.sin(py * 5.7 + Math.sin(px * 2.9) * 1.4);
      const wanted = wood && (wood.share > 0.6 || grove > 1 - wood.share ? 0.88 : 0.012);
      if (!wood || random() > wanted || fromBorder(edge, px, py) > -0.05) continue;
      const { spots, tints } = kinds[wood.kind];
      spots.push(px, heightOn(px, py) - 0.003, -py, (wood.kind ? 0.054 : 0.066) * (0.7 + 0.6 * random()));
      tints.push(...linear(wood.colors[Math.floor(random() * wood.colors.length)]));
    }
  }
  return kinds.map(({ shape, spots, tints }) => {
    const geometry = turned(shape, 7);
    geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(spots), 4));
    geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(tints), 3));
    return geometry;
  });
}

export function createLand(land, lights, { small }) {
  const heights = stretched(land, SHAPE);
  const heightOn = surfaceHeight(land, heights);
  const ring = land.outline;
  const chip = pictures(land, heights);
  chip.regions.format = THREE.RedIntegerFormat;
  chip.regions.internalFormat = 'R8UI';

  const wide = small ? 2048 : 4096;
  const size = [wide, Math.round((wide * REACH[1]) / REACH[0])];
  const relief = picture(size.map((side) => side / 2));
  const paint = picture(size, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  paint.texture.anisotropy = 8;
  const net = { value: chip.net };
  const once = [
    [createPass(RELIEF, { heights: { value: chip.heights }, net }), relief],
    [createPass(PAINT, { regions: { value: chip.regions }, net, ground: { value: GROUND.map((color) => new THREE.Vector3(...linear(color))) } }), paint],
  ];

  const { points, triangles } = cutUp(ring, small ? TRIANGLE * 1.5 : TRIANGLE);
  const surface = new THREE.BufferGeometry();
  surface.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(([x, y]) => [x, heightOn(x, y), -y]), 3));
  surface.setIndex(new THREE.BufferAttribute(new Uint32Array(triangles), 1));

  const uniforms = { ...lights.uniforms, relief: { value: relief.texture }, paint: { value: paint.texture } };
  const defines = {
    SLOPES: SLOPES.toFixed(2), SAND: vec3(SAND), SHALLOW: vec3(SEA[0]), DEEP: vec3(SEA[1]), ROCK_WEST: vec3(ROCKS.west), ROCK_MIDDLE: vec3(ROCKS.middle),
    ...Object.fromEntries(LAYERS.map((color, i) => [`LAYER_${i}`, vec3(color)])),
  };
  const material = (vertex, fragment, options) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PRECISE + vertex, fragmentShader: PRECISE + fragment, uniforms, defines, ...options });
  const add = (scene, geometry, look) => {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const trees = plant(land, heightOn, ring);
  const looks = [material(VERTEX, SURFACE), material(SIDES_VERTEX, SIDES, { side: THREE.DoubleSide }), material(TREES_VERTEX, PLAIN), material(LAND_CAST, NOTHING, { colorWrite: false }), material(TREES_CAST, NOTHING, { colorWrite: false })];
  const sides = sidesOf(ring, heightOn, THICK);

  return {
    heightOn,
    thick: THICK,
    addTo(scene) {
      add(scene, surface, looks[0]);
      add(scene, sides, looks[1]);
      for (const kind of trees) add(scene, kind, looks[2]);
    },
    addShadowsTo(scene) {
      add(scene, surface, looks[3]);
      for (const kind of trees) add(scene, kind, looks[4]);
    },
    prepare(renderer) {
      for (const [pass, target] of once) pass.draw(renderer, target);
    },
    trees: trees.reduce((sum, kind) => sum + kind.attributes.spot.count, 0),
    dispose() {
      for (const thing of [relief, paint, chip.heights, chip.regions, surface, sides, ...trees, ...looks, ...once.map(([pass]) => pass)]) thing.dispose();
    },
  };
}
