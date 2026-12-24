// The camera: dragging, zooming and turning the map, and gliding back home.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { whenLeaving } from '../js/leaving.js';

const VIEW_ANGLE = 34; // degrees the camera sees from top to bottom

// Home looks at the ground just north of the middle of Texas, from the south
// and above. That leaves room at the top for tall stars. The tilt is in radians
// from straight down. A tall phone screen gets a steeper view, which makes Texas
// fill more of it.
const HOME = new THREE.Vector3(0, 0, -0.4);
const HOME_TILT = 0.93;
const HOME_TILT_TALL = 0.62;
const HOME_TURN = 0.04;

// The middle of the screen has to stay inside this circle. Every spot in it is
// within 1.2 map units of Texas, and even the closest zoom shows more than that.
const PAN_CENTER = new THREE.Vector3(1, 0, -0.2);
const PAN_REACH = 4;
const CLOSEST = 1 / 4; // of the distance where all of Texas fits
const FARTHEST = 1.3;

export const TAP_WOBBLE = 6; // pixels a finger can slip and still be tapping, not dragging
const NOT_HELD = -1; // OrbitControls' state when no button or finger is down
const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0));

// The map controls that come with Three.js have two rough spots. A drag moves
// tilted ground less than the pointer, and each click of a mouse wheel jumps.
// This fixes both. Names starting with _ are OrbitControls' own, so check them
// again if the copy in vendor/ is ever replaced.
class MapControls extends OrbitControls {
  zoomLeft = 0; // zoom still to come. Above 0 moves away from the map.

  // Slide the map so the spot you grabbed stays under the pointer.
  _pan(right, down) {
    const from = this.groundUnder(this._panStart);
    const to = this.groundUnder(this._panEnd);
    if (this.state === NOT_HELD || !from || !to) return super._pan(right, down); // arrow keys, or no ground there

    // Far-off ground covers a lot of distance in a few pixels. Limit how fast
    // it can go, so grabbing the sky above Texas doesn't fling the map.
    const seen = 2 * this.getDistance() * Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2));
    const perPixel = seen / this.domElement.clientHeight / Math.cos(this.getPolarAngle());
    this._panOffset.add(from.sub(to).clampLength(0, 2 * perPixel * Math.hypot(right, down)));
  }

  groundUnder({ x, y }) {
    const { left, top, width, height } = this.domElement.getBoundingClientRect();
    const spot = new THREE.Vector2(((x - left) / width) * 2 - 1, 1 - ((y - top) / height) * 2);
    const caster = new THREE.Raycaster();
    caster.setFromCamera(spot, this.object);
    return caster.ray.intersectPlane(GROUND, new THREE.Vector3());
  }

  zoomToward(x, y, amount) {
    this._updateZoomParameters(x, y);
    this.zoomLeft += amount;
  }

  _handleMouseWheel({ clientX, clientY, deltaY }) {
    this.zoomToward(clientX, clientY, deltaY * 0.0012);
  }

  // Runs for every frame. Use up a share of the waiting zoom each time.
  update() {
    if (this.zoomLeft) {
      const part = this.enableDamping && Math.abs(this.zoomLeft) > 0.001 ? this.zoomLeft * this.dampingFactor : this.zoomLeft;
      this.zoomLeft -= part;
      this._scale *= Math.exp(part);
      this._performCursorZoom = true;
    }
    return super.update();
  }
}

