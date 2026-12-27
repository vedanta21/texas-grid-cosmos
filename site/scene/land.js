// The land: a thick slab in the shape of Texas, with the real relief, lit by the sun.

import * as THREE from 'three';
import { heightAt, openHeights, sharpened } from './heights.js';
import { cutIntoTriangles } from './land-shape.js';
import { createPass, grid, picture, PRECISE } from './pass.js';
import { LAND, LAND_SHADE_SIZE, RELIEF_SIZE, tall } from './settings.js';
import { FINISH, LAYERS, PLACES, SUNLIGHT, SUN_SHADE } from './shared.glsl.js';

const TRIANGLE = 0.045; // the size of the squares that the surface is made of

// Drawn once: the height, slope and hollowness of every spot
const RELIEF = /* glsl */ `
  in vec2 at;
  out vec4 relief; // height, slope east, slope south, and how open the spot is to the sky
  uniform sampler2D heights;
  uniform vec4 heightNet;
  ${PLACES}
  vec4 curve(float t) {
    return vec4((1.0 - t) * (1.0 - t) * (1.0 - t), (3.0 * t - 6.0) * t * t + 4.0, ((-3.0 * t + 3.0) * t + 3.0) * t + 1.0, t * t * t) / 6.0;
  }
  float heightAt(vec2 spot) { // the same as in heights.js
    vec2 place = (vec2(spot.x, -spot.y) - heightNet.xy) / heightNet.z;
    ivec2 cell = ivec2(floor(place)), most = textureSize(heights, 0) - 1;
    vec4 across = curve(fract(place.x)), up = curve(fract(place.y));
    float sum = 0.0;
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++)
      sum += across[i] * up[j] * texelFetch(heights, clamp(cell + ivec2(i - 1, j - 1), ivec2(0), most), 0).r;
    return sum;
  }
  void main() {
    vec2 spot = onLand(at);
    float here = heightAt(spot);
    vec2 slope = vec2(heightAt(spot + vec2(0.022, 0.0)) - heightAt(spot - vec2(0.022, 0.0)), heightAt(spot + vec2(0.0, 0.022)) - heightAt(spot - vec2(0.0, 0.022))) / 0.044;
    float walls = 0.0, around = 0.0;
    for (int i = 0; i < 12; i++) {
      float turn = float(i) * 0.5236;
      float steepest = 0.0;
      for (int j = 1; j <= 4; j++) {
        float away = 0.05 * pow(1.9, float(j) - 1.0);
        float there = heightAt(spot + away * vec2(cos(turn), sin(turn)));
        steepest = max(steepest, (there - here) / away);
        if (j == 3) around += there / 12.0;
      }
      walls += steepest / sqrt(1.0 + steepest * steepest) / 12.0;
    }
    // Below 1 in valleys, and above 1 on ridges
    relief = vec4(here, slope, clamp(1.0 - 1.7 * walls + clamp((here - around) * 16.0, -0.35, 0.45), 0.0, 1.5));
  }`;

// Where hills and mountains stand between a spot and the sun
const LAND_SHADE = /* glsl */ `
  in vec2 at;
  out vec4 lit;
  uniform sampler2D relief;
  uniform vec2 sunLean;
  ${PLACES}
  void main() {
    vec2 spot = onLand(at);
    float here = texture(relief, at).r + 0.004;
    float open = 1.0;
    float highest = 0.5 - here; // no mountain is higher
    for (int i = 0; i < 18; i++) {
      float up = highest * pow((float(i) + 1.0) / 18.0, 1.7);
      float over = here + up - texture(relief, onMap(spot + sunLean * up)).r;
      open = min(open, 0.5 + over / (0.02 + up * 0.35));
    }
    lit = vec4(smoothstep(0.0, 1.0, open));
  }`;

