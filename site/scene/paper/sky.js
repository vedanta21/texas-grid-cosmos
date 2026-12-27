// The sky of the paper miniature: sheets of paper with round holes, one behind the other. The sun is
// at the bottom of the innermost hole by day, and the moon by night.

import * as THREE from 'three';
import { seededRandom } from '../../js/random.js';
import { FINISH, NOISE } from '../finish.js';
import { createPass, PRECISE } from '../pass.js';
import { createNightStars, DISC_VERTEX, SKY_VIEW, square } from '../sky-view.js';

const SUN = 0.034; // half its width, in radians
const MOON = 0.029;
const RINGS = ['ring0', 'ring1', 'ring2', 'ring3', 'ring4', 'ring5'];

const SKY = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform vec3 rings[6];
  uniform float deep, moonShare;
  ${SKY_VIEW}
  ${NOISE}
  ${FINISH}
  const int SHEETS = 11;
  float edgeOf(float sheet) { return 0.062 + 0.05 * sheet + 0.0052 * sheet * sheet; }
  vec3 sheetColor(int sheet) {
    float share = (float(sheet) + 1.0) / float(SHEETS) * 5.0;
    int low = min(int(share), 4);
    return mix(rings[low], rings[low + 1], share - float(low));
  }
  vec3 around(vec3 way, vec3 center) {
    vec2 off = awayFrom(way, center);
    float turn = atan(off.y, off.x);
    // Cut by hand: no circle is perfect
    float far = length(off) * (1.0 + 0.016 * sin(turn * 3.0 + 0.7) + 0.011 * sin(turn * 5.0 + 2.1)) ;
    float line = fwidth(length(off));
    // Only the sheets whose edge is close by can show here. This is edgeOf() solved for the sheet.
    int near = int(floor((sqrt(max(0.0025 + 0.0208 * (far - 0.062), 0.0)) - 0.05) / 0.0104));
    vec3 color = near < 2 ? rings[0] : sheetColor(min(near - 2, SHEETS - 1));
    for (int i = max(near - 1, 0); i <= min(near + 2, SHEETS - 1); i++) {
      float own = far + 0.004 * sin(turn * 4.0 + float(i) * 2.4);
      float edge = edgeOf(float(i));
      // Each sheet throws a soft shadow on the one behind it, longest under its upper edge
      float shadow = exp(-max(edge - own, 0.0) / (0.007 + 0.009 * (0.5 + 0.5 * sin(turn))));
      color *= pow(color, vec3(0.55 * deep * shadow)) * (1.0 - 0.1 * deep * shadow); // a deeper tone of its own color, never gray
      color = mix(color, sheetColor(i), smoothstep(edge - line, edge + line, own));
    }
    return color;
  }
  void main() {
    vec3 way = wayAt(at);
    vec3 color = moonShare < 0.999 ? around(way, sunWay) : vec3(0.0);
    if (moonShare > 0.001) color = mix(color, around(way, moonWay), moonShare);
    shown = vec4(grained(finish(color * (0.985 + 0.03 * bumps(at * vec2(900.0, 520.0))))), 1.0);
  }`;

// The sun: a flat disc with a second, lighter one on top, and a small shadow behind them
const SUN_DISC = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform vec3 disc;
  uniform float seen;
  ${FINISH}
  void main() {
    vec2 p = at * 1.6;
    float edge = fwidth(length(p));
    float body = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, length(p));
    float inner = 1.0 - smoothstep(0.74 - edge, 0.74 + edge, length(p));
    float shadow = 0.22 * (1.0 - smoothstep(0.9, 1.28, length(p + vec2(0.0, 0.1))));
    vec3 color = mix(disc, mix(disc, vec3(1.0, 0.9, 0.6), 0.3), inner);
    float cover = max(body, shadow) * seen;
    shown = vec4(finish(color) * body * seen, cover);
  }`;

