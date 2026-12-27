// The 3D scene: a handcrafted miniature of Texas floating in a living sky, under the real weather.
// GAME.md says how to use it.
//
// Two art directions share everything but their looks: storybook/ and paper/. Everything is made of
// real shapes, drawn at the full sharpness of the screen. If a computer is too slow for that, frames
// come later. The picture never gets blurry instead.
//
// It draws only when something has changed: the minute, the readings, the camera or the size.

import * as THREE from 'three';
import { createCamera } from './camera.js';
import { createCloudField } from './cloud-field.js';
import { dayAt, lightFrom, onPath, sunTimes, wayThrough } from './day.js';
import { isInside, thinned } from './land-shape.js';
import { createLights } from './lights.js';
import { openMiniature } from './miniature.js';
import { nearestPlace } from './nets.js';
import { createPace, GOAL } from './pace.js';
import { MOST_PIXEL_RATIO } from './settings.js';
import { createShadows } from './shadows.js';
import { createSkyView } from './sky-view.js';
import { FIELD, homeView, onScreen, seat } from './view-limits.js';

const STYLES = { storybook: () => import('./storybook/style.js'), paper: () => import('./paper/style.js') };
const FINE = ['cloudLow', 'cloudMid', 'cloudHigh', 'rain'];
const CLOUD_TOP = 1.75; // map units. The starting view has room for clouds this high
const ARRIVE_SECONDS = 1.6; // for the clouds to grow in over the land

// Where the sun and moon come up and go down behind the land: near Texarkana, and behind Guadalupe
// Peak. x goes east and y north.
const EAST = [4.58, 2.5];
const WEST = [-4.35, 0.8];
const TOP = 0.8; // how high in the starting view they get. 1 is the edge of the screen
const MOONLIGHT_BELOW = -6; // degrees. Here neither the sun nor the moon throws shadows, so the light can change sides

const rest = () => new Promise((done) => setTimeout(done));

