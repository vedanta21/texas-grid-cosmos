// The light for a minute: where it comes from and what color it has.

import * as THREE from 'three';
import { LIGHT, LOWEST_SHADOW_SUN, NIGHT } from './settings.js';
import { degreesUp, liftedTo, sunDirection } from './sun.js';

const STEPS = 512;
const LOWEST = -0.35; // the table goes from here to 1, by the sine of the sun's height

// The color of the light at a height of the sun, blended between the lines of LIGHT
export function lightAt(up, part) {
  const above = LIGHT.findIndex((line) => line.up >= up);
  if (above === 0) return LIGHT[0][part];
  if (above === -1) return LIGHT.at(-1)[part];
  const [low, high] = [LIGHT[above - 1], LIGHT[above]];
  const share = (up - low.up) / (high.up - low.up);
  return low[part].map((value, i) => value + (high[part][i] - value) * share);
}

export function createLight() {
  // The colors as a small picture, so the shaders can look them up for each spot
  const data = new Uint16Array(STEPS * 2 * 4);
  ['sun', 'sky'].forEach((part, row) => {
    for (let i = 0; i < STEPS; i++) {
      const up = degreesUp([0, LOWEST + (1 - LOWEST) * (i / (STEPS - 1)), 0]);
      lightAt(up, part).forEach((value, j) => (data[(row * STEPS + i) * 4 + j] = THREE.DataUtils.toHalfFloat(value)));
    }
  });
  const lightTable = new THREE.DataTexture(data, STEPS, 2, THREE.RGBAFormat, THREE.HalfFloatType);
  lightTable.minFilter = lightTable.magFilter = THREE.LinearFilter;
  lightTable.needsUpdate = true;

  const uniforms = {
    lightTable: { value: lightTable },
    trueSun: { value: new THREE.Vector3() },
    shadowSun: { value: new THREE.Vector3() }, // the light that throws the shadows
    sunLean: { value: new THREE.Vector2() },
    night: { value: new THREE.Vector3() }, // color of the night light
    byNight: { value: 0 }, // 1 when the shadows belong to the night light
  };
  const nightWay = new THREE.Vector3(...NIGHT.toward).normalize().toArray();

  return {
    uniforms,
    // time is in seconds since 1970.
    set(time) {
      const sun = sunDirection(time);
      const up = degreesUp(sun);
      const night = Math.min(1, Math.max(0, (NIGHT.from - up) / (NIGHT.from - NIGHT.full)));
      const byNight = up < NIGHT.from; // both lights are out at this point, so nobody sees the shadows change
      const way = byNight ? nightWay : liftedTo(LOWEST_SHADOW_SUN, sun);
      uniforms.trueSun.value.set(...sun);
      uniforms.shadowSun.value.set(...way);
      uniforms.sunLean.value.set(way[0] / way[1], way[2] / way[1]);
      uniforms.night.value.set(...NIGHT.light).multiplyScalar(night * night * (3 - 2 * night));
      uniforms.byNight.value = byNight ? 1 : 0;
    },
    dispose: () => lightTable.dispose(),
  };
}
