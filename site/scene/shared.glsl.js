// Pieces of shader code that more than one part of the scene uses.

import { CLOUDS, EXPOSURE, REACH } from './settings.js';

const float = (value) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

// From a spot on the land to a place on the weather's maps, from 0 to 1
export const PLACES = /* glsl */ `
  const vec2 REACH = vec2(${REACH.map(float)});
  vec2 onMap(vec2 spot) { return spot / (2.0 * REACH) + 0.5; }
  vec2 onLand(vec2 at) { return (at - 0.5) * 2.0 * REACH; }
`;

export const LAYERS = /* glsl */ `
  const float LOW = ${float(CLOUDS.low.base)}, LOW_THICK = ${float(CLOUDS.low.thick)}, LOW_DENSE = ${float(CLOUDS.low.dense)};
  const float MID = ${float(CLOUDS.mid.base)}, MID_THICK = ${float(CLOUDS.mid.thick)}, MID_DENSE = ${float(CLOUDS.mid.dense)};
  const float HIGH = ${float(CLOUDS.high.base)}, HIGH_THICK = ${float(CLOUDS.high.thick)}, HIGH_DENSE = ${float(CLOUDS.high.dense)};
  const float TILE = ${float(CLOUDS.tile)};
  const float SHADE_LEVEL = ${float(CLOUDS.low.base + 0.1)}; // see SUN_SHADE
`;

// A smooth curve through a grid of numbers. It goes exactly through every number, and never
// above or below the four around it, so a clear place stays clear.
export const SMOOTH_GRID = /* glsl */ `
  vec4 weights(float t) {
    return vec4(((-0.5 * t + 1.0) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1.0, ((-1.5 * t + 2.0) * t + 0.5) * t, (0.5 * t - 0.5) * t * t);
  }
  vec4 smoothGrid(sampler2D grid, vec2 place) {
    ivec2 most = textureSize(grid, 0) - 1;
    ivec2 cell = ivec2(floor(place));
    vec2 f = place - floor(place);
    vec4 across = weights(f.x), up = weights(f.y);
    vec4 sum = vec4(0.0), least = vec4(1e9), highest = vec4(-1e9);
    for (int j = 0; j < 4; j++) {
      vec4 row = vec4(0.0);
      for (int i = 0; i < 4; i++) {
        vec4 value = texelFetch(grid, clamp(cell + ivec2(i - 1, j - 1), ivec2(0), most), 0);
        row += value * across[i];
        if (i > 0 && i < 3 && j > 0 && j < 3) { least = min(least, value); highest = max(highest, value); }
      }
      sum += row * up[j];
    }
    return clamp(sum, least, highest);
  }
`;

// The light at a spot. The Earth is round, so the sun stands higher in East Texas in the evening
// than in the west: by a degree for each map unit. Up high, the sun sets later.
export const SUNLIGHT = /* glsl */ `
  uniform sampler2D lightTable;
  uniform vec3 trueSun;
  float sunUp(vec2 spot) { return dot(trueSun, normalize(vec3(spot.x * 0.0174533, 1.0, spot.y * 0.0174533))); }
  float inTable(float up) { return (up + 0.35) / 1.35; } // see createLight
  vec3 sunColor(float up) { return texture(lightTable, vec2(inTable(up), 0.25)).rgb; }
  vec3 skyColor(float up) { return texture(lightTable, vec2(inTable(up), 0.75)).rgb; }
`;

// How much cloud there is between a point and the sun. The map holds the amount at four heights,
// laid out along the sun's rays: under the middle clouds, two thirds and one third up the low ones,
// and on the land. Needs PLACES and LAYERS.
export const SUN_SHADE = /* glsl */ `
  uniform sampler2D shadeMap;
  uniform vec2 sunLean; // how far a ray goes sideways for each unit it comes down
  vec4 shadeAt(vec3 p) { return texture(shadeMap, onMap(p.xz - sunLean * (p.y - SHADE_LEVEL))); }
`;

// Film-like brightness: bright parts roll off gently, dark ones keep their color. A little grain,
// far too fine to see, keeps slow gradients in the dark from showing steps.
export const FINISH = /* glsl */ `
  vec3 finish(vec3 light) {
    light *= ${float(EXPOSURE)};
    light = clamp(light * (2.51 * light + 0.03) / (light * (2.43 * light + 0.59) + 0.14), 0.0, 1.0);
    return pow(light, vec3(1.0 / 2.2));
  }
  float speckle(vec2 pixel) { return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))); }
  vec3 dithered(vec3 shown, vec2 pixel) { return shown + (speckle(pixel) - 0.5) / 255.0; }
`;
