// The one sky behind every tab.
//
// It owns the only 3D view on the page and the only animation loop. The map adds
// itself to the same scene, so the two always move as one. Tabs come and go, but
// the sky keeps running.

import * as THREE from 'three';
import { createClouds } from './clouds.js';
import { number, numbers } from './look.js';
import { createStars } from './stars.js';

const still = window.matchMedia('(prefers-reduced-motion: reduce)');

// When frames take too long, take the next step down. The price stars aren't on
// this list, because they are never dropped.
const QUALITY = [
  { rows: 800, dust: true, stars: 1 },
  { rows: 480, dust: true, stars: 1 },
  { rows: 300, dust: true, stars: 1 },
  { rows: 200, dust: true, stars: 1 },
  { rows: 200, dust: false, stars: 1 },
  { rows: 200, dust: false, stars: 0.5 },
];
const SLOW_FRAME = 1000 / 40; // milliseconds

// What the map needs from the sky. Everything in it is filled in by startSky.
export const stage = {
  scene: null,
  camera: null,
  size: { width: 1, height: 1 },
  pixelRatio: { value: 1 },
  time: { value: 0 },
  mood: { value: 0 }, // 0 is an emerald sky, 1 a crimson one
  motion: { reduced: still.matches },
};

let renderer = null;
let clouds;
let stars;
let changed = true; // does anything need drawing again?
const parts = new Set(); // things that move with every frame, like the map

const shift = { value: new THREE.Vector2() }; // how far the view has moved
const pointer = { x: 0, y: 0 }; // from -1 to 1 across the screen
const slide = { x: 0, y: 0 }; // the map's own turning and tilting

// Settings that ease toward a goal instead of jumping. The page starts in the dark:
// dawn brings out the far stars, and spread lets the nebula breathe outward.
const now = { crimson: 0, across: 0, up: 0, reach: 1, hollow: 1, light: 0, clearX: 0, clearY: 0, clearFrom: -1, storm: 0, stars: 1, dim: 0, dawn: 0, spread: 0 };
const goal = { ...now };
let breath = null;
let place = null; // the tab the nebula is placed for

export function startSky(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.autoClear = false;
  stage.scene = new THREE.Scene();
  stage.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);

  const aspect = { value: 1 };
  clouds = createClouds(stage.scene, stage.time);
  stars = createStars(stage.scene, { time: stage.time, shift, aspect, pixelRatio: stage.pixelRatio });

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    stage.size = { width, height };
    stage.pixelRatio.value = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(stage.pixelRatio.value);
    renderer.setSize(width, height, false);
    aspect.value = width / height;
    setQuality(quality);
    if (place) setPlace(place); // a turned phone needs a different one
    for (const part of parts) part.resize?.(stage.size);
    redraw();
    draw(); // a canvas goes blank when its size changes, so fill it before anyone sees that
  };
  new ResizeObserver(resize).observe(canvas);
  canvas.addEventListener('webglcontextrestored', redraw); // the device took the graphics away and gave them back
  resize();

  still.addEventListener('change', () => {
    stage.motion.reduced = still.matches;
    redraw();
  });
  window.addEventListener('pointermove', (event) => {
    // With reduced motion the sky never follows the mouse. If it remembered where the mouse
    // went, the next redraw would jump there.
    if (event.pointerType !== 'mouse' || stage.motion.reduced) return;
    pointer.x = (event.clientX / stage.size.width) * 2 - 1;
    pointer.y = 1 - (event.clientY / stage.size.height) * 2;
  });
  renderer.setAnimationLoop(frame);
}

// Ask for one more drawing. Needed only when motion is reduced.
export function redraw() {
  changed = true;
}

// Add something that lives in the same scene. Its update(seconds) runs before every
// drawing and says whether it moved. Returns a function that takes it out again.
export function addPart(part) {
  parts.add(part);
  part.resize?.(stage.size);
  redraw();
  return () => {
    parts.delete(part);
    redraw();
  };
}

// Ease toward new settings. While the sky is still dark nobody can see it move, so
// it jumps straight there.
function aim(settings) {
  Object.assign(goal, settings);
  if (now.dawn === 0 && now.spread === 0) Object.assign(now, settings);
  redraw();
}

// 0 is a fully emerald sky and 1 a fully crimson one.
export function setMood(share) {
  aim({ crimson: share });
}

// Move the nebula to where it belongs behind a tab: 'home', 'cosmos' or 'pages'.
export function setPlace(name) {
  place = name;
  const tall = stage.size.height > stage.size.width * 1.2;
  const [across, up, reach, hollow, light, stars, clearX = 0, clearY = 0, clearFrom = -1] =
    numbers(name === 'home' && tall ? '--sky-at-home-tall' : `--sky-at-${name}`);
  const storm = name === 'pages' ? 0 : 0.55; // behind words, a storm changes the color but adds no light
  aim({ across, up, reach, hollow, light, stars, clearX, clearY, clearFrom, storm, dim: 0 });
}

