// The sharp parts of the sky: thousands of far stars, a few motes of dust close
// to you, and now and then a shooting star. All of it is decoration. None of it is
// data, so all of it stays dimmer and smaller than the price stars.

import * as THREE from 'three';
import { seededRandom } from '../js/random.js';
import { number, numbers } from './look.js';

const GLOWING = { blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true };

// The far stars cover a tile this big, in screen heights, and repeat beyond it.
const TILE = [2.9, 1.4];

const points = {
  vertex: /* glsl */ `
    attribute float size;
    attribute float light;
    attribute float warmth;
    attribute float phase;
    attribute float depth;   // how far it slides when the view moves
    uniform vec2 shift;
    uniform vec2 tile;
    uniform float aspect;
    uniform float time;
    uniform float twinkle;
    uniform float drift;
    uniform float strength;
    uniform float pixelRatio;
    varying vec3 glow;
    void main() {
      vec2 at = position.xy + shift * depth;
      at += drift * time * vec2(0.0016, 0.0007) * depth * (0.6 + fract(phase));
      vec2 reach = vec2(max(tile.x, aspect * 1.1), tile.y);
      at = (fract(at / tile + 0.5) - 0.5) * reach;
      gl_Position = vec4(at.x * 2.0 / aspect, at.y * 2.0, 0.0, 1.0);
      gl_PointSize = size * pixelRatio;
      float waver = 1.0 - twinkle * (0.5 + 0.5 * sin(time * (0.5 + fract(phase * 3.7) * 1.3) + phase));
      vec3 tint = mix(vec3(0.76, 0.85, 1.0), vec3(1.0, 0.84, 0.68), warmth);
      glow = tint * light * waver * strength;
    }`,
  fragment: /* glsl */ `
    varying vec3 glow;
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      gl_FragColor = vec4(glow * (1.0 - smoothstep(0.35, 1.0, r)), 1.0);
    }`,
};

export function createStars(scene, shared) {
  const far = addPoints(scene, farStars(number('--sky-star-count')), shared, {
    twinkle: { value: number('--sky-twinkle') },
    drift: { value: 0 },
  });
  const dust = addPoints(scene, motes(number('--sky-dust-count')), shared, {
    twinkle: { value: 0 },
    drift: { value: number('--sky-drift') },
  });
  far.renderOrder = -19;
  dust.renderOrder = 50; // in front of the map
  const streak = addShootingStar(scene, shared);

  return {
    far: far.material.uniforms.strength,
    dust: dust.material.uniforms.strength,
    streak,
    // Draw only a share of them, when a computer needs the help.
    setShare(share) {
      far.geometry.setDrawRange(0, Math.round(share * far.geometry.attributes.size.count));
    },
    showDust(on) {
      dust.visible = on;
    },
  };
}

function addPoints(scene, list, { time, shift, aspect, pixelRatio }, more) {
  const geometry = new THREE.BufferGeometry();
  const column = (name, width = 1) =>
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(list.flatMap((star) => star[name]), width));
  column('position', 3);
  for (const name of ['size', 'light', 'warmth', 'phase', 'depth']) column(name);
  const cloud = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: points.vertex,
      fragmentShader: points.fragment,
      uniforms: { time, shift, aspect, pixelRatio, tile: { value: new THREE.Vector2(...TILE) }, strength: { value: 1 }, ...more },
      ...GLOWING,
    }),
  );
  cloud.frustumCulled = false;
  scene.add(cloud);
  return cloud;
}

