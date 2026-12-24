// Small programs that run on the graphics card and decide the color of each
// dot on the screen. Colors here are 0 to 1, and "glow" adds light to whatever
// is behind it.

const NOISE = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 p) {
    vec3 cell = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec2 e = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash(cell + e.xxx), hash(cell + e.yxx), f.x), mix(hash(cell + e.xyx), hash(cell + e.yyx), f.x), f.y),
      mix(mix(hash(cell + e.xxy), hash(cell + e.yxy), f.x), mix(hash(cell + e.xyy), hash(cell + e.yyy), f.x), f.y),
      f.z);
  }
  float cloud(vec3 p) {
    float sum = 0.0, size = 0.5;
    for (int i = 0; i < 6; i++) { sum += noise(p) * size; p = p * 2.03 + 7.1; size *= 0.5; }
    return sum;
  }
`;

// The sky is painted once, when the page loads, then reused as a picture.
export const paintSky = {
  vertex: /* glsl */ `
    varying vec3 direction;
    void main() {
      direction = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragment: /* glsl */ `
    varying vec3 direction;
    uniform vec3 band;
    ${NOISE}
    void main() {
      vec3 d = normalize(direction);
      float drift = cloud(d * 2.2) - 0.5;
      float across = dot(d, band) + drift * 0.34;
      float milky = exp(-across * across / 0.045);
      float dust = smoothstep(0.42, 0.72, cloud(d * 5.5 + 3.0)) * exp(-across * across / 0.012);
      float wisps = cloud(d * 7.0 + 11.0);

      vec3 sky = mix(vec3(0.018, 0.028, 0.082), vec3(0.030, 0.050, 0.135), cloud(d * 1.3 + 5.0));
      sky += milky * wisps * wisps * vec3(0.27, 0.33, 0.66);
      sky += pow(milky, 5.0) * wisps * wisps * vec3(0.44, 0.27, 0.32);
      sky *= 1.0 - dust * 0.75;
      gl_FragColor = vec4(sky, 1.0);
    }`,
};

export const showSky = {
  vertex: /* glsl */ `
    varying vec3 direction;
    void main() {
      direction = position;
      gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
      gl_Position.z = gl_Position.w; // as far away as possible
    }`,
  fragment: /* glsl */ `
    varying vec3 direction;
    uniform samplerCube sky;
    void main() {
      // A little grain hides the steps between nearly equal dark blues.
      float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      gl_FragColor = vec4(textureCube(sky, direction).rgb + grain / 170.0, 1.0);
    }`,
};

export const backgroundStars = {
  vertex: /* glsl */ `
    attribute float size;
    attribute float shine;
    attribute float phase;
    uniform float time;
    uniform float pixelRatio;
    varying float alpha;
    varying float warmth;
    void main() {
      vec4 place = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
      gl_Position = vec4(place.xy, place.w, place.w);
      gl_PointSize = size * pixelRatio;
      alpha = shine * (0.82 + 0.18 * sin(time * (0.4 + fract(phase) * 0.9) + phase));
      warmth = fract(phase * 7.0);
    }`,
  fragment: /* glsl */ `
    varying float alpha;
    varying float warmth;
    void main() {
      float edge = 1.0 - smoothstep(0.1, 0.5, length(gl_PointCoord - 0.5));
      vec3 color = mix(vec3(0.72, 0.81, 1.0), vec3(1.0, 0.93, 0.86), warmth);
      gl_FragColor = vec4(color * alpha * edge, 1.0);
    }`,
};

// Light that each star throws on the ground around it.
const LIGHT_POOLS = /* glsl */ `
  uniform vec2 starPlace[STARS];
  uniform vec3 starColor[STARS];
  uniform float starGlow[STARS];
  vec3 lightAt(vec2 place) {
    vec3 light = vec3(0.0);
    for (int i = 0; i < STARS; i++) {
      vec2 away = place - starPlace[i];
      float reach = 0.35 + 1.1 * starGlow[i];
      light += starColor[i] * starGlow[i] * starGlow[i] * exp(-dot(away, away) / (reach * reach));
    }
    return light;
  }
`;