// Dim the sky while words scroll over it. 1 is as dim as it gets.
export function dimSky(share) {
  now.dim = goal.dim = share;
  redraw();
}

// The same, but gently, for a page that has just filled with words.
export function hushSky(share) {
  aim({ dim: share });
}

// The map tells the sky how it's turned, so both move together.
export function setSlide(x, y) {
  slide.x = x;
  slide.y = y;
}

// Bring the sky up gently. The home page's opening does it step by step instead.
export function showSky() {
  goal.dawn = goal.spread = 1;
  redraw();
}

export function setOpening(dawn, spread) {
  now.dawn = goal.dawn = dawn;
  now.spread = goal.spread = spread;
  redraw();
}

// A soft breath of color through the whole sky: 'up' is emerald, 'down' is crimson.
export function breathe(direction) {
  if (renderer && !stage.motion.reduced) breath = { up: direction === 'up', age: 0 };
}

function ease(seconds) {
  // Nearly there after the time in tokens.css.
  const quick = stage.motion.reduced ? 1 : 1 - Math.exp((-seconds * 4) / number('--sky-seconds-to-change'));
  let moving = false;
  for (const name of Object.keys(goal)) {
    const left = goal[name] - now[name];
    if (left === 0) continue;
    moving = true;
    now[name] = Math.abs(left) < 0.0005 ? goal[name] : now[name] + left * quick;
  }
  return moving;
}

function easeBreath(seconds) {
  const { value } = clouds.uniforms.breath;
  if (!breath) return value.set(0, 0, 0);
  breath.age += seconds / 2.4;
  if (breath.age >= 1) breath = null;
  else {
    const strength = number('--sky-breath') * Math.sin(Math.PI * breath.age ** 0.55);
    value.set(breath.up ? 1 : 0, breath.up ? 0 : 1, strength);
  }
}

let last = 0;
let drawn = 0;

function frame(time) {
  const seconds = Math.min(0.1, (time - last) / 1000);
  watchSpeed(time - last);
  last = time;

  const easing = ease(seconds);
  let busy = easing;
  for (const part of parts) busy = part.update(seconds) || busy;
  if (stage.motion.reduced && !busy && !changed) return;
  changed = false;

  if (!stage.motion.reduced) {
    stage.time.value += seconds;
    stars.streak.update(seconds);
  }
  easeBreath(seconds);
  const follow = stage.motion.reduced ? 0 : 1 - Math.exp(-seconds * 3);
  const strength = 0.03 * number('--sky-parallax');
  shift.value.x += (slide.x - pointer.x * strength - shift.value.x) * (stage.motion.reduced ? 1 : follow);
  shift.value.y += (slide.y - pointer.y * strength - shift.value.y) * (stage.motion.reduced ? 1 : follow);

  const { crimson, storm, spread, cloudLight, bandLight, place, clear } = clouds.uniforms;
  crimson.value = stage.mood.value = now.crimson;
  storm.value = now.storm;
  spread.value = now.spread;
  cloudLight.value = now.light * (1 - 0.8 * now.dim) * number('--sky-clouds');
  bandLight.value = now.dawn * (1 - 0.5 * now.dim) * number('--sky-band');
  place.value.set(now.across, now.up, now.reach, now.hollow);
  clear.value.set(now.clearX, now.clearY, now.clearFrom);
  stars.far.value = now.stars * (1 - 0.5 * now.dim) * now.dawn * number('--sky-stars');
  stars.dust.value = now.stars * (1 - now.dim) * now.dawn;

  // The clouds drift so slowly that painting them 12 times a second is plenty.
  draw(stage.motion.reduced ? 1 : breath || easing ? 2 : 5);
}

// Put everything on screen. The clouds get a new painting every so many drawings. In
// between, the last one slides along with the view.
function draw(often = 1) {
  if (clouds.follow(shift.value) || drawn++ % often === 0) {
    clouds.paint(renderer, shift.value);
    clouds.follow(shift.value);
  }
  renderer.render(stage.scene, stage.camera);
  for (const part of parts) part.drawn?.();
}

// Keep an eye on how long frames take, and step the quality down if they're slow.
let quality = 0;
let times = [];

function setQuality(step) {
  quality = step;
  const { rows, dust, stars: share } = QUALITY[step];
  clouds.resize(stage.size.width, stage.size.height, rows);
  stars.showDust(dust);
  stars.setShare(share);
}

function watchSpeed(milliseconds) {
  if (milliseconds > 250) times = []; // the tab was hidden, or a file was loading
  else times.push(milliseconds);
  if (times.length < 90) return;
  const middle = times.sort((a, b) => a - b)[45];
  times = [];
  if (middle > SLOW_FRAME && quality < QUALITY.length - 1) setQuality(quality + 1);
}
