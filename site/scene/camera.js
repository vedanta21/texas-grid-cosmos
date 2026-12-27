// Moves the camera with a mouse, a trackpad, fingers or keys. It moves only as far as the hand does,
// and stops when the hand stops. Nothing here ever moves by itself except goHome, which somebody
// asked for.

import * as THREE from 'three';
import { FIELD, homeView, lookHeight, seat, withinLimits } from './view-limits.js';

const TURN = Math.PI; // turned by a drag as long as the screen is high
const TILT = 1.7;
const HOME_SECONDS = 0.7;
const TAP_WOBBLE = 6; // pixels a finger can slip and still be tapping, not dragging

export function createCamera(surface, corners, { signal, changed, tapped }) {
  const camera = new THREE.PerspectiveCamera(FIELD, 1, 0.05, 90);
  camera.matrixAutoUpdate = false;
  let size = { width: 1, height: 1 };
  let home = homeView(corners, 1);
  let view = { ...home };
  let moved = false; // since the view was last reset
  let gliding = null; // only after goHome

  function sit() {
    const { at, toward } = seat(view);
    camera.position.set(...at);
    camera.updateMatrix(); // lookAt needs to know the new place
    camera.updateMatrixWorld(true);
    camera.lookAt(...toward);
    camera.updateMatrix();
    camera.updateMatrixWorld(true);
  }

  function go(next, byHand = true) {
    view = withinLimits({ ...view, ...next }, home.distance);
    if (byHand) {
      moved = true;
      gliding = null;
    }
    sit();
    changed();
  }

  // The spot at the height the camera looks at that's under a point of the screen
  const ray = new THREE.Raycaster();
  function pointAt(x, y) {
    const { left, top } = surface.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((x - left) / size.width) * 2 - 1, 1 - ((y - top) / size.height) * 2), camera);
    return ray.ray;
  }
  function spotUnder(x, y) {
    const { origin, direction } = pointAt(x, y);
    // Near the horizon a pixel covers miles. Treat it as a little lower, so nothing flings.
    const down = Math.min(direction.y, -0.12);
    const far = (lookHeight(view.distance) - origin.y) / down;
    return { x: origin.x + direction.x * far, z: origin.z + direction.z * far };
  }

  const turnBy = (x, y) => go({ turn: view.turn - (x / size.height) * TURN, tilt: view.tilt - (y / size.height) * TILT });
  function slide(from, to) {
    const [a, b] = [spotUnder(from.x, from.y), spotUnder(to.x, to.y)];
    go({ x: view.x + a.x - b.x, z: view.z + a.z - b.z });
  }
  // Zoom so that whatever is under this point stays there. Below 1 comes closer.
  function zoom(times, x, y) {
    const before = view.distance;
    const { distance } = withinLimits({ ...view, distance: before * times }, home.distance);
    const spot = spotUnder(x, y);
    const share = distance / before;
    go({ distance, x: spot.x + (view.x - spot.x) * share, z: spot.z + (view.z - spot.z) * share });
  }
  const middle = () => {
    const { left, top } = surface.getBoundingClientRect();
    return [left + size.width / 2, top + size.height / 2];
  };

  const fingers = new Map(); // every pointer that's down, and where it is
  let pressed = null; // where a tap may have begun
  const between = ([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, wide: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) });

  surface.addEventListener('pointerdown', (event) => {
    surface.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pressed = fingers.size === 1 && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  }, { signal });
  surface.addEventListener('pointermove', (event) => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    if (pressed) {
      if (Math.hypot(now.x - pressed.x, now.y - pressed.y) <= TAP_WOBBLE) return;
      pressed = null;
    }
    const old = fingers.size === 2 ? between([...fingers.values()]) : null;
    fingers.set(event.pointerId, now);
    if (old) {
      const { x, y, wide } = between([...fingers.values()]);
      slide(old, { x, y });
      zoom(old.wide / wide, x, y);
    } else if (fingers.size === 1) {
      if (event.shiftKey || event.buttons & 2) slide(before, now);
      else turnBy(now.x - before.x, now.y - before.y);
    }
  }, { signal });
  const lift = (event) => {
    fingers.delete(event.pointerId);
    if (event.type === 'pointerup' && pressed && !fingers.size) tapped(pointAt(event.clientX, event.clientY));
    pressed = null;
  };
  surface.addEventListener('pointerup', lift, { signal });
  surface.addEventListener('pointercancel', lift, { signal });
  surface.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });

  // Browsers report a trackpad pinch as a wheel with the Control key, in smaller numbers.
  surface.addEventListener('wheel', (event) => {
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 30 : 1;
    const amount = Math.min(120, Math.max(-120, event.deltaY * lines)) * (event.ctrlKey ? 0.009 : 0.0012);
    zoom(Math.exp(amount), event.clientX, event.clientY);
  }, { signal, passive: false });

  // Safari on a Mac has its own events for that pinch. An iPhone sends them for two fingers too,
  // but those are already handled.
  let pinched = 1;
  const pinch = (event) => {
    event.preventDefault();
    if (event.type === 'gesturechange' && !fingers.size) zoom(pinched / event.scale, event.clientX, event.clientY);
    pinched = event.scale;
  };
  surface.addEventListener('gesturestart', pinch, { signal });
  surface.addEventListener('gesturechange', pinch, { signal });

  // Arrow keys turn and tilt, with Shift they slide, and plus and minus zoom.
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const ZOOMS = { '+': 0.88, '=': 0.88, '-': 1 / 0.88, _: 1 / 0.88 };
  surface.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return; // leave the browser's own shortcuts alone
    const step = size.height * 0.04;
    if (ARROWS[event.key]) {
      const [x, y] = ARROWS[event.key].map((way) => way * step);
      const [left, top] = middle();
      if (event.shiftKey) slide({ x: left + x, y: top + y }, { x: left, y: top });
      else turnBy(-x, -y);
    } else if (ZOOMS[event.key]) zoom(ZOOMS[event.key], ...middle());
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
      go(moved ? {} : home, false); // a view that somebody chose stays
    },
    // Start somewhere else than at home
    startAt(next) {
      go(next);
    },
    goHome(quickly) {
      const turn = home.turn + Math.round((view.turn - home.turn) / (2 * Math.PI)) * 2 * Math.PI; // the short way around
      moved = false;
      if (quickly) {
        go(home, false);
        return;
      }
      gliding = { from: { ...view }, to: { ...home, turn }, since: 0 };
      changed();
    },
    // Runs before every drawing
    update(seconds) {
      if (!gliding) return;
      gliding.since = Math.min(1, gliding.since + seconds / HOME_SECONDS);
      const { from, to, since } = gliding;
      const share = since * since * (3 - 2 * since);
      if (since === 1) gliding = null;
      go(Object.fromEntries(Object.keys(from).map((part) => [part, from[part] + (to[part] - from[part]) * share])), false);
    },
    get view() { return view; },
  };
}
