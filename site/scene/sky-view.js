// What a sky needs to know: which way each spot of the screen looks, and where the sun and moon are.

import * as THREE from 'three';
import { createStars } from '../sky/stars.js';

// For the fragment shader of a sky that fills the screen
export const SKY_VIEW = /* glsl */ `
  uniform vec3 ahead, across, upward; // where the screen's middle, right and top point
  uniform vec3 sunWay, moonWay;
  uniform vec2 span; // how far up the bottom and the top of the starting view look, in radians
  vec3 wayAt(vec2 at) { return normalize(ahead + across * (at.x * 2.0 - 1.0) + upward * (at.y * 2.0 - 1.0)); }
  // 0 at the bottom of the starting view and 1 at its top, and on from there
  float levelOf(vec3 way) { return (asin(clamp(way.y, -1.0, 1.0)) - span.x) / (span.y - span.x); }
  // How far a direction is from another, sideways and up, in radians
  vec2 awayFrom(vec3 way, vec3 from) {
    vec3 side = normalize(vec3(-from.z, 0.0, from.x));
    vec2 off = vec2(dot(way, side), dot(way, cross(side, from)));
    return normalize(off + 1e-7) * acos(clamp(dot(way, from), -1.0, 1.0));
  }
`;

// A flat disc in a direction of the sky, always facing the camera. wide is half its size, in radians.
export const DISC_VERTEX = /* glsl */ `
  in vec3 position;
  uniform vec3 way;
  uniform float wide, large, field, aspect;
  uniform mat4 viewMatrix;
  out vec2 at; // from -1 to 1 across it
  void main() {
    vec3 seen = mat3(viewMatrix) * way;
    at = position.xy;
    vec2 middle = seen.xy / max(-seen.z, 1e-4) / field;
    vec2 spot = middle + position.xy * wide * large / field;
    gl_Position = vec4(spot.x / aspect, spot.y, 0.0, 1.0);
    if (seen.z > -0.02) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // behind the camera
  }`;

export const square = () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
};

export function createSkyView() {
  const vector = () => ({ value: new THREE.Vector3() });
  const uniforms = { ahead: vector(), across: vector(), upward: vector(), sunWay: vector(), moonWay: vector(), span: { value: new THREE.Vector2() }, field: { value: 1 }, aspect: { value: 1 }, large: { value: 1 } };
  return {
    uniforms,
    look(camera) {
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const [x, y, z] = [uniforms.across.value, uniforms.upward.value, uniforms.ahead.value];
      camera.matrixWorld.extractBasis(x, y, z);
      x.multiplyScalar(half * camera.aspect);
      y.multiplyScalar(half);
      z.negate();
      uniforms.field.value = half;
      uniforms.aspect.value = camera.aspect;
    },
    // home is the starting view. large makes the sun and moon smaller where Texas is small, as on a phone.
    setHome(home, fov, large) {
      uniforms.large.value = large;
      const middle = home.tilt - Math.PI / 2;
      const half = THREE.MathUtils.degToRad(fov / 2);
      uniforms.span.value.set(middle - half, middle + half);
    },
  };
}

// The site's own stars. They slide with the camera, as if they were fixed to the sky.
export function createNightStars() {
  const scene = new THREE.Scene();
  const shift = { value: new THREE.Vector2() };
  const aspect = { value: 1 };
  const pixelRatio = { value: 1 };
  const time = { value: 0 };
  const stars = createStars(scene, { time, shift, aspect, pixelRatio });
  stars.showDust(false);
  return {
    scene,
    resize(ratio, pixels) {
      aspect.value = ratio;
      pixelRatio.value = pixels;
    },
    set(light, minute, view) {
      stars.far.value = light;
      scene.visible = light > 0.003;
      time.value = minute; // they twinkle with the clock of the game, so they rest when it does
      shift.value.set(view.turn * 5.5, (view.tilt - 1) * 5.5);
    },
    dispose() {
      scene.traverse((part) => {
        part.geometry?.dispose();
        part.material?.dispose();
      });
    },
  };
}
