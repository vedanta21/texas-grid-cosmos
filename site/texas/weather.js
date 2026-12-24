// The weather on the land. Forecast sunshine lights up the engraved county lines, and fine
// streaks drift the way the wind is forecast to blow. Stronger wind makes them longer,
// faster and brighter.

import * as THREE from 'three';
import { seededRandom } from '../js/random.js';
import { blend } from '../js/weather.js';
import { color, number } from '../sky/look.js';
import { GLOWING, isInside, mainland, simplify } from './land.js';

const PACE = 0.013; // map units each second, for each mph
const TAIL = 2.4; // a streak shows where it has drifted for this many seconds
const FULL_WIND = 30; // mph; streaks are at their brightest from here on
const HEIGHT = 0.012; // just above the glass

const streak = {
  vertex: /* glsl */ `
    attribute vec2 from;
    attribute vec2 to;
    attribute float glow;
    uniform vec2 screen;
    varying float along;
    varying float across;
    varying float light;
    void main() {
      along = position.x;
      across = position.y;
      light = glow;
      vec4 a = projectionMatrix * modelViewMatrix * vec4(from.x, ${HEIGHT}, -from.y, 1.0);
      vec4 b = projectionMatrix * modelViewMatrix * vec4(to.x, ${HEIGHT}, -to.y, 1.0);
      vec2 run = (b.xy / b.w - a.xy / a.w) * screen;
      vec2 side = normalize(vec2(-run.y, run.x) + 0.00001);
      gl_Position = mix(a, b, along);
      gl_Position.xy += side * across * 1.4 / screen * gl_Position.w;
    }`,
  fragment: /* glsl */ `
    uniform vec3 color;
    varying float along;
    varying float across;
    varying float light;
    void main() {
      float edge = 1.0 - smoothstep(0.2, 1.0, abs(across));
      float ends = smoothstep(0.0, 0.6, along) * smoothstep(0.0, 0.3, 1.0 - along);
      gl_FragColor = vec4(color * light * edge * ends, 1.0);
    }`,
};

export function createWeather(places, motion) {
  // The shaders need at least one place. If the list of places didn't load, this one stays dark.
  if (!places.length) places = [{ x: 0, y: 0 }];
  const calm = () => ({ sun: places.map(() => 0), wind: places.map(() => [0, 0]) });
  const now = calm();
  let goal = now;
  const sun = {
    sunPlace: { value: places.map(({ x, y }) => new THREE.Vector2(x, -y)) },
    sunLight: { value: places.map(() => 0) },
  };
  let streaks = null;

  // Ease toward the hour on show as slowly as the sky does. A day can pass in a second
  // while the map plays, and the land shouldn't flash.
  function ease(seconds) {
    const step = motion.reduced ? 1 : 1 - Math.exp((-seconds * 4) / number('--sky-seconds-to-change'));
    let moving = false;
    const toward = (from, to) => {
      if (from === to) return to;
      moving = true;
      return Math.abs(to - from) < 0.001 ? to : from + (to - from) * step;
    };
    now.sun = now.sun.map((light, i) => toward(light, goal.sun[i]));
    now.wind = now.wind.map(([east, north], i) => [toward(east, goal.wind[i][0]), toward(north, goal.wind[i][1])]);
    return moving;
  }

  return {
    sun, // for the land's shaders

    addStreaks(group, texas, screen) {
      streaks = createStreaks(group, texas, places, screen, motion);
    },

    // weather comes from weatherAt. null means there's no forecast for this hour.
    set(weather) {
      goal = weather?.sun.length === places.length ? weather : calm();
    },

    // shown is how much of the map is there, from 0 to 1. Returns whether anything moved.
    update(seconds, shown) {
      const moving = ease(seconds);
      sun.sunLight.value = now.sun.map((light) => light * number('--map-sunlight'));
      streaks.update(motion.reduced ? 0 : seconds, now.wind, shown * number('--map-wind'));
      return moving;
    },
  };
}

function createStreaks(group, texas, places, screen, motion) {
  const random = seededRandom(806);
  const ring = simplify(mainland(texas), 0.1);
  const list = Array.from({ length: number('--map-wind-count') }, () => ({ age: random() }));

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const column = (name, size) => {
    const values = new THREE.InstancedBufferAttribute(new Float32Array(list.length * size), size);
    geometry.setAttribute(name, values.setUsage(THREE.DynamicDrawUsage));
    return values;
  };
  const from = column('from', 2);
  const to = column('to', 2);
  const glow = column('glow', 1);
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: streak.vertex,
      fragmentShader: streak.fragment,
      uniforms: { screen, color: { value: new THREE.Vector3(...color('--starlight')) } },
      side: THREE.DoubleSide,
      ...GLOWING,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2; // on the glass, under the stars
  group.add(mesh);

  // Start a streak somewhere inside Texas.
  function land(one) {
    do {
      one.x = (random() - 0.5) * 12;
      one.y = (random() - 0.5) * 12;
    } while (!isInside(ring, one.x, one.y));
    one.lasts = 4 + random() * 5; // seconds
  }
  list.forEach(land);

  return {
    update(seconds, winds, shown) {
      list.forEach((one, i) => {
        one.age += seconds / one.lasts;
        if (one.age >= 1) {
          one.age = 0;
          land(one);
        }
        const [east, north] = blend(places, winds, one.x, one.y);
        one.x += east * PACE * seconds;
        one.y += north * PACE * seconds;
        if (seconds > 0 && one.age < 0.8 && !isInside(ring, one.x, one.y)) one.age = 0.8; // blown off the edge, so let it fade
        // It fades in and out, or just stays put when motion is reduced.
        const there = motion.reduced ? 0.8 : Math.min(1, one.age / 0.2, (1 - one.age) / 0.2);
        const tail = PACE * (motion.reduced ? TAIL : Math.min(TAIL, one.age * one.lasts));
        from.setXY(i, one.x - east * tail, one.y - north * tail);
        to.setXY(i, one.x, one.y);
        glow.setX(i, shown * there * Math.min(1, Math.hypot(east, north) / FULL_WIND));
      });
      from.needsUpdate = to.needsUpdate = glow.needsUpdate = true;
    },
  };
}
