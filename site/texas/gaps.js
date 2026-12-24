// Arcs of light between two stars whose prices have split apart. An arc rises
// higher the farther it reaches and is brighter at the expensive end. Nothing ever
// travels along it, because this is a price gap and not power flowing.

import * as THREE from 'three';
import { color } from '../sky/look.js';
import { GLOWING } from './land.js';

const STEPS = 40; // straight pieces in each arc

const arc = {
  vertex: /* glsl */ `
    attribute vec3 from;
    attribute vec3 to;     // the expensive end
    attribute float glow;
    uniform vec2 screen;
    varying float across;
    varying float along;
    varying float strength;
    vec3 pointAt(float t) {
      vec3 point = mix(from, to, t);
      point.y += 4.0 * t * (1.0 - t) * (0.12 + 0.17 * length(from.xz - to.xz));
      return point;
    }
    void main() {
      along = position.x;
      across = position.y;
      strength = glow;
      vec4 here = projectionMatrix * modelViewMatrix * vec4(pointAt(along), 1.0);
      vec4 next = projectionMatrix * modelViewMatrix * vec4(pointAt(along + 0.01), 1.0);
      vec2 run = (next.xy / next.w - here.xy / here.w) * screen;
      vec2 side = normalize(vec2(-run.y, run.x) + 0.00001);
      gl_Position = here;
      gl_Position.xy += side * across * 5.0 / screen * here.w;
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    varying float across;
    varying float along;
    varying float strength;
    void main() {
      float line = exp(-across * across * 26.0) + 0.16 * exp(-across * across * 4.0);
      float ends = smoothstep(0.0, 0.10, along) * smoothstep(0.0, 0.06, 1.0 - along);
      gl_FragColor = vec4(color * line * ends * strength * mix(0.22, 1.0, along * along) * 0.75, 1.0);
    }`,
};

export function addGapArcs(group, stars, screen) {
  const pairs = stars.flatMap((_, i) => stars.slice(i + 1).map((_, k) => ({ a: i, b: i + 1 + k, glow: 0, target: 0, flip: false })));

  const geometry = new THREE.InstancedBufferGeometry();
  const strip = [];
  const index = [];
  for (let i = 0; i <= STEPS; i++) {
    strip.push(i / STEPS, -1, 0, i / STEPS, 1, 0);
    if (i < STEPS) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
  geometry.setIndex(index);
  const column = (size) => new THREE.InstancedBufferAttribute(new Float32Array(pairs.length * size), size);
  const from = column(3);
  const to = column(3);
  const glow = column(1);
  geometry.setAttribute('from', from);
  geometry.setAttribute('to', to);
  geometry.setAttribute('glow', glow);

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: arc.vertex,
      fragmentShader: arc.fragment,
      uniforms: { screen, color: { value: new THREE.Vector3(...color('--emerald-light')) } },
      side: THREE.DoubleSide,
      ...GLOWING,
      // Where arcs cross, keep the brighter one. Adding them up would turn them white.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  group.add(mesh);

  return {
    pairs,
    // Keep each arc's ends on its two stars while they move.
    follow(step, strength) {
      let moving = false;
      pairs.forEach((pair, i) => {
        const left = pair.target - pair.glow;
        if (left !== 0) moving = true;
        pair.glow = Math.abs(left) < 0.004 ? pair.target : pair.glow + left * step;
        const [low, high] = pair.flip ? [pair.b, pair.a] : [pair.a, pair.b];
        from.setXYZ(i, ...stars[low].face.position);
        to.setXYZ(i, ...stars[high].face.position);
        glow.setX(i, pair.glow * strength);
      });
      from.needsUpdate = to.needsUpdate = glow.needsUpdate = true;
      return moving;
    },
  };
}
