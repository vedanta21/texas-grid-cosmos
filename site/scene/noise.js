// The shapes that clouds are made of: a cube of noise, drawn once by the graphics chip.
//
// It holds four kinds: round heaps for low clouds, small flakes for middle ones, soft waves for the
// high ones, and fine crumbs that roughen every edge. Its sides match, so it can be repeated
// without a seam. The first three are evened out: a third of the cube is above two thirds, and so on.
// So clouds that fill everything above 1 - cover fill just that share of the sky.

import * as THREE from 'three';
import { createPass } from './pass.js';

const FRAGMENT = /* glsl */ `
  in vec2 at;
  out vec4 shapes;
  uniform float slice;

  uvec3 scramble(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }
  vec3 random(ivec3 cell, int period, int kind) {
    ivec3 c = ((cell % period) + period) % period;
    return vec3(scramble(uvec3(c + ivec3(kind * 131, kind * 57, kind * 17)))) / 4294967295.0;
  }
  // Round lumps: 1 in the middle of each, down to 0 where they meet
  float lumps(vec3 p, int period, int kind) {
    p *= float(period);
    ivec3 cell = ivec3(floor(p));
    vec3 f = fract(p);
    float least = 1.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
      vec3 away = vec3(i, j, k) + random(cell + ivec3(i, j, k), period, kind) - f;
      least = min(least, dot(away, away));
    }
    return 1.0 - sqrt(least);
  }
  // Smooth waves around 0
  float corner(ivec3 cell, ivec3 o, vec3 f, int period, int kind) {
    return dot(random(cell + o, period, kind) * 2.0 - 1.0, f - vec3(o));
  }
  float waves(vec3 p, int period, int kind) {
    p *= float(period);
    ivec3 c = ivec3(floor(p));
    vec3 f = fract(p);
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(mix(corner(c, ivec3(0, 0, 0), f, period, kind), corner(c, ivec3(1, 0, 0), f, period, kind), u.x),
          mix(corner(c, ivec3(0, 1, 0), f, period, kind), corner(c, ivec3(1, 1, 0), f, period, kind), u.x), u.y),
      mix(mix(corner(c, ivec3(0, 0, 1), f, period, kind), corner(c, ivec3(1, 0, 1), f, period, kind), u.x),
          mix(corner(c, ivec3(0, 1, 1), f, period, kind), corner(c, ivec3(1, 1, 1), f, period, kind), u.x), u.y), u.z);
  }
  // Even out a value whose mean and spread are known, so every value from 0 to 1 is as common
  float even(float value, vec2 usual) {
    float x = (value - usual.x) / usual.y;
    return clamp(1.0 / (1.0 + exp(-1.702 * x)), 0.0, 1.0); // close to the share of a normal curve below x
  }

  void main() {
    vec3 p = vec3(at, slice);
    vec3 bent = p + 0.03 * vec3(waves(p, 4, 9), waves(p, 4, 10), waves(p, 4, 11));
    float heaps = lumps(bent, 4, 1) * 0.55 + lumps(bent, 9, 2) * 0.29 + lumps(bent, 19, 3) * 0.16
      + 0.55 * (waves(p, 2, 4) * 0.6 + waves(p, 5, 5) * 0.4);
    float flakes = lumps(bent, 11, 6) * 0.62 + lumps(bent, 23, 7) * 0.2 + 0.6 * waves(p, 3, 8);
    float veil = waves(p, 3, 12) + 0.55 * waves(p, 7, 13) + 0.3 * waves(p, 15, 14) + 0.16 * waves(p, 31, 15);
    float crumbs = lumps(p, 15, 16) * 0.6 + lumps(p, 31, 17) * 0.4;
    #ifdef RAW
      shapes = vec4(heaps, flakes, veil, crumbs) * 0.25 + 0.25;
    #else
      shapes = vec4(even(heaps, HEAPS), even(flakes, FLAKES), even(veil, VEIL), clamp(crumbs * 1.25 - 0.1, 0.0, 1.0));
    #endif
  }`;

// The mean and spread of each kind, measured once over the whole cube
const USUAL = { HEAPS: 'vec2(0.483, 0.136)', FLAKES: 'vec2(0.393, 0.165)', VEIL: 'vec2(0.0, 0.224)' };

// Draws a few slices at a time, so the page never stalls. Returns the cube as a texture.
export async function createShapes(renderer, size, rest) {
  const target = new THREE.WebGL3DRenderTarget(size, size, size, {
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
  });
  target.texture.wrapS = target.texture.wrapT = target.texture.wrapR = THREE.RepeatWrapping;
  target.texture.mipmapsAutoUpdate = false; // only after the last slice
  const pass = createPass(FRAGMENT, { slice: { value: 0 } }, { defines: USUAL });
  await renderer.compileAsync(pass.scene, pass.camera);
  for (let slice = 0; slice < size; slice++) {
    pass.uniforms.slice.value = (slice + 0.5) / size;
    target.texture.mipmapsAutoUpdate = slice === size - 1;
    pass.draw(renderer, target, slice);
    if (slice % 16 === 15) await rest();
  }
  pass.dispose();
  return target;
}

export { FRAGMENT as NOISE_FRAGMENT }; // for measuring USUAL again
