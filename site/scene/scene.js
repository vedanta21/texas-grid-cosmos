// The 3D scene: a thick miniature of Texas under real, moving weather. GAME.md says how to use it.
//
// It draws only when something has changed: the minute, the readings, the camera or the size. Each
// frame starts with the weather's maps, then come the land and the clouds over it.

import * as THREE from 'three';
import { createCamera } from './camera.js';
import { createClouds } from './clouds.js';
import { createLand } from './land.js';
import { isInside, thinned } from './land-shape.js';
import { createLight } from './light.js';
import { nearestPlace } from './nets.js';
import { createShapes } from './noise.js';
import { createPace, GOAL } from './pace.js';
import { LAND, MOST_PIXEL_RATIO } from './settings.js';
import { createWeather } from './weather.js';

const FINE = ['cloudLow', 'cloudMid', 'cloudHigh', 'rain'];
const ARRIVE_SECONDS = 1.8; // for the weather to fade in over the land

const rest = () => new Promise((done) => setTimeout(done));

async function load(name) {
  const response = await fetch(new URL(`../data/${name}.json`, import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`data/${name}.json gave error ${response.status}`);
  return response.json();
}

// Fills an empty element. start is a view to begin with (see view-limits.js).
export async function openScene(box, { signal, start = null } = {}) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const small = window.matchMedia('(pointer: coarse)').matches;
  const [texas, heights] = await Promise.all([load('texas'), load('land')]);
  signal?.throwIfAborted();
  const [ring] = texas.outline;

  const canvas = Object.assign(document.createElement('canvas'), { tabIndex: 0 });
  canvas.setAttribute('role', 'img');
  canvas.style.cssText = 'display: block; width: 100%; height: 100%; touch-action: none; outline-offset: -3px;';
  box.append(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 1);
  renderer.sortObjects = true;
  const pace = createPace({ detail: small ? 0.45 : 0.8 });

  const light = createLight();
  const weather = createWeather(light, ring);
  const land = createLand(light, weather, ring, heights);
  const clouds = createClouds(weather, light);

  let shown = null; // what setScene was given last
  let changed = false; // does anything need drawing again?
  let ready = false; // are the clouds' shapes there?
  let arrived = 0;
  let tap = () => {};
  const change = () => {
    changed = true;
    wake();
  };

  const hull = thinned(ring, 0.5);
  const corners = hull.flatMap(([x, y]) => [[x, -LAND.thick, -y], [x, 1.1, -y]]);
  const view = createCamera(canvas, corners, { signal, changed: change, tapped: (ray) => tap(ray) });

  function resize() {
    const { clientWidth: width, clientHeight: height } = box;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio, MOST_PIXEL_RATIO);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    clouds.resize(width, height, pace.detail);
    land.resize(width * ratio, height * ratio, ratio);
    view.resize(width, height);
    if (shown) draw(); // a canvas goes blank when its size changes, so fill it before anyone sees that
  }

  // With reduced motion the scene stands still within an hour.
  const pictured = ({ minute }) => (still.matches ? Math.floor(minute / 60) * 60 : minute);
  const looksTheSame = (a, b) => a && pictured(a) === pictured(b) && a.known.starts === b.known.starts && a.known.sky?.hours === b.known.sky?.hours;

  let set = null; // what the maps are ready for
  function prepare() {
    const minute = pictured(shown);
    const { sky, starts } = shown.known;
    if (set && set.minute === minute && set.hours === sky?.hours && set.starts === starts && set.arrived === arrived && set.still === still.matches && set.ready === ready) return;
    light.set(starts + minute * 60);
    weather.arrive(ready && sky ? arrived * arrived * (3 - 2 * arrived) : 0);
    if (sky) weather.set(minute, sky, still.matches);
    if (ready && sky) weather.draw(renderer);
    land.drawShade(renderer);
    set = { minute, hours: sky?.hours, starts, arrived, still: still.matches, ready };
  }

  function draw() {
    prepare();
    if (ready && arrived > 0) {
      clouds.look(view.camera, view.view.distance);
      clouds.march(renderer);
      clouds.smooth(renderer);
    }
    renderer.setRenderTarget(null);
    renderer.clear();
    land.draw(renderer, view.camera);
    if (ready && arrived > 0) clouds.putOver(renderer);
  }

  let asked = 0; // the number of the next frame, if one is coming
  let last = 0;
  let resting = true;
  function frame(time) {
    asked = 0;
    if (document.hidden || !shown) return;
    // A screen can be faster than 60 a second. Skip what's too early, so the pace stays even.
    if (!resting && time - last < GOAL * 0.72) {
      wake();
      return;
    }
    const between = time - last;
    last = time;
    if (!changed) {
      resting = true;
      pace.forget();
      return;
    }
    changed = false;
    const seconds = resting ? 0 : Math.min(0.1, between / 1000);
    view.update(seconds);
    if (ready && arrived < 1) {
      arrived = still.matches ? 1 : Math.min(1, arrived + seconds / ARRIVE_SECONDS);
      changed = true;
    }
    draw();
    if (!resting && between < 250 && pace.note(between)) clouds.setDetail(pace.detail);
    resting = false;
    wake(); // one more, to see whether anything changes
  }
  function wake() {
    if (!asked && !document.hidden) asked = requestAnimationFrame(frame);
  }

  const watching = new ResizeObserver(resize);
  watching.observe(box);
  still.addEventListener('change', change, { signal });
  document.addEventListener('visibilitychange', () => {
    resting = true;
    change();
  }, { signal });
  canvas.addEventListener('webglcontextrestored', () => {
    // The device took the graphics away and gave them back. The pictures are gone, so draw them again.
    set = null;
    ready = false;
    arrived = 0;
    land.forgetPictures();
    makeShapes().catch(console.error);
  }, { signal });

  let cube = null;
  async function makeShapes() {
    cube?.dispose();
    cube = await createShapes(renderer, small ? 64 : 128, rest);
    if (signal?.aborted) return;
    weather.uniforms.shapes.value = cube.texture;
    await Promise.all([...weather.passes, ...clouds.passes].map((pass) => renderer.compileAsync(pass.scene, pass.camera)));
    if (signal?.aborted) return;
    // The first drawing of each kind takes longest. Do it now, while nothing shows yet.
    if (shown?.known.sky) {
      weather.set(pictured(shown), shown.known.sky, still.matches);
      weather.draw(renderer);
      clouds.look(view.camera, view.view.distance);
      clouds.march(renderer);
      clouds.smooth(renderer);
      set = null;
      await rest();
    }
    ready = true;
    change();
  }

  signal?.addEventListener('abort', () => {
    cancelAnimationFrame(asked);
    watching.disconnect();
    for (const part of [land, clouds, weather, light, cube]) part?.dispose();
    renderer.dispose();
    canvas.remove();
  });

  await Promise.all([...land.passes.map((pass) => renderer.compileAsync(pass.scene, pass.camera)), renderer.compileAsync(land.scene, view.camera)]);
  signal?.throwIfAborted();
  resize();
  if (start) view.startAt(start);
  makeShapes().catch(console.error); // the land shows meanwhile

  return {
    setScene({ minute, known, label = '' }) {
      const next = { minute, known, label };
      if (!looksTheSame(shown, next)) change();
      if (shown?.label !== label) canvas.setAttribute('aria-label', label);
      shown = next;
    },

    resetView: () => view.goHome(still.matches),

    onTap(tell) {
      tap = ({ origin, direction }) => {
        const spot = landUnder(origin, direction);
        const sky = shown?.known.sky;
        if (!spot || !sky) return;
        const reading = sky.reading(sky.hours - 1);
        const place = { fine: nearestPlace(sky.nets.fine, spot.x, spot.y), coarse: nearestPlace(sky.nets.coarse, spot.x, spot.y) };
        tell({ ...spot, reading: Object.fromEntries(Object.entries(reading).map(([name, values]) => [name, values[FINE.includes(name) ? place.fine : place.coarse]])) });
      };
    },

    speed: () => ({ ...pace.summary(), arrived }),

    // For measuring: each part of a frame by itself, and a way to pick the detail (look/measure.js)
    parts: {
      renderer,
      view,
      weather,
      detail: (value) => clouds.setDetail(value),
      frame: () => {
        set = null; // as if the minute had changed
        draw();
      },
      'cloud map': () => weather.drawCover(renderer),
      'cloud shadows': () => weather.drawShade(renderer),
      'land shadows': () => land.drawShade(renderer),
      clouds: () => clouds.march(renderer),
      land: () => {
        renderer.setRenderTarget(null);
        renderer.clear();
        land.draw(renderer, view.camera);
      },
      smoothing: () => clouds.smooth(renderer),
      'putting it together': () => clouds.putOver(renderer),
    },
  };

  // Where a line of sight meets the land, in map units (y goes north), or null
  function landUnder(origin, direction) {
    if (direction.y >= 0) return null;
    for (let height = 0.5; height > 0; height -= 0.004) {
      const far = (height - origin.y) / direction.y;
      const [x, y] = [origin.x + direction.x * far, -(origin.z + direction.z * far)];
      if (far > 0 && isInside(ring, x, y) && land.heightOn(x, y) >= height - 0.004) return { x, y };
    }
    return null;
  }
}
