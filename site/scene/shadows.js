// Shadows: a picture of the miniature as the sun sees it. Whatever isn't in that picture is in the
// shade of something that is.
//
// The picture lies flat on the land, instead of facing the sun. So its dots are as fine at sunset,
// when shadows are long, as they are at noon.

import * as THREE from 'three';
import { REACH } from './settings.js';

const TOP = 2.4; // nothing that throws a shadow is higher than this, or lower than BOTTOM
const BOTTOM = -1.2;

const float = (value) => value.toFixed(4);

export const PLACES = /* glsl */ `
  const vec2 REACH = vec2(${REACH.map(float)});
  vec2 onMap(vec2 spot) { return spot / (2.0 * REACH) + 0.5; }
`;

// For the shaders that draw into the picture: where a point belongs in it
export const CAST = /* glsl */ `
  uniform vec2 lean; // how far a shadow reaches sideways for each unit of height
  vec4 inShadowMap(vec3 p) {
    return vec4((p.xz - lean * p.y) / REACH, (${float(TOP)} - p.y) / ${float(TOP - BOTTOM)} * 2.0 - 1.0, 1.0);
  }
`;

// Only the depth counts, so their fragment shader has nothing to do
export const NOTHING = /* glsl */ `
  out vec4 shown;
  void main() { shown = vec4(1.0); }`;

// For the shaders that read it: 1 in full light and 0 in full shade. soft is how wide the edge of the
// shadow is, in dots of the picture, and off is how much higher something must be to throw a shadow here.
export const SHADOWS = /* glsl */ `
  uniform highp sampler2DShadow shadowMap;
  uniform vec2 lean;
  float lightAt(vec3 p, float soft, float off) {
    vec3 at = vec3(onMap(p.xz - lean * p.y), (${float(TOP)} - p.y - off) / ${float(TOP - BOTTOM)});
    vec2 side = soft / vec2(textureSize(shadowMap, 0));
    float sum = texture(shadowMap, at) * 0.25;
    sum += (texture(shadowMap, at + vec3(side.x, 0.35 * side.y, 0.0)) + texture(shadowMap, at + vec3(-side.x, -0.35 * side.y, 0.0))
      + texture(shadowMap, at + vec3(-0.35 * side.x, side.y, 0.0)) + texture(shadowMap, at + vec3(0.35 * side.x, -side.y, 0.0))) * 0.1875;
    return sum;
  }
`;

export function createShadows(width) {
  const height = Math.round((width * REACH[1]) / REACH[0]);
  const target = new THREE.WebGLRenderTarget(width, height, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: true, generateMipmaps: false });
  target.depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
  target.depthTexture.compareFunction = THREE.LessEqualCompare;
  target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.LinearFilter;
  const uniforms = { shadowMap: { value: target.depthTexture }, lean: { value: new THREE.Vector2() } };
  const eye = new THREE.Camera(); // the shaders work out the places by themselves
  return {
    uniforms,
    target,
    lightFrom: ([x, y, z]) => uniforms.lean.value.set(x / y, z / y),
    draw(renderer, scene) {
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, eye);
      renderer.setRenderTarget(null);
    },
    dispose() {
      target.depthTexture.dispose();
      target.dispose();
    },
  };
}
