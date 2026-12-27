// The camera. On the map you can drag, zoom and turn it, and it glides to a star or
// back out to all of Texas. On the home page it only rocks a few degrees.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { whenLeaving } from '../js/leaving.js';
import { setSlide, stage } from '../sky/sky.js';

const VIEW_ANGLE = 34; // degrees the camera sees from top to bottom

// Where the camera sits. It looks at the ground just north of the middle of Texas,
// from the south and above, which leaves room at the top for tall stars. The tilt is
// in radians from straight down. A tall phone screen gets a steeper view, which makes
// Texas fill more of it.
const MIDDLE = new THREE.Vector3(0, 0, -0.4);
const TILT = 0.93;
const TILT_TALL = 0.62;
const TURN = 0.04;

// On the home page: a few degrees back and forth, once every 26 seconds.
const ROCK = 0.09;
const ROCK_SECONDS = 26;

// The middle of the screen has to stay inside this circle. Every spot in it is
// within 1.2 map units of Texas, and even the closest zoom shows more than that.
const PAN_CENTER = new THREE.Vector3(1, 0, -0.2);
const PAN_REACH = 4;
const CLOSEST = 1 / 4; // of the distance where all of Texas fits
const FARTHEST = 1.3;
const AT_A_STAR = 0.52;
const FULL_TURN = 240; // seconds, when the map turns by itself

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

