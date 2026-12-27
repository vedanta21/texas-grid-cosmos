// Turns the known readings into maps on the graphics chip that everything else uses: how much
// cloud and rain there is at each spot, how far its shapes have drifted, and how much cloud stands
// between each spot and the sun.

import * as THREE from 'three';
import { blendAt, driftSince, heldAt } from './blend.js';
import { CLOUD_SHAPES } from './cloud-shapes.glsl.js';
import { fromBorder, thinned } from './land-shape.js';
import { fillGrid, fillOrder, windWay } from './nets.js';
import { createPass, grid, picture } from './pass.js';
import { CLOUDS, COVER_SIZE, REACH, SHADE_SIZE } from './settings.js';
import { PLACES, SMOOTH_GRID } from './shared.glsl.js';

export const MOST_RAIN = 25; // millimeters an hour that count as the heaviest

const COVER = /* glsl */ `
  in vec2 at;
  layout(location = 0) out vec4 cover; // low, middle and high clouds, and rain, from 0 to 1
  layout(location = 1) out vec4 moved; // how far the two sets of shapes have drifted here
  uniform sampler2D older, newer, drift, borderMap;
  uniform sampler3D shapes;
  uniform float share, arrived;
  uniform vec4 fineNet, coarseNet; // west edge, south edge, step
  ${PLACES}
  ${SMOOTH_GRID}
  vec2 onNet(vec2 spot, vec4 net) { return (vec2(spot.x, -spot.y) - net.xy) / net.z; }
  void main() {
    vec2 spot = onLand(at);
    // The places lie in straight rows. Bend the map a little, so the clouds' edges don't.
    vec4 bend = textureLod(shapes, vec3(spot / 6.1, 0.37), 1.0);
    vec2 place = onNet(spot + (bend.xz - 0.5) * 0.34, fineNet);
    vec4 now = mix(smoothGrid(older, place), smoothGrid(newer, place), share);
    float outside = texture(borderMap, at).r;
    float edge = outside + (bend.y - 0.5) * 0.3;
    cover = now * (1.0 - smoothstep(FADE.x, FADE.y, edge)) * arrived;
    cover.z *= 1.0 - smoothstep(-0.2, 0.15, edge); // a thin veil over nothing but black would look like dirt
    moved = smoothGrid(drift, onNet(spot, coarseNet));
  }`;

const SHADE = /* glsl */ `
  in vec2 at;
  out vec4 shade;
  ${CLOUD_SHAPES}
  uniform vec2 sunLean;
  uniform float slant; // how much longer the sun's way through a layer is than straight down
  void main() {
    vec2 spot = onLand(at);
    vec4 deep;
    float sum = 0.0;
    vec3 p;
    p.y = HIGH + 0.5 * HIGH_THICK;
    p.xz = spot + sunLean * (p.y - SHADE_LEVEL);
    sum += highCloud(p, 1.0) * HIGH_DENSE * HIGH_THICK * 0.8;
    float base = midBase(spot + sunLean * (MID + MID_THICK * 0.5 - SHADE_LEVEL));
    for (int i = 0; i < 2; i++) {
      p.y = base + MID_THICK * 0.5 * (0.7 - 0.4 * float(i));
      p.xz = spot + sunLean * (p.y - SHADE_LEVEL);
      sum += midCloud(p, 1.0) * MID_DENSE * MID_THICK * 0.25;
    }
    deep.r = sum;
    for (int i = 0; i < 3; i++) {
      for (int j = 0; j < 4; j++) {
        p.y = LOW + LOW_THICK * (1.0 - (float(i * 4 + j) + 0.5) / 12.0);
        p.xz = spot + sunLean * (p.y - SHADE_LEVEL);
        sum += lowCloud(p, 1.0, 0.5) * LOW_DENSE * LOW_THICK / 12.0;
      }
      deep[i + 1] = sum;
    }
    shade = deep * slant;
  }`;

const float = (value) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