const VERTEX = /* glsl */ `
  in vec3 position;
  uniform mat4 viewMatrix, projectionMatrix;
  out vec3 world;
  void main() {
    world = position;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

const vector = (values) => `vec3(${values.map((value) => value.toFixed(4))})`;

const SURFACE = /* glsl */ `
  in vec3 world;
  out vec4 shown;
  uniform sampler2D relief, landShade;
  uniform vec3 shadowSun, night;
  uniform float arrived;
  ${PLACES}
  ${LAYERS}
  ${SUNLIGHT}
  ${SUN_SHADE}
  ${FINISH}
  void main() {
    vec2 at = onMap(world.xz);
    vec4 here = texture(relief, at);
    vec3 normal = normalize(vec3(-here.y * SLOPES, 1.0, -here.z * SLOPES));

    // Green in the damp east, slate in the dry west, and bare rock where it's steep or high
    float west = smoothstep(3.6, -4.6, world.x + world.z * 0.35);
    vec3 ground = mix(mix(${vector(LAND.east)}, ${vector(LAND.middle)}, smoothstep(0.0, 0.5, west)), ${vector(LAND.west)}, smoothstep(0.4, 1.0, west));
    float bare = smoothstep(0.25, 1.4, length(here.yz)) * 0.7 + smoothstep(0.17, 0.42, here.x) * 0.4;
    ground = mix(ground, ${vector(LAND.rock)}, clamp(bare, 0.0, 1.0));

    float up = sunUp(world.xz);
    vec3 sun = sunColor(up);
    vec3 sky = skyColor(up);
    float cloudy = exp(-0.8 * shadeAt(world).a);
    float open = here.a * here.a;
    float facing = max(dot(normal, shadowSun), 0.0);
    vec3 light = (sun + night) * facing * texture(landShade, at).r * mix(0.08, 1.0, cloudy) * mix(0.55, 1.0, here.a);
    light += (sky + night * 0.5) * mix(0.25, 1.0, open) * (0.6 + 0.4 * normal.y) * mix(0.72, 1.0, cloudy);
    shown = vec4(dithered(finish(ground * light * 1.1), gl_FragCoord.xy), 1.0);
  }`;

const SIDES = /* glsl */ `
  in vec3 world;
  in vec2 facing; // which way the side looks, east and south
  in float below; // how deep under the surface
  out vec4 shown;
  uniform vec3 shadowSun, night;
  ${SUNLIGHT}
  ${FINISH}
  void main() {
    float up = sunUp(world.xz);
    vec3 normal = normalize(vec3(facing.x, 0.0, facing.y));
    // Layers of rock, a little lighter and darker
    float layer = below * 13.0 + 0.35 * sin(world.x * 0.9 + 1.0) + 0.25 * sin(world.z * 1.3);
    float line = fract(layer);
    float band = 0.82 + 0.18 * sin(floor(layer) * 2.4) + 0.12 * smoothstep(0.86, 0.95, line) - 0.12 * smoothstep(0.95, 1.0, line);
    float deep = clamp(below / ${LAND.thick.toFixed(3)}, 0.0, 1.0);
    vec3 light = (sunColor(up) + night) * max(dot(normal, shadowSun), 0.0) * 0.8 + (skyColor(up) + night * 0.5) * (0.55 + 0.25 * normal.z);
    shown = vec4(dithered(finish(${vector(LAND.side)} * band * light * mix(1.15, 0.12, pow(deep, 0.8))), gl_FragCoord.xy), 1.0);
  }`;

const SIDES_VERTEX = /* glsl */ `
  in vec3 position;
  in vec2 outward;
  in float depth;
  uniform mat4 viewMatrix, projectionMatrix;
  out vec3 world;
  out vec2 facing;
  out float below;
  void main() {
    world = position;
    facing = outward;
    below = depth;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

// A line that keeps its width on the screen
const BORDER_VERTEX = /* glsl */ `
  in vec3 position; // along the line, and which side of it
  in vec3 from, to;
  uniform mat4 viewMatrix, projectionMatrix;
  uniform vec2 screen;
  uniform float width;
  out float across;
  out vec3 world;
  void main() {
    vec4 a = projectionMatrix * viewMatrix * vec4(from, 1.0), b = projectionMatrix * viewMatrix * vec4(to, 1.0);
    vec2 run = (b.xy / b.w - a.xy / a.w) * screen;
    vec2 side = normalize(vec2(-run.y, run.x) + 1e-6);
    vec4 here = mix(a, b, position.x);
    across = position.y;
    world = mix(from, to, position.x);
    here.xy += side * across * (width + 1.0) / screen * here.w;
    here.z -= 0.0006 * here.w; // just in front of the edge it follows
    gl_Position = here;
  }`;

const BORDER = /* glsl */ `
  in float across;
  in vec3 world;
  out vec4 shown;
  uniform float width;
  uniform vec3 night;
  ${SUNLIGHT}
  ${FINISH}
  void main() {
    float up = sunUp(world.xz);
    vec3 light = ${vector(LAND.border)} * (sunColor(up) * 0.16 + skyColor(up) * 0.8 + night * 1.5 + 0.02);
    float edge = 1.0 - smoothstep(width / (width + 1.0) - 0.35, 1.0, abs(across));
    shown = vec4(finish(light) * edge, edge);
  }`;

export function createLand(light, weather, ring, file) {
  const meters = sharpened(file, openHeights(file));
  const heightOn = (x, y) => tall(heightAt(file, meters, x, y));

  const { surface, sides, border } = shapes(ring, heightOn);
  const relief = picture(RELIEF_SIZE);
  const landShade = picture(LAND_SHADE_SIZE, { type: THREE.UnsignedByteType });
  const tallGrid = new Float32Array(meters.length * 4);
  meters.forEach((height, i) => (tallGrid[i * 4] = tall(height)));
  const heights = grid(tallGrid, file.columns, file.rows);

  const reliefPass = createPass(RELIEF, { heights: { value: heights }, heightNet: { value: new THREE.Vector4(file.x0, file.y0, file.step, 0) } });
  const shadePass = createPass(LAND_SHADE, { relief: { value: relief.texture }, sunLean: light.uniforms.sunLean });

  const screen = { value: new THREE.Vector2(1, 1) };
  const width = { value: 1 };
  const defines = { SLOPES: LAND.slopes.toFixed(2) };
  const uniforms = { ...light.uniforms, shadeMap: weather.uniforms.shadeMap, relief: { value: relief.texture }, landShade: { value: landShade.texture }, screen, width };
  const material = (vertexShader, fragmentShader, options) => new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: PRECISE + vertexShader, fragmentShader: PRECISE + fragmentShader, uniforms, defines, ...options,
  });
  const scene = new THREE.Scene();
  const meshes = [
    new THREE.Mesh(surface, material(VERTEX, SURFACE)),
    new THREE.Mesh(sides, material(SIDES_VERTEX, SIDES, { side: THREE.DoubleSide })),
    new THREE.Mesh(border, material(BORDER_VERTEX, BORDER, {
      side: THREE.DoubleSide, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    })),
  ];
  meshes.forEach((mesh, i) => {
    mesh.frustumCulled = false;
    mesh.renderOrder = i;
    scene.add(mesh);
  });
  scene.matrixWorldAutoUpdate = false;

  let drawn = false;
  return {
    scene,
    passes: [reliefPass, shadePass],
    heightOn,
    resize(pixelsAcross, pixelsDown, ratio) {
      screen.value.set(pixelsAcross, pixelsDown);
      width.value = LAND.borderWidth * ratio;
    },
    drawShade(renderer) {
      if (!drawn) reliefPass.draw(renderer, relief);
      drawn = true;
      shadePass.draw(renderer, landShade);
      return landShade;
    },
    draw(renderer, camera) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    },
    forgetPictures: () => (drawn = false), // after the device took the graphics away
    dispose() {
      for (const thing of [relief, landShade, heights, reliefPass, shadePass, ...meshes.flatMap((mesh) => [mesh.geometry, mesh.material])]) thing.dispose();
    },
  };
}

