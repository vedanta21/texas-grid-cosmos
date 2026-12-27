// The light of a minute, as numbers that every shader of the miniature shares.

import * as THREE from 'three';
import { NOISE } from './finish.js';
import { PLACES, SHADOWS } from './shadows.js';

// lightColor comes straight from the sun or the moon. skyLight comes from everywhere, and is all
// that's left in the shade. Near a low sun everything takes on the color of its glow.
export const LIGHTS = /* glsl */ `
  uniform vec3 toLight, lightColor, skyLight, glowColor;
  uniform float glowOnLand; // 0 by day, up to 1 around sunrise and sunset
  uniform float cool; // how far the night turns every color toward blue
  uniform sampler2D coverMap; // low, middle and high clouds and rain at each place
  uniform vec4 coverNet;
  ${PLACES}
  ${SHADOWS}
  ${NOISE}
  // 1 on the side of Texas where the sun is, 0 on the other
  float sunSide(vec3 p) { return smoothstep(-6.0, 6.0, dot(p.xz, normalize(toLight.xz))); }
  vec3 lightHere(vec3 p) { return mix(lightColor, glowColor * 1.15, glowOnLand * 0.55 * sunSide(p)); }
  vec3 skyHere(vec3 p) { return mix(skyLight, glowColor, glowOnLand * 0.16 * sunSide(p)); }
  vec3 byNight(vec3 color) { return mix(color, dot(color, vec3(0.35, 0.5, 0.15)) * vec3(0.55, 0.95, 1.4), cool); }
  // The recorded cloud cover, as a soft curve through the places
  vec4 coverAt(vec2 spot) {
    vec2 size = vec2(textureSize(coverMap, 0));
    vec2 at = (vec2(spot.x, -spot.y) - coverNet.xy) / coverNet.z;
    vec2 f = fract(at);
    at -= f;
    vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w3 = f * f * f / 6.0;
    vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w2 = 1.0 - w0 - w1 - w3;
    vec2 near = w0 + w1, far = w2 + w3;
    vec2 a = (at - 0.5 + w1 / near) / size, b = (at + 1.5 + w3 / far) / size;
    return (texture(coverMap, a) * near.x + texture(coverMap, vec2(b.x, a.y)) * far.x) * near.y
      + (texture(coverMap, vec2(a.x, b.y)) * near.x + texture(coverMap, b) * far.x) * far.y;
  }
`;

export function createLights(shadows) {
  const vector = () => ({ value: new THREE.Vector3() });
  const uniforms = {
    toLight: vector(), lightColor: vector(), skyLight: vector(), glowColor: vector(),
    glowOnLand: { value: 0 }, cool: { value: 0 },
    coverMap: { value: null }, coverNet: { value: new THREE.Vector4() },
    ...shadows.uniforms,
  };
  return {
    uniforms,
    set(way, look) {
      uniforms.toLight.value.set(...way);
      shadows.lightFrom(way);
      for (const name of ['lightColor', 'skyLight', 'glowColor']) uniforms[name].value.set(...look[name]);
      for (const name of ['glowOnLand', 'cool']) uniforms[name].value = look[name];
    },
    // The cover as a small picture, in soft numbers that every device can blend between
    setCover(grid) {
      const { columns, rows, x0, y0, step, values } = grid;
      let texture = uniforms.coverMap.value;
      if (!texture || texture.image.width !== columns || texture.image.height !== rows) {
        texture?.dispose();
        texture = new THREE.DataTexture(new Uint16Array(columns * rows * 4), columns, rows, THREE.RGBAFormat, THREE.HalfFloatType);
        texture.minFilter = texture.magFilter = THREE.LinearFilter;
        uniforms.coverMap.value = texture;
        uniforms.coverNet.value.set(x0, y0, step, 0);
      }
      const { data } = texture.image;
      for (let i = 0; i < data.length; i++) data[i] = THREE.DataUtils.toHalfFloat(values[i]);
      texture.needsUpdate = true;
    },
    dispose: () => uniforms.coverMap.value?.dispose(),
  };
}
