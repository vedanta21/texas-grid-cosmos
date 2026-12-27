// Draws the clouds. For each spot on the screen it walks along the line of sight through the
// three layers and adds up the light that the cloud there sends to the camera. That's done in a
// smaller picture. Another pass smooths it to the size of the page, and a last one lays it over the land.

import * as THREE from 'three';
import { CLOUD_SHAPES } from './cloud-shapes.glsl.js';
import { createPass, picture } from './pass.js';
import { CLOUDS, DETAIL } from './settings.js';
import { FINISH, SUNLIGHT, SUN_SHADE } from './shared.glsl.js';

const MARCH = /* glsl */ `
  in vec2 at;
  out vec4 cloud; // light, and how much of the land it hides
  ${CLOUD_SHAPES}
  ${SUN_SHADE}
  ${SUNLIGHT}
  uniform vec3 eye, ahead, across, upward; // where the camera is, and where the screen's middle, right and top point
  uniform vec3 shadowSun, night;
  uniform float steps;  // 1 is full detail
  uniform float pixel;  // how wide one spot of this picture is, at a distance of 1
  uniform float byNight;

  // How strongly cloud sends light on in a direction. toward is 1 straight into the sun.
  float lobe(float toward, float g) { float a = 1.0 + g * g - 2.0 * g * toward; return (1.0 - g * g) / (a * sqrt(a)); }

  // Sixteen even levels in every 4 by 4 spots, with the biggest differences between direct neighbours.
  // That's the pattern the smoothing pass removes best.
  float halves(vec2 spot) { spot = floor(spot); return fract(spot.x * 0.5 + spot.y * spot.y * 0.75); }
  float speckle(vec2 spot) { return halves(spot * 0.5) * 0.25 + halves(spot) + 0.03125; }

  void main() {
    vec2 screen = at * 2.0 - 1.0;
    vec3 way = normalize(ahead + across * screen.x + upward * screen.y);
    float toward = dot(way, shadowSun);
    // Three parts: straight through once, scattered a few times, and scattered so often that it glows evenly
    float silver = 0.22 * lobe(toward, 0.78) + 0.66 * lobe(toward, -0.12);
    // At noon the light falls straight down, and heaps would lose their shape. So small bumps are lit
    // as if the sun were never higher than 48 degrees, still from its true side.
    vec3 slant = shadowSun;
    if (slant.y > 0.75) slant = vec3(normalize(slant.xz) * 0.6614, 0.75).xzy;
    float late = speckle(gl_FragCoord.xy); // each spot starts a little later or earlier, which hides the steps

    // The sides of the box that all clouds are in
    vec3 slow = 1.0 / (abs(way) + 1e-5) * sign(way + 1e-9);
    vec2 a = (-REACH * 0.93 - eye.xz) * slow.xz, b = (REACH * 0.93 - eye.xz) * slow.xz;
    float enter = max(max(min(a.x, b.x), min(a.y, b.y)), 0.02);
    float leave = min(max(a.x, b.x), max(a.y, b.y));

    vec3 light = vec3(0.0);
    float clear = 1.0;
    for (int turn = 0; turn < 3 && clear > 0.025; turn++) {
      int layer = way.y < 0.0 ? 2 - turn : turn; // the nearest first
      float bottom = layer == 0 ? LOW : layer == 1 ? MID : HIGH;
      float thick = layer == 0 ? LOW_THICK : layer == 1 ? MID_THICK : HIGH_THICK;
      float dense = layer == 0 ? LOW_DENSE : layer == 1 ? MID_DENSE : HIGH_DENSE;
      float t0 = (bottom - eye.y) * slow.y, t1 = (bottom + thick - eye.y) * slow.y;
      float from = max(min(t0, t1), enter), to = min(max(t0, t1), leave);
      if (to <= from) continue;

      // The noise tells about how far off the next cloud is. So take long steps through clear air
      // and short ones inside, and longer ones far away, where nobody can tell.
      float finest = layer == 0 ? 0.024 : layer == 1 ? 0.03 : 0.035;
      float most = layer == 0 ? 110.0 : 60.0;

      vec3 middle = eye + way * min((from + to) * 0.5, from + 2.0);
      float up = sunUp(middle.xz);
      float higher = layer == 0 ? 0.022 : layer == 1 ? 0.04 : 0.056; // up here the sun sets later
      vec3 sun = sunColor(up + higher) + night;
      vec3 sky = skyColor(up + higher * 0.5) + night * 0.35;
      float glow = (1.0 - byNight) * (1.0 - smoothstep(0.0, 0.2, up)); // a low sun also lights clouds from below

      if (layer > 0) dense *= clamp(abs(way.y) * 3.0, layer == 1 ? 0.4 : 0.2, 1.0); // a veil stays a veil, even seen from its side
      // Clouds right in front of the camera would only fog the view, so they thin out there
      vec2 lens = layer == 0 ? vec2(0.12, 0.7) : layer == 1 ? vec2(0.5, 2.0) : vec2(1.0, 4.5);
      float t = from;
      float size = 0.0;   // of the step that led here
      float roomBefore = -1.6, restBefore = 0.0, upBefore = 0.0; // the cloud at its start
      for (float i = 0.0; i < most; i++) {
        float least = max(finest, t * pixel * 1.6) / steps * (1.0 + i * 0.022);
        if (i == 0.0) t += least * late;
        vec3 p = eye + way * t;
        float blur = log2(max(t * pixel, least * 0.3) * 55.0);
        float amount = layer == 0 ? lowCloud(p, blur, 1.0) : layer == 1 ? midCloud(p, blur) : highCloud(p, blur);
        float room = roomCloud, rest = amount > 0.0 ? restCloud : 0.0, upHere = upCloud;
        float met = 0.0; // cloud along the last step
        float back = 0.5; // the middle of that cloud, as a share of the step back from here
        if (room > 0.0 || roomBefore > 0.0) {
          met = size * thickBetween(roomBefore, room) * (room <= 0.0 ? restBefore : roomBefore <= 0.0 ? rest : 0.5 * (rest + restBefore)) * smoothstep(lens.x, lens.y, t);
          if (roomBefore <= 0.0) back = 0.5 * room / (room - roomBefore);
          else if (room <= 0.0) back = 1.0 - 0.5 * roomBefore / (roomBefore - room);
        }
        float next = min(max(least * (0.75 + 0.5 * fract(late + i * 0.618)), -room * WAY), to - t);
        p -= way * size * back;
        upHere = mix(upHere, upBefore, back);
        roomBefore = room; restBefore = rest; upBefore = upCloud;
        size = next;
        t += next;
        if (met <= 0.00005) {
          if (next <= 0.0001) break;
          continue;
        }

        float high = (p.y - bottom) / thick;
        vec4 shade = shadeAt(p);
        float down = (1.0 - high) * 3.0;
        float hidden = layer == 2 ? 0.0 : layer == 1 ? shade.r * (1.0 - clamp(upHere, 0.0, 1.0))
          : down < 1.0 ? mix(shade.r, shade.g, down) : down < 2.0 ? mix(shade.g, shade.b, down - 1.0) : mix(shade.b, shade.a, down - 2.0);
        // The map of shade is too coarse for the small bumps, so look a short way toward the sun too
        if (layer == 0) hidden = hidden * 0.8 + lowCloud(p + slant * 0.045, blur, 1.0) * LOW_DENSE * 0.075;
        else if (layer == 1) hidden = hidden * 0.8 + midCloud(p + slant * 0.04, blur) * MID_DENSE * 0.1;
        float direct = silver * exp(-hidden) + 0.24 * exp(-hidden * 0.34) + 0.07 * exp(-hidden * 0.08);
        // Folds between the heaps see less of the sky, and less of the light that other heaps send on
        float open = layer == 0 ? mix(0.12, 1.0, smoothstep(0.1, 0.85, upHere)) : 0.8;
        direct *= mix(0.32, 1.0, open);
        vec3 sent = sun * (direct + glow * 0.35 * (1.0 - high) * (1.0 - high)) + sky * mix(0.4, 0.72, open); // the shade is lit by the sky alone, so it's cool

        float through = exp(-met * dense);
        light += clear * (1.0 - through) * sent;
        clear *= through;
        if (clear < 0.025 || next <= 0.0001) break; // what's behind hardly shows any more
      }
    }
    // Where the walk stopped early, count the little that was left as more of the same cloud
    float all = 1.0 - smoothstep(0.025, 0.05, clear);
    light *= mix(1.0, 1.0 / max(0.5, 1.0 - clear), all);
    clear *= 1.0 - all;
    cloud = vec4(light * BRIGHT, 1.0 - clear);
  }`;

