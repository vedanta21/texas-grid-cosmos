// Moves the camera with a mouse, a trackpad, fingers or keys. camera-motion.js says how it follows,
// and view-limits.js how far it may go.
//
//   mouse: drag turns and tilts. The right button, or Shift, slides. The wheel or a pinch zooms toward the pointer
//   touch: one finger turns and tilts, two fingers slide and zoom
//   both:  a double click or a double tap goes to that place

import * as THREE from 'three';
import { createMotion } from './camera-motion.js';
import { thinned } from './land-shape.js';
import { centeredOn, FIELD, homeView, seat, slidTo, spotUnder, zoomedTo } from './view-limits.js';

const TURN = Math.PI; // turned by a drag as long as the screen is high
const TILT = 1.7;
const TAP_WOBBLE = 6; // pixels a finger can slip and still be tapping, not dragging
const TWICE = { time: 320, apart: 28 }; // two taps this close together are a double tap
const CLOSER = 0.45; // how much of the distance is left after a double tap
const MOST_ZOOM = [0.02, 60]; // no single gesture asks for more than this

export function createCamera(surface, corners, ring, { signal, changed, tapped, still }) {
  const camera = new THREE.PerspectiveCamera(FIELD, 1, 0.05, 90);
  camera.matrixAutoUpdate = false;
  const border = thinned(ring, 0.06);
  const motion = createMotion({ still });
  let size = { width: 1, height: 1 };
  let home = homeView(corners, 1);
  let moved = false; // since the view was last reset
  motion.setLimits({ fitting: home.distance, ring: border });
  motion.jump(home);

  function sit() {
    const { at, toward } = seat(motion.shown);
    camera.position.set(...at);
    camera.updateMatrix(); // lookAt needs to know the new place
    camera.updateMatrixWorld(true);
    camera.lookAt(...toward);
    camera.updateMatrix();
    camera.updateMatrixWorld(true);
  }

  // A spot of the page as a point of the screen, from -1 to 1 both ways
  function pointAt({ x, y }) {
    const { left, top } = surface.getBoundingClientRect();
    return [((x - left) / size.width) * 2 - 1, 1 - ((y - top) / size.height) * 2];
  }
  const ray = new THREE.Raycaster();
  const rayAt = (spot) => {
    ray.setFromCamera(new THREE.Vector2(...pointAt(spot)), camera);
    return ray.ray;
  };

  // What a gesture asks for. All of it is worked out from the aim, so quick gestures add up exactly.
  const turned = (x, y) => ({ turn: motion.aim.turn - (x / size.height) * TURN, tilt: motion.aim.tilt - (y / size.height) * TILT });
  const slid = (from, to, view = motion.aim) => slidTo(view, pointAt(from), pointAt(to), camera.aspect);
  function zoomed(times, spot, view = motion.aim) {
    const distance = Math.min(MOST_ZOOM[1], Math.max(MOST_ZOOM[0], view.distance * times));
    return zoomedTo(view, Math.max(distance, 1), pointAt(spot), camera.aspect);
  }
  const drag = (view, event) => {
    moved = true;
    motion.drag(view, event.timeStamp);
    changed();
  };
  const push = (view) => {
    moved = true;
    motion.push(view);
    changed();
  };

  const fingers = new Map(); // every pointer that's down, and where it is
  let pressed = null; // where a tap may have begun
  let settling = null; // after one of two fingers is lifted, where the other one was
  let before = null; // the last tap
  const pair = ([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, wide: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) });

  surface.addEventListener('pointerdown', (event) => {
    surface.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pressed = fingers.size === 1 && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    settling = null;
    motion.hold();
    changed();
  }, { signal });
  surface.addEventListener('pointermove', (event) => {
    const last = fingers.get(event.pointerId);
    if (!last) return;
    const now = { x: event.clientX, y: event.clientY };
    const start = pressed ?? settling;
    if (start) {
      if (Math.hypot(now.x - start.x, now.y - start.y) <= TAP_WOBBLE) return;
      if (settling) fingers.set(event.pointerId, now); // go on from here, without a jump
      const wasSettling = settling;
      pressed = settling = null;
      if (wasSettling) return;
    }
    const old = fingers.size === 2 ? pair([...fingers.values()]) : null;
    fingers.set(event.pointerId, now);
    if (old) {
      const next = pair([...fingers.values()]);
      drag(zoomed(old.wide / next.wide, next, slid(old, next)), event);
    } else if (fingers.size === 1) {
      if (event.shiftKey || event.buttons & 2) drag(slid(last, now), event);
      else drag(turned(now.x - last.x, now.y - last.y), event);
    }
  }, { signal });
  const lift = (event) => {
    if (!fingers.delete(event.pointerId)) return;
    if (fingers.size) {
      settling = fingers.size === 1 ? [...fingers.values()][0] : null;
      motion.hold(); // what the two fingers did isn't the speed of the one
    } else {
      motion.release(event.timeStamp);
      if (event.type === 'pointerup' && pressed) tap(event);
    }
    pressed = null;
    changed();
  };
  surface.addEventListener('pointerup', lift, { signal });
  surface.addEventListener('pointercancel', lift, { signal });
  surface.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });

  function tap(event) {
    const spot = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    const twice = before && spot.time - before.time < TWICE.time && Math.hypot(spot.x - before.x, spot.y - before.y) < TWICE.apart;
    before = twice ? null : spot;
    if (!twice) {
      tapped(rayAt(spot));
      return;
    }
    const view = motion.shown;
    moved = true;
    motion.travel(centeredOn(spotUnder(pointAt(spot), view, camera.aspect), view, view.distance * CLOSER));
  }

  // Browsers report a trackpad pinch as a wheel with the Control key, in smaller numbers.
  surface.addEventListener('wheel', (event) => {
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 30 : 1;
    const amount = Math.min(120, Math.max(-120, event.deltaY * lines)) * (event.ctrlKey ? 0.009 : 0.0014);
    push(zoomed(Math.exp(amount), { x: event.clientX, y: event.clientY }));
  }, { signal, passive: false });

  // Safari on a Mac has its own events for that pinch. An iPhone sends them for two fingers too,
  // but those are already handled.
  let pinched = 1;
  const pinch = (event) => {
    event.preventDefault();
    if (event.type === 'gesturechange' && !fingers.size) push(zoomed(pinched / event.scale, { x: event.clientX, y: event.clientY }));
    pinched = event.scale;
  };
  surface.addEventListener('gesturestart', pinch, { signal });
  surface.addEventListener('gesturechange', pinch, { signal });

  // Arrow keys turn and tilt, with Shift they slide, and plus and minus zoom.
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const ZOOMS = { '+': 0.85, '=': 0.85, '-': 1 / 0.85, _: 1 / 0.85 };
  surface.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return; // leave the browser's own shortcuts alone
    const { left, top } = surface.getBoundingClientRect();
    const middle = { x: left + size.width / 2, y: top + size.height / 2 };
    if (ARROWS[event.key]) {
      const [x, y] = ARROWS[event.key].map((way) => way * size.height * 0.05);
      push(event.shiftKey ? slid({ x: middle.x + x, y: middle.y + y }, middle) : turned(-x, -y));
    } else if (ZOOMS[event.key]) push(zoomed(ZOOMS[event.key], middle));
    else return;
    event.preventDefault();
  }, { signal });

  return {
    camera,
    resize(width, height) {
      size = { width, height };
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      home = homeView(corners, camera.aspect);
      motion.setLimits({ fitting: home.distance, ring: border });
      if (!moved) motion.jump(home); // a view that somebody chose stays
      sit();
      changed();
    },
    // Start somewhere else than at home
    startAt(next) {
      moved = true;
      motion.jump(next);
      sit();
      changed();
    },
    goHome() {
      const { turn } = motion.shown;
      const short = home.turn + Math.round((turn - home.turn) / (2 * Math.PI)) * 2 * Math.PI; // the short way around
      moved = false;
      motion.travel({ ...home, turn: short });
      changed();
    },
    // Runs before every drawing. Returns whether the camera is still moving.
    update(seconds) {
      const more = motion.step(seconds);
      sit();
      return more;
    },
    get view() { return motion.shown; },
  };
}