const MOON_DISC = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform float seen;
  ${FINISH}
  float spot(vec2 p, vec2 middle, float wide, float edge) { return 1.0 - smoothstep(wide - edge, wide + edge, length(p - middle)); }
  void main() {
    vec2 p = at * 1.6;
    float edge = fwidth(length(p));
    float body = spot(p, vec2(0.0), 1.0, edge);
    float shadow = 0.3 * (1.0 - smoothstep(0.9, 1.28, length(p + vec2(0.0, 0.1))));
    float holes = max(max(spot(p, vec2(-0.34, 0.26), 0.25, edge), spot(p, vec2(0.32, -0.2), 0.19, edge)), max(spot(p, vec2(-0.1, -0.52), 0.12, edge), spot(p, vec2(0.36, 0.4), 0.1, edge)));
    vec3 color = mix(vec3(0.95, 0.92, 0.8), vec3(0.72, 0.71, 0.7), holes);
    shown = vec4(finish(color) * body * seen, max(body, shadow) * seen);
  }`;

// A few large stars, cut from paper with four points
const STAR_VERTEX = /* glsl */ `
  in vec3 position;
  in float size;
  uniform mat4 viewMatrix, projectionMatrix;
  uniform float pixels;
  void main() {
    gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 40.0, 1.0);
    gl_PointSize = size * pixels;
  }`;
const STAR = /* glsl */ `
  out vec4 shown;
  uniform float light;
  void main() {
    vec2 p = abs(gl_PointCoord * 2.0 - 1.0);
    float far = pow(p.x, 0.62) + pow(p.y, 0.62);
    float line = fwidth(far);
    float cover = (1.0 - smoothstep(0.92 - line, 0.92 + line, far)) * light;
    shown = vec4(vec3(1.0, 0.95, 0.82) * cover, cover);
  }`;

function paperStars() {
  const random = seededRandom(1845);
  const [spots, sizes] = [[], []];
  for (let i = 0; i < 620; i++) {
    const [turn, up] = [random() * 2 * Math.PI, random() * 2 - 1];
    const flat = Math.sqrt(1 - up * up);
    spots.push(Math.cos(turn) * flat, up, Math.sin(turn) * flat);
    sizes.push(5 + 9 * random() ** 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  geometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
  return geometry;
}

export function createSky(view) {
  const colors = { rings: { value: RINGS.map(() => new THREE.Vector3()) }, disc: { value: new THREE.Vector3() } };
  const numbers = { deep: { value: 0 }, moonShare: { value: 0 } };
  const pass = createPass(SKY, { ...view.uniforms, ...colors, ...numbers });
  const stars = createNightStars();

  const over = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
  const scene = (part) => {
    part.frustumCulled = false;
    const own = new THREE.Scene();
    own.add(part);
    return own;
  };
  const geometry = square();
  const disc = (fragment, way, wide) => {
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: PRECISE + DISC_VERTEX, fragmentShader: PRECISE + fragment,
      uniforms: { ...view.uniforms, ...colors, way, wide: { value: wide }, seen: { value: 1 } }, ...over,
    });
    return { scene: scene(new THREE.Mesh(geometry, material)), material, seen: material.uniforms.seen };
  };
  const sun = disc(SUN_DISC, view.uniforms.sunWay, SUN * 1.6);
  const moon = disc(MOON_DISC, view.uniforms.moonWay, MOON * 1.6);
  const cut = { geometry: paperStars(), light: { value: 0 }, pixels: { value: 1 } };
  const cutMaterial = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PRECISE + STAR_VERTEX, fragmentShader: PRECISE + STAR, uniforms: { light: cut.light, pixels: cut.pixels }, ...over });
  const cutScene = scene(new THREE.Points(cut.geometry, cutMaterial));
  const above = (along) => THREE.MathUtils.smoothstep(Math.min(along, 1 - along), -0.05, -0.012);

  return {
    SUN,
    resize(aspect, ratio) {
      stars.resize(aspect, ratio);
      cut.pixels.value = ratio;
    },
    set({ look, along, up }, minute, seenFrom) {
      RINGS.forEach((name, i) => colors.rings.value[i].set(...look[name]));
      colors.disc.value.set(...look.disc);
      numbers.deep.value = look.deep;
      numbers.moonShare.value = 1 - THREE.MathUtils.smoothstep(up, -13, -7);
      sun.seen.value = above(along.sun);
      moon.seen.value = above(along.moon) * Math.min(1, look.stars * 1.6);
      stars.set(look.stars * 0.8, minute, seenFrom);
      cut.light.value = look.stars * 0.9;
    },
    draw(renderer, camera) {
      pass.draw(renderer, null);
      if (stars.scene.visible) {
        renderer.render(stars.scene, camera);
        renderer.render(cutScene, camera);
      }
      if (moon.seen.value > 0) renderer.render(moon.scene, camera);
      if (sun.seen.value > 0) renderer.render(sun.scene, camera);
    },
    drawOver() {},
    dispose() {
      for (const thing of [pass, stars, geometry, sun.material, moon.material, cut.geometry, cutMaterial]) thing.dispose();
    },
  };
}