// The surface, the cut sides and the border line. In the scene, z points south.
function shapes(ring, heightOn) {
  const { points, triangles } = cutIntoTriangles(ring, TRIANGLE, (piece) => THREE.ShapeUtils.triangulateShape(piece.map(([x, y]) => new THREE.Vector2(x, y)), []));
  const surface = new THREE.BufferGeometry();
  const spots = new Float32Array(points.length * 3);
  points.forEach(([x, y], i) => spots.set([x, heightOn(x, y), -y], i * 3));
  surface.setAttribute('position', new THREE.BufferAttribute(spots, 3));
  surface.setIndex(new THREE.BufferAttribute(new Uint32Array(triangles), 1));

  const edge = ring.map(([x, y]) => [x, heightOn(x, y), -y]);
  const clockwise = ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0) < 0;
  const outward = facings(edge, clockwise ? -1 : 1);
  const wall = { position: [], outward: [], depth: [] };
  const line = { from: [], to: [] };
  for (let i = 0; i < edge.length - 1; i++) {
    const [a, b] = [edge[i], edge[i + 1]];
    const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (long < 1e-6) continue;
    line.from.push(...a);
    line.to.push(...b);
    for (const [spot, end, deep] of [[a, i, 0], [b, i + 1, 0], [b, i + 1, 1], [a, i, 0], [b, i + 1, 1], [a, i, 1]]) {
      wall.position.push(spot[0], deep ? -LAND.thick : spot[1], spot[2]);
      wall.depth.push(deep ? LAND.thick + spot[1] : 0);
      wall.outward.push(...outward[end]);
    }
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(wall.position, 3));
  sides.setAttribute('outward', new THREE.Float32BufferAttribute(wall.outward, 2));
  sides.setAttribute('depth', new THREE.Float32BufferAttribute(wall.depth, 1));

  const border = new THREE.InstancedBufferGeometry();
  border.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  border.setIndex([0, 1, 2, 0, 2, 3]);
  border.setAttribute('from', new THREE.InstancedBufferAttribute(new Float32Array(line.from), 3));
  border.setAttribute('to', new THREE.InstancedBufferAttribute(new Float32Array(line.to), 3));
  return { surface, sides, border };
}

// Which way the side of the slab looks at each point of the border. It's the mean over a stretch of
// border, because a river's small bends would show up as stripes of light and dark.
const STRETCH = 0.16;
function facings(edge, way) {
  const count = edge.length - 1; // the last point is the first again
  const steps = Array.from({ length: count }, (_, i) => {
    const [a, b] = [edge[i], edge[i + 1]];
    return [-(b[2] - a[2]) * way, (b[0] - a[0]) * way, Math.hypot(b[0] - a[0], b[2] - a[2])];
  });
  return Array.from({ length: count + 1 }, (_, point) => {
    const sum = [0, 0];
    for (const direction of [-1, 1]) {
      let far = 0;
      for (let k = direction < 0 ? 1 : 0; far < STRETCH && k < count; k++) {
        const [x, z, long] = steps[(point + direction * k + 2 * count) % count];
        const weight = 1 - far / STRETCH;
        sum[0] += x * weight;
        sum[1] += z * weight;
        far += long;
      }
    }
    const size = Math.hypot(...sum) || 1;
    return [sum[0] / size, sum[1] / size];
  });
}
