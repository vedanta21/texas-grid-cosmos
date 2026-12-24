// The soft parts of the sky: the darkness, the galactic band and the nebula.
//
// They change slowly and have no sharp edges, so they're painted small and then
// stretched over the screen. That costs a small fraction of the work.

import * as THREE from 'three';
import { color, number, numbers } from './look.js';

// Places on the screen are measured in screen heights from its middle, so the
// sky looks the same on a wide laptop and a tall phone.
const NOISE = /* glsl */ `
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  // Smooth random hills between random points on a grid.
  float noise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x),
      mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), f.x), f.y);
  }
  // Layers of noise, each half as strong and twice as fine as the one before.
  float layers(vec2 p) {
    float sum = 0.0, strength = 0.5;
    for (int i = 0; i < 5; i++) {
      sum += strength * noise(p);
      p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 19.1;
      strength *= 0.5;
    }
    return sum / 0.97;
  }
`;

const paint = /* glsl */ `
  uniform vec2 size;
  uniform float aspect;
  uniform vec2 shift;      // how far the view has moved
  uniform float time;
  uniform float folds;
  uniform float cloudLight;
  uniform float bandLight;
  uniform float crimson;   // 0 is an emerald sky, 1 a crimson one
  uniform float storm;     // how much brighter a fully crimson sky is
  uniform float spread;    // the opening grows this from 0 to 1
  uniform vec3 breath;     // extra light: emerald, crimson, how much
  uniform vec4 place;      // across, up, reach, hollow
  uniform vec3 clear;      // the lit direction, and where the dark side for words ends
  uniform vec3 emerald[3]; // deep, body, light
  uniform vec3 crimsons[3];
  ${NOISE}

  // From nothing, through the deep color and the body color, to the light one.
  vec3 ramp(vec3 deep, vec3 body, vec3 light, float x) {
    vec3 c = deep * smoothstep(0.0, 0.34, x);
    c = mix(c, body, smoothstep(0.20, 0.80, x));
    return mix(c, light, smoothstep(0.70, 1.35, x) * 0.9);
  }

  // How thick the cloud is here. Bending the place we look at by noise, twice,
  // folds it into wisps.
  float thickness(vec2 at, float slow, out vec2 bend, out vec2 fold) {
    bend = vec2(layers(at + vec2(slow, 0.0)), layers(at + vec2(5.2, 1.3 - slow))) - 0.5;
    fold = vec2(layers(at * 1.7 + bend * 3.4 + vec2(1.7, 9.2 + slow)), layers(at * 1.7 + bend * 3.4 + vec2(8.3 - slow, 2.8))) - 0.5;
    return layers(at * 1.5 + fold * 2.6 + bend * 0.8 + 4.0);
  }

  void main() {
    vec2 p = (gl_FragCoord.xy / size - 0.5) * vec2(aspect, 1.0) * MARGIN;
    vec2 at = (p + shift * SLIDE) * 1.3 * folds;
    float slow = time * 0.006;
    vec2 from = p - place.xy;
    float distance = length(from * vec2(0.8, 1.0));

    vec2 bend, fold, unused1, unused2;
    float here = thickness(at, slow, bend, fold);
    // Light comes from the middle. If the cloud is thinner on that side, this is an
    // edge the light falls on. If it's thicker, this is in shadow.
    vec2 toLight = -from / (distance + 0.05);
    float nearer = thickness(at + toLight * 0.055, slow, unused1, unused2);
    float lit = clamp((here - nearer) * 6.5 + 0.16, 0.0, 1.0);

    // Strands as fine as hair. This number stays the same along each fold, so noise
    // made from it alone runs along the folds, like the lines of an engraving.
    float sheet = layers(at * 1.6 + fold * 2.3 + bend) * 34.0;
    float blur = fwidth(sheet);
    float strands = 0.0;
    for (int i = 0; i < 4; i++) {
      float finer = pow(2.1, float(i));
      float seen = 1.0 - smoothstep(0.18, 0.5, blur * finer); // too fine for the pixels: use the average
      strands += mix(0.5, noise(vec2(sheet * finer, float(i) * 9.0 + at.x * 0.8)), seen) * (0.42 - 0.07 * float(i));
    }
    strands = pow(strands, 1.7);

    // Only a few rich places, around a dark middle.
    float reach = place.z * mix(0.25, 1.0, spread) * (1.0 + 0.45 * crimson * crimson); // a storm fills the sky
    float around = exp(-pow(distance / reach, 2.4) * 1.5);
    float hollow = 1.0 - 0.9 * exp(-pow(distance / place.w, 2.6));
    float cloud = smoothstep(0.36, 0.76, here);
    float amount = cloud * (0.20 + lit * 1.75) * (0.20 + 1.55 * strands);
    amount *= around * hollow * cloudLight * spread * (1.0 + storm * crimson * crimson);
    amount *= smoothstep(0.0, 0.34, dot(p, clear.xy) - clear.z);
    amount *= 1.0 - smoothstep(0.35, 0.47, p.y); // dark behind the menu, at the top

    // Crimson rolls in from the north, the way cold fronts reach Texas. Where it
    // would touch the emerald, it stays dark.
    float south = 0.5 - 0.42 * from.y / place.z + (layers(at * 0.9 + fold * 0.8 + 31.0) - 0.5) * 1.1;
    float line = mix(-0.35, 1.35, crimson);
    float isCrimson = step(south, line);
    amount *= smoothstep(0.0, 0.09, abs(south - line));

    vec3 light = mix(
      ramp(emerald[0], emerald[1], emerald[2], amount),
      ramp(crimsons[0], crimsons[1], crimsons[2], amount), isCrimson);
    // A breath lights the whole sky a little, and the nebula slightly more. It never
    // gets so bright that words over it are hard to read.
    float swell = breath.z * (0.30 * exp(-0.9 * distance * distance) + around * cloud * (0.25 + 0.35 * lit));
    light += (breath.x * emerald[1] + breath.y * crimsons[1]) * swell;

    // The galactic band: a diagonal river of star dust with dark lanes in it. It
    // runs from the bottom middle to the top right, clear of the words on the left.
    vec2 q = p + shift * 0.25 - vec2(0.36, 0.0);
    float river = dot(q, normalize(vec2(-1.15, 1.0))) + (layers(q * 1.8 + 11.0) - 0.5) * 0.22;
    float glow = exp(-river * river / 0.016);
    float lanes = smoothstep(0.42, 0.58, layers(q * vec2(5.0, 3.2) + 40.0));
    float dust = 0.35 + 0.65 * layers(q * 9.0 + 70.0);
    light += vec3(0.050, 0.046, 0.045) * glow * dust * (1.0 - 0.92 * lanes) * bandLight;

    // The darkness itself, with a barely visible change of shade.
    vec3 dark = vec3(0.012, 0.012, 0.020) * (0.6 + 0.8 * layers(p * 0.9 + 90.0));
    gl_FragColor = vec4(dark + light, 1.0);
  }
`;

