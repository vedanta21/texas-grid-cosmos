// The sky of the storybook miniature: soft colors from top to bottom, a big warm sun with a halo,
// a friendly moon, and a glow that spreads from the sun over everything.

import * as THREE from 'three';
import { FINISH, NOISE } from '../finish.js';
import { createPass, PRECISE } from '../pass.js';
import { createNightStars, DISC_VERTEX, SKY_VIEW, square } from '../sky-view.js';

const SUN = 0.031; // half its width, in radians. The real one is seven times smaller
const MOON = 0.026;

const SKY = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform vec3 top, middle, low, glow;
  uniform float glowing;
  ${SKY_VIEW}
  ${NOISE}
  ${FINISH}
  void main() {
    vec3 way = wayAt(at);
    float level = levelOf(way);
    vec3 color = mix(low, middle, smoothstep(-0.15, 0.62, level));
    color = mix(color, top, smoothstep(0.6, 1.25, level));
    // The glow is a wide band along the horizon and a rounder one close to the sun
    vec2 off = awayFrom(way, sunWay);
    float band = exp(-dot(off * vec2(1.9, 5.0), off * vec2(1.9, 5.0)));
    float close = exp(-length(off) * 7.0);
    color = mix(color, glow, clamp(glowing * (0.55 * band + 0.6 * close), 0.0, 1.0));
    shown = vec4(grained(finish(color)), 1.0);
  }`;

const SUN_DISC = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform vec3 disc, glow;
  uniform float seen;
  ${FINISH}
  void main() {
    float far = length(at) * 3.0; // 1 at the edge of the sun
    float edge = fwidth(far);
    float body = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, far);
    float halo = 0.3 * (1.0 - smoothstep(1.4 - edge, 1.4 + edge, far)) + 0.16 * (1.0 - smoothstep(1.95 - edge, 1.95 + edge, far));
    vec3 color = mix(mix(glow, disc, 0.55), disc, body);
    float cover = max(body, halo) * seen;
    shown = vec4(finish(color * mix(1.0, 1.15, body)) * cover, cover);
  }`;

const MOON_DISC = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform float seen;
  ${FINISH}
  float spot(vec2 p, vec2 middle, float wide, float edge) { return 1.0 - smoothstep(wide - edge, wide + edge, length(p - middle)); }
  void main() {
    vec2 p = at * 3.0;
    float far = length(p), edge = fwidth(far);
    float body = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, far);
    float marks = max(max(spot(p, vec2(-0.32, 0.28), 0.27, edge), spot(p, vec2(0.3, -0.18), 0.2, edge)), max(spot(p, vec2(-0.12, -0.5), 0.13, edge), spot(p, vec2(0.38, 0.42), 0.11, edge)));
    vec3 color = mix(vec3(0.94, 0.93, 0.84), vec3(0.72, 0.74, 0.79), marks * 0.7);
    color *= mix(0.86, 1.0, smoothstep(-0.9, 0.6, dot(p, vec2(-0.6, 0.6))));
    float halo = 0.16 * (1.0 - smoothstep(1.5 - edge, 1.5 + edge, far)) + 0.2 * exp(-far * 1.3) * (1.0 - smoothstep(2.0, 3.0, far));
    float cover = max(body, halo) * seen;
    shown = vec4(finish(mix(vec3(0.45, 0.56, 0.95), color, body)) * cover, cover);
  }`;

// Light that spills over the edge of whatever stands in front of the sun
const BLOOM = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform vec3 glow;
  uniform float bloom;
  void main() {
    float near = max(0.0, 1.0 - length(at));
    shown = vec4(glow * bloom * (0.26 * near * near * near + 0.08 * near * near), 0.0);
  }`;

export function createSky(view) {
  const colors = Object.fromEntries(['top', 'middle', 'low', 'glow', 'disc'].map((name) => [name, { value: new THREE.Vector3() }]));
  const numbers = { glowing: { value: 0 }, bloom: { value: 0 } };
  const pass = createPass(SKY, { ...view.uniforms, ...colors, ...numbers });
  const stars = createNightStars();

  const over = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
  const geometry = square();
  const disc = (fragment, way, wide, more) => {
    const mesh = new THREE.Mesh(geometry, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: PRECISE + DISC_VERTEX, fragmentShader: PRECISE + fragment,
      uniforms: { ...view.uniforms, ...colors, ...numbers, way, wide: { value: wide }, seen: { value: 1 }, ...more }, ...over,
    }));
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    return { scene, mesh, seen: mesh.material.uniforms.seen };
  };
  const sun = disc(SUN_DISC, view.uniforms.sunWay, SUN * 3);
  const moon = disc(MOON_DISC, view.uniforms.moonWay, MOON * 3);
  const bloom = disc(BLOOM, view.uniforms.sunWay, 0.42);
  // Fades out just below the horizon, so nothing shines from under the slab
  const above = (along) => THREE.MathUtils.smoothstep(Math.min(along, 1 - along), -0.05, -0.012);

  return {
    SUN,
    resize: stars.resize,
    set({ look, along }, minute, seenFrom) {
      for (const name of Object.keys(colors)) colors[name].value.set(...look[name]);
      numbers.glowing.value = look.glowing;
      numbers.bloom.value = look.bloom * above(along.sun);
      sun.seen.value = above(along.sun);
      moon.seen.value = above(along.moon) * Math.min(1, look.stars * 1.6);
      stars.set(look.stars * 1.7, minute, seenFrom);
    },
    draw(renderer, camera) {
      pass.draw(renderer, null);
      if (stars.scene.visible) renderer.render(stars.scene, camera);
      if (moon.seen.value > 0) renderer.render(moon.scene, camera);
      if (sun.seen.value > 0) renderer.render(sun.scene, camera);
    },
    drawOver(renderer, camera) {
      if (numbers.bloom.value > 0) renderer.render(bloom.scene, camera);
    },
    dispose() {
      for (const thing of [pass, stars, geometry, ...[sun, moon, bloom].map(({ mesh }) => mesh.material)]) thing.dispose();
    },
  };
}
