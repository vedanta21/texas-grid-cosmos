// One price star: a white-hot core, a corona of moving threads, five thin points
// for the Lone Star, a beam down to the land, and a ring around its foot.

import * as THREE from 'three';
import { GLOWING, NOISE } from './land.js';

export const RING = 0.34; // how far out the label's ring sits, as a share of the star's size

const face = {
  vertex: /* glsl */ `
    uniform float size;
    uniform float shrink;
    varying vec2 spot;
    void main() {
      spot = position.xy;
      vec4 middle = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      middle.xy += position.xy * size * shrink; // always turned to face you
      gl_Position = projectionMatrix * middle;
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    uniform float glow;
    uniform float light;   // 1, or less while another star has your attention
    uniform float sharp;   // 1 while you point at this one
    uniform float under;   // 1 once it has sunk below the glass
    uniform float time;
    uniform float seed;
    varying vec2 spot;
    ${NOISE}
    void main() {
      float r = length(spot);
      if (r > 1.0) discard;
      float edge = 1.0 - smoothstep(0.55, 1.0, r);
      vec2 toward = spot / (r + 0.0001);

      float core = exp(-r * r * 1100.0) * 1.5 + exp(-r * r * 300.0) * 0.75;

      // The corona. This noise changes with direction but barely with distance, so
      // it makes threads that point outward. They stream away slowly.
      float flow = r * 2.4 - time * 0.10;
      float threads = noise(toward * 5.0 + vec2(seed, flow)) * 0.55 + noise(toward * 13.0 + vec2(flow, seed)) * 0.45;
      threads = pow(threads, 2.2) * 2.0;
      float corona = exp(-r * 11.0) * (0.50 + 0.85 * threads) + exp(-r * 6.5) * threads * 0.10;

      float points = 0.0;
      for (int i = 0; i < 5; i++) {
        float angle = 1.5707963 + float(i) * 1.2566371;
        vec2 out_ = vec2(cos(angle), sin(angle));
        float along = dot(spot, out_);
        float off = abs(spot.x * out_.y - spot.y * out_.x);
        if (along > 0.0) {
          float taper = max(0.0, 1.0 - along / 0.96);
          points += exp(-off * (150.0 + 60.0 * sharp) / (taper + 0.05)) * taper * taper;
        }
      }

      float clear = 1.0 - 0.85 * under;
      vec3 shine = vec3(1.0, 0.985, 0.96) * core * clear;
      shine += mix(color, vec3(1.0), 0.35) * points * (0.62 + glow * 0.60) * (1.0 + 0.5 * sharp) * clear;
      shine += color * corona * (0.65 + glow * 1.1) * (1.0 - 0.25 * sharp);
      gl_FragColor = vec4(shine * edge * light, 1.0);
    }`,
};

// The beam always turns to face you.
const beam = {
  vertex: /* glsl */ `
    uniform float height;
    uniform float shrink;
    varying float across;
    varying float up;
    void main() {
      vec3 foot = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 point = foot + vec3(0.0, uv.y * height, 0.0);
      vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), cameraPosition - point));
      across = position.x * 2.0;
      up = uv.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(point + side * across * 0.10 * shrink, 1.0);
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    uniform float glow;
    uniform float light;
    varying float across;
    varying float up;
    void main() {
      float middle = exp(-across * across * 110.0);
      float halo = exp(-across * across * 8.0) - 0.0003;
      float fade = 0.22 + 0.78 * up * up;
      vec3 shine = mix(color, vec3(1.0), 0.35) * middle * 0.75 + color * halo * 0.16 * (0.4 + glow);
      gl_FragColor = vec4(shine * fade * (0.5 + glow * 0.6) * light, 1.0);
    }`,
};

// Drawn flat on the land: the ring around the foot, and the single ring of light
// that spreads out when the price climbs past $500.
const foot = {
  vertex: /* glsl */ `
    uniform float shrink;
    varying vec2 place;
    void main() {
      place = position.xy * 3.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(place.x, 0.0, place.y, 1.0);
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    uniform float light;
    uniform float shrink;
    uniform float ripple;  // from 0 to 1 as the ring of light spreads
    varying vec2 place;
    void main() {
      float r = length(place);
      float thin = fwidth(r);
      float ring = 1.0 - smoothstep(0.004, 0.004 + thin * 1.5, abs(r - 0.085 * shrink) - 0.004);
      float wave = (1.0 - smoothstep(0.0, 0.03 + thin, abs(r - ripple * 2.6))) * (1.0 - ripple) * step(0.001, ripple);
      gl_FragColor = vec4(color * (ring * 0.42 + wave * 0.8) * light, 1.0);
    }`,
};

export function addStar(group, zone, { time, shrink }) {
  const color = { value: new THREE.Vector3() };
  const glow = { value: 0 };
  const light = { value: 0 };
  const mesh = (geometry, shader, uniforms, order) => {
    const made = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: shader.vertex,
        fragmentShader: shader.fragment,
        uniforms: { color, glow, shrink, ...uniforms },
        side: THREE.DoubleSide,
        ...GLOWING,
      }),
    );
    made.position.set(zone.x, 0, -zone.y);
    made.frustumCulled = false; // the shaders move it, so don't guess if it's visible
    made.renderOrder = order;
    group.add(made);
    return made;
  };
  const square = new THREE.PlaneGeometry(2, 2);
  return {
    uniforms: { color, glow, light },
    foot: mesh(square, foot, { light: { value: 0 }, ripple: { value: 0 } }, 3),
    post: mesh(new THREE.PlaneGeometry(1, 1), beam, { height: { value: 0 }, light: { value: 0 } }, 4),
    face: mesh(square, face, {
      light, time, size: { value: 0 }, sharp: { value: 0 }, under: { value: 0 }, seed: { value: zone.x * 7.3 + zone.y },
    }, 5),
  };
}