export const ground = {
  vertex: /* glsl */ `
    varying vec2 place;
    varying vec2 spot;
    void main() {
      place = position.xz;
      spot = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragment: /* glsl */ `
    varying vec2 place;
    varying vec2 spot;
    uniform sampler2D picture; // red is land, green is the glow of the outline
    ${LIGHT_POOLS}
    void main() {
      vec4 here = texture2D(picture, spot);
      float land = here.r, rim = here.g;
      vec3 light = lightAt(place);

      vec3 color = land * vec3(0.022, 0.040, 0.105);
      color += rim * mix(vec3(0.10, 0.22, 0.72), vec3(0.34, 0.62, 1.0), rim) * (0.75 + 0.25 * land);
      color += light * (land * 0.52 + 0.05 * rim);

      for (int i = 0; i < STARS; i++) {
        float ring = abs(length(place - starPlace[i]) - 0.085);
        color += starColor[i] * 0.55 * (1.0 - smoothstep(0.006, 0.018, ring));
      }
      gl_FragColor = vec4(color, land * 0.8);
    }`,
};

export const countyLines = {
  vertex: /* glsl */ `
    varying vec2 place;
    void main() {
      place = position.xz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragment: /* glsl */ `
    varying vec2 place;
    ${LIGHT_POOLS}
    void main() {
      gl_FragColor = vec4(vec3(0.050, 0.085, 0.175) + lightAt(place) * 0.36, 1.0);
    }`,
};

// The beam of light under each star. It always turns to face you.
export const beam = {
  vertex: /* glsl */ `
    uniform float height;
    uniform float width;
    varying float across;
    varying float up;
    void main() {
      vec3 foot = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 point = foot + vec3(0.0, uv.y * height, 0.0);
      vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), cameraPosition - point));
      across = position.x * 2.0;
      up = uv.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(point + side * across * width, 1.0);
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    uniform float glow;
    varying float across;
    varying float up;
    void main() {
      float middle = exp(-across * across * 90.0);
      float halo = exp(-across * across * 7.0) - 0.0009;
      float fade = 0.30 + 0.70 * up * up;
      vec3 light = mix(color, vec3(1.0), 0.45) * middle * 0.85 + color * halo * 0.30 * (0.4 + glow);
      gl_FragColor = vec4(light * fade * (0.55 + glow * 0.6), 1.0);
    }`,
};

// The star itself: a hot middle, a soft halo and five points, for the Lone Star.
export const star = {
  vertex: /* glsl */ `
    uniform float size;
    varying vec2 spot;
    void main() {
      spot = position.xy;
      vec4 middle = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      middle.xy += position.xy * size;
      gl_Position = projectionMatrix * middle;
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    uniform float glow;
    uniform float chosen;
    varying vec2 spot;
    void main() {
      float r = length(spot);
      if (r > 1.0) discard;
      float edge = 1.0 - smoothstep(0.55, 1.0, r);

      float points = 0.0;
      for (int i = 0; i < 5; i++) {
        float angle = 1.5707963 + float(i) * 1.2566371;
        vec2 toward = vec2(cos(angle), sin(angle));
        float along = dot(spot, toward);
        float off = abs(spot.x * toward.y - spot.y * toward.x);
        if (along > 0.0) {
          float taper = max(0.0, 1.0 - along / 0.92);
          points += exp(-off * 58.0 / (taper + 0.04)) * taper * taper;
        }
      }

      float core = exp(-r * r * 210.0);
      float halo = 0.020 / (r * r + 0.020);
      float ring = chosen * (1.0 - smoothstep(0.010, 0.026, abs(r - 0.42)));

      vec3 light = mix(color, vec3(1.0), 0.75) * core * 1.5;
      light += mix(color, vec3(1.0), 0.30) * points * (0.55 + glow * 0.75);
      light += color * halo * (0.35 + glow * 0.95);
      gl_FragColor = vec4(light * edge + ring * vec3(0.85, 0.91, 1.0) * 0.8, 1.0);
    }`,
};

// A line between two stars whose prices have split apart. It's as wide on
// screen however far away it is, and stops just short of each star.
export const gapLine = {
  vertex: /* glsl */ `
    attribute vec3 from;
    attribute vec3 to;
    attribute float glow;
    uniform vec2 screen;
    varying float across;
    varying float along;
    varying float strength;
    void main() {
      vec4 a = projectionMatrix * viewMatrix * vec4(from, 1.0);
      vec4 b = projectionMatrix * viewMatrix * vec4(to, 1.0);
      // If one end is behind the camera, cut the line where it leaves the view.
      if (a.w < 0.1) a = mix(a, b, (0.1 - a.w) / (b.w - a.w));
      if (b.w < 0.1) b = mix(b, a, (0.1 - b.w) / (a.w - b.w));

      vec2 run = (b.xy / b.w - a.xy / a.w) * screen;
      vec2 side = normalize(vec2(-run.y, run.x) + 0.0001);
      along = position.x;
      across = position.y;
      strength = glow;
      gl_Position = mix(a, b, along);
      gl_Position.xy += side * across * (5.0 + 9.0 * glow) * 2.0 / screen * gl_Position.w;
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    varying float across;
    varying float along;
    varying float strength;
    void main() {
      float middle = exp(-across * across * (40.0 + 60.0 * strength));
      float halo = exp(-across * across * 5.0) - 0.0067;
      float ends = smoothstep(0.02, 0.14, along) * smoothstep(0.02, 0.14, 1.0 - along);
      gl_FragColor = vec4(color * (middle * 0.85 + halo * 0.35 * strength) * strength * ends, 1.0);
    }`,
};