export function createView() {
  const { camera, motion } = stage;
  camera.fov = VIEW_ANGLE;

  const target = MIDDLE.clone(); // the spot the camera looks at
  const seat = new THREE.Spherical(30, TILT, TURN - 0.35); // where it sits, seen from there
  let turned = 0; // every turn so far added up, for the sky behind
  let size = stage.size;
  let insets = { top: 0, right: 0, bottom: 0, left: 0 }; // edges covered by words and buttons
  const shift = { x: 0, y: 0 }; // pixels between the screen's middle and the free part's middle
  let scrolled = 0; // pixels the page has scrolled
  let controls = null; // only on the map
  let goal = home; // where to glide to, or null once the visitor moves the camera
  let turning = false; // the map turns by itself
  let rocking = false; // the home page
  let changed = true;
  let fresh = true; // the first look doesn't need to glide

  // On a phone, Home's words leave Texas less room than the map ever has.
  const free = () => ({
    width: Math.max(200, size.width - insets.left - insets.right),
    height: Math.max(rocking ? 80 : 160, size.height - insets.top - insets.bottom),
  });

  // How far back to stand so all of Texas fits in the free part of the screen.
  // Home has no labels or controls to leave room for, so it can fill more.
  function fittingDistance() {
    const perUnit = Math.min(free().width / 12.4, free().height / (rocking ? 7.4 : 9.2)); // pixels for each map unit
    return size.height / perUnit / (2 * Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2))) + 1.5;
  }

  function home() {
    const tall = free().height > free().width;
    const rock = rocking && !motion.reduced ? Math.sin((stage.time.value / ROCK_SECONDS) * Math.PI * 2) * ROCK : 0;
    return { target: MIDDLE, radius: fittingDistance(), phi: tall ? TILT_TALL : TILT, theta: TURN + rock };
  }

  // Ease the camera toward a place. share is how much of the way to go this frame.
  function glide(to, share) {
    const theta = turning ? 0 : THREE.MathUtils.euclideanModulo(to.theta - seat.theta + Math.PI, Math.PI * 2) - Math.PI;
    const left = { radius: to.radius - seat.radius, phi: to.phi - seat.phi, theta };
    const away = target.distanceTo(to.target);
    if (Math.abs(left.radius) + away < 0.01 && Math.abs(left.phi) + Math.abs(left.theta) < 0.001) share = 1;
    for (const part of ['radius', 'phi', 'theta']) seat[part] += left[part] * share;
    target.lerp(to.target, share);
    return share < 1;
  }

  // Keep the free part of the screen centered on what the camera looks at.
  function slideOver(share) {
    const to = { x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 };
    const moving = Math.abs(to.x - shift.x) + Math.abs(to.y - shift.y) > 0.2;
    shift.x = moving ? shift.x + (to.x - shift.x) * share : to.x;
    shift.y = moving ? shift.y + (to.y - shift.y) * share : to.y;
    camera.setViewOffset(size.width, size.height, shift.x, shift.y + scrolled, size.width, size.height);
    return moving;
  }

  const sit = () => camera.position.setFromSpherical(seat).add(target);

  function takeOver() {
    goal = null;
    turning = false;
  }

  function useControls(surface, signal) {
    controls = new MapControls(camera, surface);
    controls.target = target;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    controls.screenSpacePanning = false; // slide along the ground
    controls.zoomToCursor = true;
    controls.rotateSpeed = 0.6;
    controls.minPolarAngle = 0.12;
    controls.maxPolarAngle = 1.2; // about 20 degrees above the ground
    controls.cursor.copy(PAN_CENTER);
    controls.maxTargetRadius = PAN_REACH;
    controls.addEventListener('change', () => (changed = true));

    let pressed = null;
    surface.addEventListener('pointerdown', (event) => {
      pressed = event;
      turning = false; // the slightest touch stops the map from turning
    }, { signal });
    surface.addEventListener('pointermove', (event) => {
      if (!event.buttons || !pressed) return;
      if (Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > TAP_WOBBLE) takeOver();
    }, { signal });
    surface.addEventListener('wheel', takeOver, { signal, passive: true });

    // Safari on a Mac reports a trackpad pinch with its own events. On an iPhone
    // it sends them for two fingers too, but OrbitControls already handles those.
    let pinched = 1;
    const pinch = (event) => {
      event.preventDefault(); // don't zoom the whole page
      if (controls.state !== NOT_HELD) return;
      if (event.type === 'gesturechange') controls.zoomToward(event.clientX, event.clientY, Math.log(pinched / event.scale));
      pinched = event.scale;
      takeOver();
    };
    surface.addEventListener('gesturestart', pinch, { signal });
    surface.addEventListener('gesturechange', pinch, { signal });

    // Arrow keys move the map, and plus and minus zoom it.
    const MOVES = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    const ZOOMS = { '+': -0.2, '=': -0.2, '-': 0.2 };
    surface.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return; // leave the browser's own shortcuts alone
      if (MOVES[event.key]) controls.pan(...MOVES[event.key]);
      else if (ZOOMS[event.key]) controls.zoomToward(size.width / 2 - shift.x, size.height / 2 - shift.y, ZOOMS[event.key]);
      else return;
      event.preventDefault();
      takeOver();
    }, { signal });

    whenLeaving(signal, () => {
      controls.dispose();
      controls = null;
    });
  }

  return {
    // Rock gently and take no input.
    useHome() {
      goal = home;
      rocking = true;
      turning = false;
    },

    // Let the visitor move the camera with whatever they do on this element.
    useMap(surface, signal) {
      goal = home;
      rocking = turning = false;
      scrolled = 0;
      useControls(surface, signal);
    },

    goHome() {
      goal = home;
      turning = false;
      controls.zoomLeft = 0;
    },

    // Glide in to a star. Look at the middle of its beam, so its top and its foot both
    // stay on the screen as the price moves it up and down.
    goTo(x, z, height) {
      const { phi } = home();
      goal = () => ({ target: new THREE.Vector3(x, height() / 2, z), radius: fittingDistance() * AT_A_STAR, phi, theta: TURN });
      controls.zoomLeft = 0;
    },

    // Glide back out, unless the visitor has moved the camera since.
    leaveStar() {
      if (goal) goal = home;
    },
    isHome: () => goal === home && !turning,

    // Turn the whole map around, one slow circle after another, until it's touched.
    turnSlowly(on) {
      turning = on && !motion.reduced;
      if (on) goal = home;
      changed = true;
    },
    isTurning: () => turning,

    resize(next) {
      size = next;
      camera.aspect = size.width / size.height;
      changed = true;
    },
    setInsets(next) {
      insets = next;
      changed = true;
    },
    setScroll(pixels) {
      scrolled = pixels;
      changed = true;
    },

    pixelsPerUnit: () => size.height / (2 * seat.radius * Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2))),

    // 1 when all of Texas shows, less when you zoom in.
    closeness: () => seat.radius / fittingDistance(),

    // Move one frame. Returns whether anything changed on screen.
    update(seconds) {
      const share = motion.reduced || fresh ? 1 : 1 - Math.exp(-seconds * 4.6); // about a second to settle
      fresh = false;
      const before = seat.theta;
      const sliding = slideOver(share);
      const held = controls && controls.state !== NOT_HELD;
      if (controls) seat.setFromVector3(camera.position.clone().sub(target));
      const gliding = goal && !held && glide(goal(), share);
      if (turning && !motion.reduced) seat.theta += (seconds / FULL_TURN) * Math.PI * 2;
      sit();
      if (controls) {
        controls.enableDamping = !motion.reduced;
        controls.dampingFactor = 1 - Math.exp(-seconds * 12); // the same feel at 60 and 120 frames a second
        controls.minDistance = fittingDistance() * CLOSEST;
        controls.maxDistance = fittingDistance() * FARTHEST;
        controls.update();
        seat.setFromVector3(camera.position.clone().sub(target));
      } else {
        camera.lookAt(target);
      }
      turned += THREE.MathUtils.euclideanModulo(seat.theta - before + Math.PI, Math.PI * 2) - Math.PI;
      setSlide(turned * 1.6 - target.x * 0.05, (TILT - seat.phi) * 1.2 + target.z * 0.05);
      const moved = changed || sliding || gliding || turning;
      changed = false;
      return moved;
    },
  };
}