const SMOOTH = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform sampler2D small;
  uniform vec2 used; // the share of the small picture that's in use
  ${FINISH}
  // A soft curve through 4 by 4 spots, which also smooths away the grain of late
  vec4 softly(vec2 place) {
    vec2 size = vec2(textureSize(small, 0));
    vec2 spot = place * used * size - 0.5;
    vec2 f = fract(spot);
    spot -= f;
    vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w3 = f * f * f / 6.0;
    vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w2 = 1.0 - w0 - w1 - w3;
    vec2 near = w0 + w1, far = w2 + w3;
    vec2 a = (spot - 0.5 + w1 / near) / size, b = (spot + 1.5 + w3 / far) / size;
    vec2 most = used - 0.5 / size;
    a = min(a, most); b = min(b, most);
    return (texture(small, a) * near.x + texture(small, vec2(b.x, a.y)) * far.x) * near.y
      + (texture(small, vec2(a.x, b.y)) * near.x + texture(small, b) * far.x) * far.y;
  }
  void main() {
    vec4 cloud = softly(at);
    // Some grain is left where cloud is thin. The mean of four spots around has none, so take that
    // wherever the two are close. At an edge they aren't, and it stays sharp.
    vec2 side = 1.0 / (used * vec2(textureSize(small, 0)));
    vec4 around = 0.25 * (softly(at + side) + softly(at - side) + softly(at + side * vec2(1.0, -1.0)) + softly(at + side * vec2(-1.0, 1.0)));
    vec4 off = abs(around - cloud);
    cloud = mix(around, cloud, smoothstep(0.012, 0.055, max(off.a, max(off.r, max(off.g, off.b)))));
    // finish() works on the light of a whole spot, so undo the thinning first
    shown = vec4(dithered(finish(cloud.rgb / max(cloud.a, 0.0001)), gl_FragCoord.xy) * cloud.a, cloud.a);
  }`;

const OVER = /* glsl */ `
  in vec2 at;
  out vec4 shown;
  uniform sampler2D smoothed;
  void main() {
    shown = texture(smoothed, at);
    if (shown.a < 0.004) discard;
  }`;

const BYTES = { type: THREE.UnsignedByteType };

export function createClouds(weather, light) {
  let small = picture([4, 4]);
  const eye = {
    eye: { value: new THREE.Vector3() }, ahead: { value: new THREE.Vector3() }, across: { value: new THREE.Vector3() }, upward: { value: new THREE.Vector3() },
    steps: { value: 1 }, pixel: { value: 0.001 },
  };
  const march = createPass(MARCH, { ...weather.uniforms, ...light.uniforms, ...eye }, { defines: { BRIGHT: CLOUDS.bright } });
  const up = { small: { value: null }, used: { value: new THREE.Vector2(1, 1) } };
  const smooth = createPass(SMOOTH, up);
  let smoothed = picture([4, 4], BYTES);
  const last = { smoothed: { value: null } };
  const over = createPass(OVER, last, {
    transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  let page = [1, 1];
  let scale = 1;
  let detail = 1;
  let near = 0; // 1 when the camera is right at the clouds

  // The picture is made for the finest detail, and less detail uses only a corner of it. So a
  // change of detail never has to wait for new memory.
  function setSize() {
    const { least, most, mostPixels, closeUp } = DETAIL;
    const wanted = (least.scale + (most.scale - least.scale) * detail) * (1 - near * (1 - closeUp.share));
    scale = Math.min(wanted, Math.sqrt(mostPixels / (page[0] * page[1])) * (wanted / most.scale));
    eye.steps.value = least.steps + (most.steps - least.steps) * detail;
    const size = [Math.ceil(page[0] * scale), Math.ceil(page[1] * scale)];
    small.viewport.set(0, 0, ...size);
    small.scissor.set(0, 0, ...size);
    small.scissorTest = true;
    up.used.value.set(size[0] / small.width, size[1] / small.height);
  }

  return {
    passes: [march, smooth, over],
    setDetail(value) {
      detail = value;
      setSize();
    },
    resize(width, height, wanted) {
      page = [width, height];
      const largest = Math.min(DETAIL.most.scale, Math.sqrt(DETAIL.mostPixels / (width * height)));
      small.dispose();
      small = picture([Math.ceil(width * largest) + 1, Math.ceil(height * largest) + 1]);
      up.small.value = small.texture;
      smoothed.dispose();
      smoothed = picture([width, height], BYTES);
      last.smoothed.value = smoothed.texture;
      detail = wanted;
      setSize();
    },
    look(camera, distance) {
      near = 1 - THREE.MathUtils.smoothstep(distance, ...DETAIL.closeUp.between);
      setSize();
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const [x, y, z] = [eye.across.value, eye.upward.value, eye.ahead.value];
      camera.matrixWorld.extractBasis(x, y, z);
      eye.eye.value.setFromMatrixPosition(camera.matrixWorld);
      x.multiplyScalar(half * camera.aspect);
      y.multiplyScalar(half);
      z.negate();
      eye.pixel.value = (2 * half) / (page[1] * scale);
    },
    march(renderer) {
      march.draw(renderer, small);
      return small;
    },
    smooth(renderer) {
      smooth.draw(renderer, smoothed);
      return smoothed;
    },
    putOver: (renderer) => over.draw(renderer, null),
    dispose() {
      for (const thing of [small, smoothed, march, smooth, over]) thing.dispose();
    },
  };
}