export function createWeather(light, ring) {
  const cover = picture(COVER_SIZE, { count: 2 });
  const shadeMap = picture(SHADE_SIZE);
  const uniforms = {
    coverMap: { value: cover.textures[0] },
    movedMap: { value: cover.textures[1] },
    shadeMap: { value: shadeMap.texture },
    shapes: { value: null },
    phase: { value: new THREE.Vector4() }, // how much of the second set of shapes, and how to even out the mix
    shiftA: { value: new THREE.Vector3() },
    shiftB: { value: new THREE.Vector3() },
    risen: { value: 0 },
  };
  const own = {
    older: { value: null }, newer: { value: null }, drift: { value: null },
    borderMap: { value: borderMap(ring) },
    shapes: uniforms.shapes,
    share: { value: 1 }, arrived: { value: 0 },
    fineNet: { value: new THREE.Vector4() }, coarseNet: { value: new THREE.Vector4() },
  };
  const slant = { value: 1 };
  const coverPass = createPass(COVER, own, { defines: { FADE: `vec2(${CLOUDS.fade.map(float)})` } });
  const shadePass = createPass(SHADE, { ...uniforms, ...light.uniforms, slant });

  let nets = null; // of the day on show
  let orders;
  const readings = new Map(); // hour: its clouds and rain as a picture
  const speeds = { east: [], south: [] }; // for each cell of the coarse net, the wind at each hour
  let drifted;
  let shown = {}; // the minute and readings the maps were last drawn for

  function useNets(next) {
    nets = next;
    orders = { fine: fillOrder(nets.fine), coarse: fillOrder(nets.coarse) };
    for (const [name, uniform] of [['fine', own.fineNet], ['coarse', own.coarseNet]]) uniform.value.set(nets[name].x0, nets[name].y0, nets[name].step, 0);
    const { columns, rows } = nets.coarse;
    drifted = new Float32Array(columns * rows * 4);
    own.drift.value?.dispose();
    own.drift.value = grid(drifted, columns, rows);
    forget();
  }

  function forget() {
    for (const texture of readings.values()) texture.dispose();
    readings.clear();
    const cells = nets.coarse.columns * nets.coarse.rows;
    speeds.east = Array.from({ length: cells }, () => []);
    speeds.south = Array.from({ length: cells }, () => []);
  }

  function clouds(sky, hour) {
    if (!readings.has(hour)) {
      const reading = sky.reading(hour);
      const { columns, rows } = nets.fine;
      const data = new Float32Array(columns * rows * 4);
      ['cloudLow', 'cloudMid', 'cloudHigh'].forEach((part, i) => fillGrid(orders.fine, reading[part], data, i, 4, (percent) => Math.min(1, percent / 100)));
      fillGrid(orders.fine, reading.rain, data, 3, 4, (mm) => Math.min(1, Math.sqrt(mm / MOST_RAIN)));
      readings.set(hour, grid(data, columns, rows));
    }
    return readings.get(hour);
  }

  function winds(sky, hours) {
    for (let hour = speeds.east[0].length; hour < hours; hour++) {
      const { wind, windFrom } = sky.reading(hour);
      const ways = Array.from(wind, (mph, i) => windWay(mph, windFrom[i]));
      orders.coarse.forEach((near, cell) => {
        speeds.east[cell][hour] = near.reduce((sum, [i, weight]) => sum + ways[i][0] * weight, 0);
        speeds.south[cell][hour] = near.reduce((sum, [i, weight]) => sum + ways[i][1] * weight, 0);
      });
    }
  }

  // Clouds don't keep their shape while they cross Texas. There are always two sets of shapes. Each
  // drifts with the wind at its own spot for shapeHours, while it fades in and out again, and then
  // starts over with new ones.
  const LIFE = CLOUDS.shapeHours * 60;
  const cycles = [{ shift: uniforms.shiftA.value, late: 0 }, { shift: uniforms.shiftB.value, late: LIFE / 2 }];
  function moveShapes(minute) {
    cycles.forEach(({ shift, late }, set) => {
      const cycle = Math.floor((minute + late) / LIFE);
      const start = cycle * LIFE - late;
      const seed = cycle * 2 + set + 11;
      shift.set((seed * 0.7548777) % 1, (seed * 0.5698403) % 1, (seed * 0.3819661) % 1);
      for (let cell = 0; cell < speeds.east.length; cell++) {
        drifted[cell * 4 + set * 2] = driftSince(minute, speeds.east[cell]) - driftSince(start, speeds.east[cell]);
        drifted[cell * 4 + set * 2 + 1] = driftSince(minute, speeds.south[cell]) - driftSince(start, speeds.south[cell]);
      }
    });
    own.drift.value.needsUpdate = true;
    const life = (minute / LIFE) % 1; // of the first set
    const middle = 1 - Math.abs(life * 2 - 1);
    const first = THREE.MathUtils.smoothstep(middle, 0.12, 0.88);
    uniforms.phase.value.set(1 - first, 1 / Math.hypot(first, 1 - first), 0, 0);
    uniforms.risen.value = minute * 0.00045; // shapes also change slowly by themselves
  }

  return {
    uniforms,
    passes: [coverPass, shadePass],
    // Get the maps ready for a minute. Returns whether anything changed.
    set(minute, sky, held) {
      if (sky.nets !== nets) useNets(sky.nets);
      const { from, to, share } = (held ? heldAt : blendAt)(minute, sky.hours);
      if (shown.sky !== sky && shown.sky && !sameDay(shown.sky, sky, Math.min(shown.sky.hours, sky.hours))) forget();
      own.older.value = clouds(sky, from);
      own.newer.value = clouds(sky, to);
      own.share.value = share;
      winds(sky, sky.hours);
      moveShapes(Math.min(minute, sky.hours * 60));
      shown = { sky };
    },
    arrive(share) {
      own.arrived.value = share;
    },
    drawCover(renderer) {
      coverPass.draw(renderer, cover);
      return cover;
    },
    drawShade(renderer) {
      slant.value = 1 / light.uniforms.shadowSun.value.y;
      shadePass.draw(renderer, shadeMap);
      return shadeMap;
    },
    draw(renderer) {
      this.drawCover(renderer);
      this.drawShade(renderer);
    },
    dispose() {
      if (nets) forget();
      for (const thing of [cover, shadeMap, own.borderMap.value, own.drift.value, coverPass, shadePass]) thing?.dispose();
    },
  };
}

// Two answers of whatIsKnown for the same day hand out the very same readings.
const sameDay = (a, b, hours) => hours > 0 && a.reading(0) === b.reading(0);

// How far each spot is from the border, as a small picture
function borderMap(ring) {
  const [width, height] = [112, 104];
  const outline = thinned(ring, 0.06);
  const data = new Uint16Array(width * height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const [x, z] = [((column + 0.5) / width - 0.5) * 2 * REACH[0], ((row + 0.5) / height - 0.5) * 2 * REACH[1]];
      data[row * width + column] = THREE.DataUtils.toHalfFloat(fromBorder(outline, x, -z));
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