async function load(name) {
  const response = await fetch(new URL(`../data/${name}.json`, import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`data/${name}.json gave error ${response.status}`);
  return response.json();
}

// Fills an empty element. start is a view to begin with (see view-limits.js).
export async function openScene(box, { signal, start = null, style = 'storybook' } = {}) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const small = window.matchMedia('(pointer: coarse)').matches;
  const [file, index, { LOOKS, createLand, createSky, createClouds }] = await Promise.all([load('miniature'), load('index'), STYLES[style]()]);
  signal?.throwIfAborted();
  const miniature = openMiniature(file);
  const ring = file.outline;

  const canvas = Object.assign(document.createElement('canvas'), { tabIndex: 0 });
  canvas.setAttribute('role', 'img');
  canvas.style.cssText = 'display: block; width: 100%; height: 100%; touch-action: none; outline-offset: -3px;';
  box.append(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
  renderer.autoClear = false;
  const pace = createPace();

  const shadows = createShadows(small ? 2048 : 4096);
  const lights = createLights(shadows);
  const skyView = createSkyView();
  const land = createLand(miniature, lights, { small });
  const sky = createSky(skyView);
  const field = createCloudField(ring);
  const solid = new THREE.Scene(); // the land and the clouds
  const casting = new THREE.Scene(); // the same shapes once more, for the picture that shadows come from
  solid.matrixWorldAutoUpdate = casting.matrixWorldAutoUpdate = false;
  land.addTo(solid);
  land.addShadowsTo(casting);
  let clouds = null; // until their shapes are ready

  let shown = null; // what setScene was given last
  let changed = false; // does anything need drawing again?
  let arrived = 0;
  let tap = () => {};
  const change = () => {
    changed = true;
    wake();
  };

  const hull = thinned(ring, 0.5);
  const wider = (part) => part * (1 + (land.wider ?? 0) / 5); // the paper base is a little larger than Texas
  const corners = hull.flatMap(([x, y]) => [[wider(x), -land.thick, -wider(y)], [x, CLOUD_TOP, -y]]);
  const view = createCamera(canvas, corners, ring, { signal, changed: change, tapped: (ray) => tap(ray), still: () => still.matches });
  let paths = null; // of the sun and moon, across the starting view
  let home;
  let aspect = 1;

  function resize() {
    const { clientWidth: width, clientHeight: height } = box;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio, MOST_PIXEL_RATIO);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    view.resize(width, height);
    aspect = width / height;
    home = homeView(corners, aspect);
    const [east, west] = [EAST, WEST].map(([x, y]) => onScreen([x, land.heightOn(x, y), -y], home, aspect));
    const large = Math.min(1, Math.max(0.45, aspect / 1.2));
    const hidden = (sky.SUN * large) / Math.tan((FIELD / 360) * Math.PI); // the sun starts just out of sight behind the land
    paths = [[east[0], east[1] - hidden], [west[0], west[1] - hidden]];
    skyView.setHome(home, FIELD, large);
    sky.resize(aspect, ratio);
    set = null;
    if (shown) draw(); // a canvas goes blank when its size changes, so fill it before anyone sees that
  }

  // Clouds part around the player's city, and between it and the starting camera. They also leave a gap
  // for the sun while it's low, or most sunrises would go unseen.
  function clearance(along, sunAt) {
    const low = 1 - THREE.MathUtils.smoothstep(Math.min(along, 1 - along), 0.07, 0.15);
    const forSun = (x, y, z) => {
      if (low === 0 || along < -0.05 || along > 1.05) return 1;
      const [across, up] = onScreen([x, y, z], home, aspect);
      return 1 - low * (1 - THREE.MathUtils.smoothstep(Math.hypot((across - sunAt[0]) * aspect, up - sunAt[1]), 0.12, 0.4));
    };
    const city = index.zones.find(({ id }) => id === shown.known.zone);
    if (!city) return forSun;
    const { at } = seat(home);
    const from = [city.x, land.heightOn(city.x, city.y), -city.y];
    const way = at.map((part, i) => part - from[i]);
    return (x, y, z) => {
      const up = (y - from[1]) / way[1];
      const near = (share) => Math.hypot(x - from[0] - way[0] * share, z - from[2] - way[2] * share);
      const far = Math.min(near(0), near(up));
      return THREE.MathUtils.smoothstep(far, 0.32, 1.07) * forSun(x, y, z);
    };
  }

  // With reduced motion the scene stands still within an hour.
  const pictured = ({ minute }) => (still.matches ? Math.floor(minute / 60) * 60 : minute);
  const looksTheSame = (a, b) => a && pictured(a) === pictured(b) && a.known.starts === b.known.starts && a.known.zone === b.known.zone && a.known.sky?.hours === b.known.sky?.hours;

  let set = null; // what the shadows and clouds are ready for
  let times = null;
  let day = null;
  function prepare() {
    const minute = pictured(shown);
    const { sky: weather, starts } = shown.known;
    if (set && set.minute === minute && set.hours === weather?.hours && set.starts === starts && set.arrived === arrived && set.clouds === clouds && set.still === still.matches) return;
    if (times?.starts !== starts) times = { ...sunTimes(starts), starts };
    day = dayAt(minute, starts, times, LOOKS);
    const sunAt = onPath(day.along.sun, ...paths, TOP);
    skyView.uniforms.sunWay.value.set(...wayThrough(sunAt, home, aspect));
    skyView.uniforms.moonWay.value.set(...wayThrough(onPath(day.along.moon, ...paths, TOP), home, aspect));
    lights.set(lightFrom(day.up > MOONLIGHT_BELOW ? day.along.sun : day.along.moon), day.look);
    if (weather) {
      field.set(minute, weather, still.matches, clearance(day.along.sun, sunAt));
      lights.setCover(field.grid);
      clouds?.update(arrived * arrived * (3 - 2 * arrived));
    }
    shadows.draw(renderer, casting);
    set = { minute, hours: weather?.hours, starts, arrived, clouds, still: still.matches };
  }

  function drawSky() {
    sky.set(day, pictured(shown), view.view);
    skyView.look(view.camera);
    renderer.setRenderTarget(null);
    renderer.clear();
    sky.draw(renderer, view.camera);
  }
  function drawSolid() {
    renderer.setRenderTarget(null);
    renderer.render(solid, view.camera);
  }
  function draw() {
    prepare();
    drawSky();
    drawSolid();
    sky.drawOver(renderer, view.camera);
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
      return;
    }
    changed = false;
    const seconds = resting ? 1 / 60 : Math.min(0.1, between / 1000); // after a rest, answer the hand right away
    if (view.update(seconds)) changed = true;
    if (clouds && arrived < 1) {
      arrived = still.matches ? 1 : Math.min(1, arrived + seconds / ARRIVE_SECONDS);
      changed = true;
    }
    draw();
    if (!resting && between < 250) pace.note(between);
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
    land.prepare(renderer);
    change();
  }, { signal });

  signal?.addEventListener('abort', () => {
    cancelAnimationFrame(asked);
    watching.disconnect();
    for (const part of [land, clouds, sky, lights, shadows]) part?.dispose();
    renderer.dispose();
    canvas.remove();
  });

  await Promise.all([renderer.compileAsync(solid, view.camera), renderer.compileAsync(casting, view.camera)]);
  signal?.throwIfAborted();
  land.prepare(renderer);
  resize();
  if (start) view.startAt(start);

  // The land shows while the clouds are being made.
  rest()
    .then(() => createClouds(field, lights, { small, signal }))
    .then(async (made) => {
      const [first, second] = [new THREE.Scene(), new THREE.Scene()];
      made.addTo(first);
      made.addShadowsTo(second);
      await Promise.all([renderer.compileAsync(first, view.camera), renderer.compileAsync(second, view.camera)]);
      signal?.throwIfAborted();
      solid.add(...first.children);
      casting.add(...second.children);
      clouds = made;
      change();
    })
    .catch((error) => signal?.aborted || console.error(error));

  return {
    setScene({ minute, known, label = '' }) {
      const next = { minute, known, label };
      if (!looksTheSame(shown, next)) change();
      if (shown?.label !== label) canvas.setAttribute('aria-label', label);
      shown = next;
    },

    resetView: () => view.goHome(),

    onTap(tell) {
      tap = ({ origin, direction }) => {
        const spot = landUnder(origin, direction);
        const weather = shown?.known.sky;
        if (!spot || !weather) return;
        const reading = weather.reading(weather.hours - 1);
        const place = { fine: nearestPlace(weather.nets.fine, spot.x, spot.y), coarse: nearestPlace(weather.nets.coarse, spot.x, spot.y) };
        tell({ ...spot, reading: Object.fromEntries(Object.entries(reading).map(([name, values]) => [name, values[FINE.includes(name) ? place.fine : place.coarse]])) });
      };
    },

    speed: () => ({ ...pace.summary(), arrived }),

    // For measuring: each part of a frame by itself (look/measure.js)
    parts: {
      renderer,
      view,
      frame: () => {
        set = null; // as if the minute had changed
        draw();
      },
      shadows: () => shadows.draw(renderer, casting),
      sky: drawSky,
      'land and clouds': () => {
        renderer.clear();
        drawSolid();
      },
    },
  };

  // Where a line of sight meets the land, in map units (y goes north), or null
  function landUnder(origin, direction) {
    if (direction.y >= 0) return null;
    for (let height = 1; height > 0; height -= 0.004) {
      const far = (height - origin.y) / direction.y;
      const [x, y] = [origin.x + direction.x * far, -(origin.z + direction.z * far)];
      if (far > 0 && isInside(ring, x, y) && land.heightOn(x, y) >= height - 0.004) return { x, y };
    }
    return null;
  }
}