// The picture reaches a little past the screen's edges. When the view slides, the
// same picture slides with it, so it only needs repainting now and then.
const MARGIN = 1.08;
const SLIDE = 0.45; // how much of the view's movement the nebula follows

const wholeScreen = /* glsl */ `
  varying vec2 spot;
  void main() {
    spot = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }`;

export function createClouds(scene, time) {
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const uniforms = {
    size: { value: new THREE.Vector2() },
    aspect: { value: 1 },
    shift: { value: new THREE.Vector2() },
    time,
    folds: { value: number('--sky-folds') },
    cloudLight: { value: 0 },
    bandLight: { value: 0 },
    crimson: { value: 0 },
    spread: { value: 1 },
    breath: { value: new THREE.Vector3() },
    storm: { value: 0 },
    place: { value: new THREE.Vector4() },
    clear: { value: new THREE.Vector3(0, 0, -1) },
    emerald: { value: ['--emerald-deep', '--emerald', '--emerald-light'].map((name) => new THREE.Vector3(...color(name))) },
    crimsons: { value: ['--crimson-deep', '--crimson', '--crimson-light'].map((name) => new THREE.Vector3(...color(name))) },
  };
  const corners = new THREE.PlaneGeometry(2, 2);
  const canvas = new THREE.Scene();
  const lens = new THREE.Camera();
  const brush = new THREE.Mesh(corners, new THREE.ShaderMaterial({ vertexShader: wholeScreen, fragmentShader: paint, uniforms, defines: { MARGIN, SLIDE }, depthTest: false }));
  brush.frustumCulled = false;
  canvas.add(brush);

  const backdrop = new THREE.Mesh(
    corners,
    new THREE.ShaderMaterial({
      vertexShader: wholeScreen,
      fragmentShader: /* glsl */ `
        uniform sampler2D picture;
        uniform vec2 slid;
        varying vec2 spot;
        void main() {
          // A little grain hides the steps between nearly equal dark shades.
          float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          gl_FragColor = vec4(texture2D(picture, 0.5 + (spot - 0.5 + slid) / MARGIN).rgb + grain / 200.0, 1.0);
        }`,
      uniforms: { picture: { value: picture.texture }, slid: { value: new THREE.Vector2() } },
      defines: { MARGIN },
      depthTest: false,
      depthWrite: false,
    }),
  );
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -20;
  scene.add(backdrop);

  const { slid } = backdrop.material.uniforms;
  let blank = true; // a picture of a new size starts out empty
  return {
    uniforms,

    resize(width, height, rows) {
      const short = Math.min(rows, height * 1.5) * MARGIN;
      picture.setSize(Math.round((short * width) / height), Math.round(short));
      uniforms.size.value.set(picture.width, picture.height);
      uniforms.aspect.value = width / height;
      blank = true;
    },

    paint(renderer, shift) {
      uniforms.shift.value.copy(shift);
      renderer.setRenderTarget(picture);
      renderer.render(canvas, lens);
      renderer.setRenderTarget(null);
      blank = false;
    },

    // Slide the last painting along with the view. Says when a new one is needed,
    // because there isn't one yet or it has gone too far.
    follow(shift) {
      slid.value.copy(shift).sub(uniforms.shift.value).multiplyScalar(SLIDE);
      slid.value.x /= uniforms.aspect.value;
      return blank || slid.value.length() > (MARGIN - 1) / 4;
    },
  };
}