// The same starting number gives the same sky on every visit.
function farStars(count) {
  const random = seededRandom(1845);
  const bell = () => (random() + random() + random() + random() - 2) / 0.58; // close to a normal curve

  // Real stars gather. Four in ten sit in the galactic band, two in ten in loose
  // clusters, and the rest are scattered by chance.
  const clusters = Array.from({ length: 46 }, () => ({
    x: (random() - 0.5) * TILE[0],
    y: (random() - 0.5) * TILE[1],
    wide: 0.015 + random() ** 2 * 0.09,
  }));
  return Array.from({ length: count }, () => {
    const pick = random();
    let x = (random() - 0.5) * TILE[0];
    let y = (random() - 0.5) * TILE[1];
    if (pick < 0.4) {
      y = (random() - 0.5) * TILE[1];
      x = 0.36 + y / 1.15 + bell() * 0.1;
    } else if (pick < 0.6) {
      const home = clusters[Math.floor(random() * clusters.length)];
      x = home.x + bell() * home.wide;
      y = home.y + bell() * home.wide;
    }
    // Most are faint and only a few are bright, like the real sky.
    const light = Math.min(0.9, 0.15 * (random() + 0.015) ** -0.55);
    return {
      position: [x, y, 0],
      light,
      size: 1.15 + light * 1.5 + random() * 0.4,
      warmth: random() ** 1.6,
      phase: random() * 40,
      depth: 0.12 + light * 0.1,
    };
  });
}

function motes(count) {
  const random = seededRandom(7);
  return Array.from({ length: count }, () => {
    const near = random();
    return {
      position: [(random() - 0.5) * TILE[0], (random() - 0.5) * TILE[1], 0],
      light: 0.1 + near * 0.2,
      size: 1.6 + near * 1.6,
      warmth: 0.6,
      phase: random() * 40,
      depth: 1.1 + near * 1.6,
    };
  });
}

// One thin streak. It crosses the sky in under a second, then waits.
function addShootingStar(scene, { aspect }) {
  const [soonest, latest] = numbers('--sky-shooting-star');
  const wait = () => soonest + Math.random() * (latest - soonest);
  const uniforms = {
    aspect,
    start: { value: new THREE.Vector2() },
    path: { value: new THREE.Vector2() },
    progress: { value: 1 },
  };
  const streak = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        uniform float aspect;
        uniform vec2 start;
        uniform vec2 path;
        uniform float progress;
        varying float along;
        varying float across;
        void main() {
          along = position.x + 0.5;
          across = position.y * 2.0;
          float head = progress * 1.35, tail = head - 0.35;
          vec2 at = start + path * clamp(mix(tail, head, along), 0.0, 1.0);
          at += normalize(vec2(-path.y, path.x)) * across * 0.0022;
          gl_Position = vec4(at.x * 2.0 / aspect, at.y * 2.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float progress;
        varying float along;
        varying float across;
        void main() {
          float fade = smoothstep(0.0, 0.12, progress) * (1.0 - smoothstep(0.6, 1.0, progress));
          float light = along * along * exp(-across * across * 5.0) * fade * 0.75;
          gl_FragColor = vec4(vec3(0.957, 0.937, 0.902) * light, 1.0);
        }`,
      uniforms,
      side: THREE.DoubleSide,
      ...GLOWING,
    }),
  );
  streak.frustumCulled = false;
  streak.renderOrder = -18;
  streak.visible = false;
  scene.add(streak);

  let until = wait();
  let lasts = 1;
  return {
    update(seconds) {
      if (streak.visible) {
        uniforms.progress.value += seconds / lasts;
        if (uniforms.progress.value >= 1) streak.visible = false;
        return;
      }
      until -= seconds;
      if (until <= 0) this.launch();
    },
    launch() {
      until = wait();
      lasts = 0.55 + Math.random() * 0.35;
      const angle = (Math.random() < 0.5 ? 1 : -1) * (0.25 + Math.random() * 0.45) - Math.PI / 2;
      const length = 0.32 + Math.random() * 0.25;
      uniforms.start.value.set((Math.random() - 0.5) * aspect.value * 0.9, 0.12 + Math.random() * 0.36);
      uniforms.path.value.set(Math.cos(angle) * length * 1.6, Math.sin(angle) * length * 0.7);
      uniforms.progress.value = 0;
      streak.visible = true;
    },
  };
}