export function createView(canvas, motion, signal) {
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 0.1, 200);
  const controls = new MapControls(camera, canvas);
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  controls.screenSpacePanning = false; // slide along the ground
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.6;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.2; // about 20 degrees above the ground
  controls.cursor.copy(PAN_CENTER);
  controls.maxTargetRadius = PAN_REACH;
  whenLeaving(signal, () => controls.dispose());

  let size = { width: 1, height: 1 };
  let insets = { top: 0, right: 0, bottom: 0, left: 0 }; // edges covered by words and buttons
  const shift = { x: 0, y: 0 }; // pixels between the screen's middle and the free part's middle
  let atHome = true; // false once the visitor moves the camera
  let changed = true;

  controls.addEventListener('change', () => (changed = true));

  let pressed = null;
  canvas.addEventListener('pointerdown', (event) => (pressed = event), { signal });
  canvas.addEventListener('pointermove', (event) => {
    if (!event.buttons || !pressed) return;
    if (Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > TAP_WOBBLE) atHome = false;
  }, { signal });
  canvas.addEventListener('wheel', () => (atHome = false), { signal, passive: true });

  // Safari on a Mac reports a trackpad pinch with its own events. On an iPhone
  // it sends them for two fingers too, but OrbitControls already handles those.
  let pinched = 1;
  const pinch = (event) => {
    event.preventDefault(); // don't zoom the whole page
    if (controls.state !== NOT_HELD) return;
    if (event.type === 'gesturechange') controls.zoomToward(event.clientX, event.clientY, Math.log(pinched / event.scale));
    pinched = event.scale;
    atHome = false;
  };
  canvas.addEventListener('gesturestart', pinch, { signal });
  canvas.addEventListener('gesturechange', pinch, { signal });

  const free = () => ({
    width: Math.max(200, size.width - insets.left - insets.right),
    height: Math.max(200, size.height - insets.top - insets.bottom),
  });

  // How far back to stand so all of Texas fits in the free part of the screen.
  function fittingDistance() {
    const perUnit = Math.min(free().width / 12.4, free().height / 9.2); // pixels for each map unit
    return size.height / perUnit / (2 * Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2))) + 1.5;
  }

  // Ease the camera toward home. share is how much of the way to go this frame.
  const seat = new THREE.Spherical(); // where the camera sits, seen from its target
  function glideHome(share) {
    seat.setFromVector3(camera.position.clone().sub(controls.target));
    const tilt = free().height > free().width ? HOME_TILT_TALL : HOME_TILT;
    const left = { radius: fittingDistance() - seat.radius, phi: tilt - seat.phi, theta: HOME_TURN - seat.theta };
    const away = controls.target.distanceTo(HOME);
    if (Math.abs(left.radius) + away < 0.01 && Math.abs(left.phi) + Math.abs(left.theta) < 0.001) share = 1;
    for (const part of ['radius', 'phi', 'theta']) seat[part] += left[part] * share;
    controls.target.lerp(HOME, share);
    camera.position.setFromSpherical(seat).add(controls.target);
    return share < 1;
  }

  // Keep the free part of the screen centered on what the camera looks at.
  function slideOver(share) {
    const goal = { x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 };
    const moving = Math.abs(goal.x - shift.x) + Math.abs(goal.y - shift.y) > 0.2;
    shift.x = moving ? shift.x + (goal.x - shift.x) * share : goal.x;
    shift.y = moving ? shift.y + (goal.y - shift.y) * share : goal.y;
    camera.setViewOffset(size.width, size.height, shift.x, shift.y, size.width, size.height);
    return moving;
  }

  // Arrow keys move the map, and plus and minus zoom it.
  const MOVES = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
  const ZOOMS = { '+': -0.2, '=': -0.2, '-': 0.2 };
  canvas.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return; // leave the browser's own shortcuts alone
    if (MOVES[event.key]) controls.pan(...MOVES[event.key]);
    else if (ZOOMS[event.key]) controls.zoomToward(size.width / 2 - shift.x, size.height / 2 - shift.y, ZOOMS[event.key]);
    else return;
    event.preventDefault();
    atHome = false;
  }, { signal });

  return {
    camera,

    resize(width, height) {
      size = { width, height };
      camera.aspect = width / height;
    },

    setInsets(next) {
      insets = next;
    },

    goHome() {
      atHome = true;
      controls.zoomLeft = 0;
    },

    // 1 at home, less when you zoom in.
    closeness: () => controls.getDistance() / fittingDistance(),

    // Move one frame. Returns whether anything changed on screen.
    update(seconds) {
      const share = motion.reduced ? 1 : 1 - Math.exp(-seconds * 7);
      controls.enableDamping = !motion.reduced;
      controls.dampingFactor = 1 - Math.exp(-seconds * 12); // the same feel at 60 and 120 frames a second
      controls.minDistance = fittingDistance() * CLOSEST;
      controls.maxDistance = fittingDistance() * FARTHEST;
      const sliding = slideOver(share);
      const gliding = atHome && controls.state === NOT_HELD && glideHome(share);
      controls.update();
      const moved = changed || sliding || gliding;
      changed = false;
      return moved;
    },
  };
}
