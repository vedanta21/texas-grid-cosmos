// Where there is cloud. The recorded cover decides how much of the sky fills up, and the noise
// decides the shape. Each function gives 0 for clear air and up to 1 inside a cloud.

import { LAYERS, PLACES } from './shared.glsl.js';

export const CLOUD_SHAPES = /* glsl */ `
  uniform sampler2D coverMap, movedMap;
  uniform sampler3D shapes;
  uniform vec4 phase;
  uniform vec3 shiftA, shiftB;
  uniform float risen;
  ${PLACES}
  ${LAYERS}

  // The two sets of shapes, each where the wind has carried it. Mixing two evens them out toward
  // the middle, so phase.y stretches the mix again. Otherwise there would be fewer clouds halfway.
  // turned gives the shapes a direction of their own.
  vec3 turnedBy(vec2 way, vec2 spot, float height) { return vec3(spot.x * way.x - spot.y * way.y, height, spot.x * way.y + spot.y * way.x); }
  vec4 drifting(vec3 p, vec3 size, float blur, vec2 turned) {
    vec4 moved = textureLod(movedMap, onMap(p.xz), 0.0);
    vec4 mixed = vec4(0.0);
    if (phase.x < 0.999) mixed += (1.0 - phase.x) * textureLod(shapes, turnedBy(turned, p.xz - moved.xy, p.y + risen) / size + shiftA, blur);
    if (phase.x > 0.001) mixed += phase.x * textureLod(shapes, turnedBy(turned, p.xz - moved.zw, p.y + risen) / size + shiftB, blur);
    return clamp((mixed - 0.5) * phase.y + 0.5, 0.0, 1.0);
  }
  // How much of the noise to fill, so that the clouds cover the recorded share of the sky. Their
  // round tops and rough edges take some away, and lift makes up for it. It was measured layer by layer.
  // A few percent of cover is a clear sky with a wisp somewhere, so don't scatter crumbs all over it.
  float filled(float cover, float lift) { return (lift + 0.88 * cover) * smoothstep(0.01, 0.12, cover); }
  float roomCloud; // how far inside a cloud the last point was, in the noise's own measure. Below 0 is clear air
  const float WAY = 0.13; // a change of 1 in that measure takes at least this far
  // Outside of a layer's height, or of a cloud's own: room is how far up or down it still is
  bool beyond(float up, float thick) {
    if (up > 0.0 && up < 1.0) return false;
    roomCloud = -max(-up, up - 1.0) * thick / WAY;
    return true;
  }
  float wallCloud = 1.0; // in the same measure, how far in it's still thinner than in the middle
  float restCloud = 1.0; // what else makes it thinner at that point
  float upCloud; // how far up the cloud the last point was: 0 at its underside, 1 at the highest top

  // Heaps with a flat underside and a round top. Where it rains they tower up.
  float lowCloud(vec3 p, float blur, float fine) {
    roomCloud = -1.6;
    vec4 cover = textureLod(coverMap, onMap(p.xz), 0.0);
    float much = filled(cover.x, 0.2);
    float tall = mix(0.5, 1.0, smoothstep(0.05, 0.6, cover.w));
    float up = (p.y - LOW) / (LOW_THICK * tall);
    upCloud = up;
    if (much <= 0.0 || beyond(up, LOW_THICK * tall)) return 0.0;
    vec4 shape = drifting(p, vec3(TILE, TILE * 0.8, TILE), blur, vec2(1.0, 0.0));
    float room = shape.r - (1.0 - much) - (0.25 + 0.7 * much) * pow(up, 1.7) - 0.25 * (1.0 - smoothstep(0.0, 0.14, up)) * max(0.0, 1.0 - much);
    // Roughen the edges, and from close by with finer bumps too
    if (room > -0.05 && room < 0.5) {
      float edge = 1.0 - smoothstep(0.0, 0.5, room);
      room -= (1.0 - shape.a) * 0.2 * edge;
      float near = clamp(-0.45 * blur, 0.0, 1.0) * fine;
      if (near > 0.0) room += (textureLod(shapes, (p + vec3(0.0, risen * 3.0, 0.0)) * (3.1 / TILE) + shape.gbr * 0.04, blur + 1.6).a - 0.5) * 0.34 * near * edge;
    }
    roomCloud = room;
    wallCloud = mix(0.16, 0.09, clamp(-0.4 * blur, 0.0, 1.0));
    restCloud = 1.0;
    return smoothstep(0.0, wallCloud, room);
  }
  // The middle layer rises and sinks a little from place to place, or it would look like a ruler
  // from the side. So its clouds only fill half of its height.
  float midBase(vec2 spot) {
    float swell = 0.5 + 0.25 * (sin(spot.x * 1.3 + spot.y * 0.6) + sin(spot.y * 1.9 - spot.x * 0.7 + 1.0));
    return MID + MID_THICK * 0.5 * swell;
  }
  float midCloud(vec3 p, float blur) {
    roomCloud = -1.6;
    float much = filled(textureLod(coverMap, onMap(p.xz), 0.0).y, 0.24);
    float up = (p.y - midBase(p.xz)) / (MID_THICK * 0.5);
    upCloud = up;
    if (much <= 0.0 || beyond(up, MID_THICK * 0.5)) return 0.0;
    vec4 shape = drifting(p, vec3(TILE * 0.74, TILE, TILE * 0.62), blur, vec2(0.8, 0.6));
    float room = shape.g - (1.0 - much) - 2.4 * (up - 0.4) * (up - 0.4) * (0.4 + 0.6 * much);
    room -= (1.0 - shape.a) * 0.24;
    roomCloud = room;
    wallCloud = 0.22;
    restCloud = smoothstep(0.0, 0.2, up);
    return smoothstep(0.0, wallCloud, room) * restCloud;
  }
  // Thin streaks, combed out in one direction
  float highCloud(vec3 p, float blur) {
    roomCloud = -1.6;
    float much = filled(textureLod(coverMap, onMap(p.xz), 0.0).z, 0.34);
    float up = (p.y - HIGH) / HIGH_THICK;
    upCloud = up;
    if (much <= 0.0 || beyond(up, HIGH_THICK)) return 0.0;
    p.xz += 0.22 * sin(p.zx * vec2(1.1, 1.7) + vec2(0.0, 2.0)); // so the streaks bend
    vec4 shape = drifting(p, vec3(TILE * 3.3, TILE * 2.0, TILE * 0.8), blur, vec2(0.94, 0.34));
    float room = shape.b - (1.0 - much);
    roomCloud = room;
    // Fine threads in a thin veil
    float threads = smoothstep(0.38, 0.8, shape.a * 0.6 + shape.g * 0.4);
    wallCloud = 0.55;
    restCloud = (0.22 + 1.3 * threads) * (1.0 - abs(up * 2.0 - 1.0));
    return smoothstep(0.0, wallCloud, room) * restCloud;
  }
  // How thick a cloud is on average between two points, from how far inside it each one is. A wall is
  // often thinner than a step. Adding up only the points would hit it here and miss it there, and leave grain.
  float upTo(float room) {
    float x = clamp(room / wallCloud, 0.0, 1.0);
    return wallCloud * x * x * x * (1.0 - 0.5 * x) + max(0.0, room - wallCloud);
  }
  float thickBetween(float a, float b) {
    return abs(b - a) < 0.002 ? smoothstep(0.0, wallCloud, b) : (upTo(b) - upTo(a)) / (b - a);
  }
`;
