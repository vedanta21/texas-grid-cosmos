// Shader code that every drawing of the miniature ends with.

export const FINISH = /* glsl */ `
  // From amounts of light to the numbers a screen wants. Up to 0.8 a color stays exactly as chosen.
  // Brighter than that it eases toward white, instead of being cut off.
  vec3 finish(vec3 color) {
    float most = max(color.r, max(color.g, color.b));
    if (most > 0.8) {
      float eased = 0.8 + 0.2 * (1.0 - exp(-(most - 0.8) / 0.2));
      color *= eased / most;
      color = mix(color, vec3(eased), 0.35 * (1.0 - exp(-(most - 0.8) * 0.8)));
    }
    return mix(color * 12.92, 1.055 * pow(max(color, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  }
  // A little grain, far too fine to see, so that slow changes of color show no steps
  vec3 grained(vec3 shown) { return shown + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; }
`;

export const NOISE = /* glsl */ `
  float random(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float bumps(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(random(cell), random(cell + vec2(1, 0)), f.x), mix(random(cell + vec2(0, 1)), random(cell + vec2(1, 1)), f.x), f.y);
  }
  float layers(vec2 p) { return 0.55 * bumps(p) + 0.28 * bumps(p * 2.07 + 7.3) + 0.17 * bumps(p * 4.3 + 19.1); }
`;
