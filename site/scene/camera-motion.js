// How the camera follows a hand. There are two views: aim is where the hand wants it, and shown is
// what's on the screen. Shown closes most of the gap within a few hundredths of a second, which is
// quick enough to feel like holding the land, and hides the uneven steps of a mouse or a trackpad.
//
// Damping is that closing of the gap: in equal times it always shrinks by the same share. So it looks
// the same at 30, 60 and 120 frames a second.
//
// Nothing moves by itself. After a hand lets go, the motion runs out within half a second.

import { aboveLand, withinLimits } from './view-limits.js';

const HAND = 0.035; // seconds until about two thirds of the gap is closed, while a hand holds it
const WHEEL = 0.075; // for wheels and keys, which come in larger steps
const GLIDE = 0.09; // after letting go it runs on as far as the hand would have moved in this many seconds
const BACK = 0.09; // for sliding back inside the limits
const WHEEL_REST = 0.12; // a wheel can't let go, so this long without a turn counts as that
const TRIP = 0.65; // seconds for a trip somebody asked for, like a reset
const RECENT = 80; // milliseconds of the hand's motion that say how fast it was
const PAUSED = 50; // if it stood still this long before letting go, nothing runs on

const PARTS = ['x', 'z', 'turn', 'tilt', 'distance'];
const between = (from, to, share) => Object.fromEntries(PARTS.map((part) => [part, from[part] + (to[part] - from[part]) * share]));
const same = (a, b, off = 0) => PARTS.every((part) => Math.abs(a[part] - b[part]) <= off);

// The share of a gap that closes in some seconds
export const closing = (seconds, pace) => 1 - Math.exp(-seconds / pace);

// limits is what withinLimits needs. still() says whether to leave out all easing, for reduced motion.
export function createMotion({ still = () => false } = {}) {
  let limits = null;
  let aim = null;
  let shown = null;
  let held = false; // by a mouse button or a finger
  let wheel = 0; // seconds until a wheel counts as let go
  let pace = HAND;
  let trip = null;
  let past = []; // where the aim was, for the last moments of a drag

  const inside = (view, give = 0) => withinLimits(view, limits, give);
  const settle = (view) => {
    aim = { ...view };
    shown = { ...view };
    trip = null;
  };

  return {
    get aim() { return aim; },
    get shown() { return shown; },
    setLimits(next) {
      limits = next;
      if (shown) settle(inside(shown));
    },
    // Be there at once
    jump: (view) => settle(inside({ ...(shown ?? view), ...view })),
    hold() {
      if (trip) settle(shown);
      held = true;
      pace = HAND;
      past = [];
    },
    // The hand moved. time is the event's, in milliseconds.
    drag(view, time) {
      aim = { ...aim, ...view };
      past = [...past.filter((spot) => time - spot.time <= RECENT), { time, aim }];
    },
    release(time) {
      held = false;
      const [first, last] = [past[0], past.at(-1)];
      past = [];
      if (still() || !first || time - last.time > PAUSED || last.time - first.time < 8) return;
      const share = (GLIDE * 1000) / (last.time - first.time);
      aim = between(first.aim, last.aim, 1 + share);
      pace = HAND + GLIDE; // with this, the speed right after letting go is the speed right before
    },
    // One step of a wheel or a key
    push(view) {
      if (trip) settle(shown);
      aim = { ...aim, ...view };
      wheel = WHEEL_REST;
      pace = WHEEL;
    },
    // Go somewhere in one smooth trip
    travel(view) {
      const to = inside(view);
      if (still()) settle(to);
      else trip = { from: shown, to, since: 0 };
    },
    // Move on by some seconds. Returns whether there's more to come.
    step(seconds) {
      if (trip) {
        trip.since = Math.min(1, trip.since + seconds / TRIP);
        const { from, to, since } = trip;
        const share = since ** 3 * (since * (since * 6 - 15) + 10);
        // Distances are felt as shares: from 16 to 8 is as far as from 4 to 2
        shown = aboveLand({ ...between(from, to, share), distance: from.distance * (to.distance / from.distance) ** share });
        if (since === 1) settle(to);
        return Boolean(trip);
      }
      wheel = Math.max(0, wheel - seconds);
      const goal = inside(aim);
      if (still()) {
        settle(goal);
        return false;
      }
      const outside = !same(aim, goal);
      if (!held && !wheel && outside) aim = same(aim, goal, 1e-4) ? goal : between(aim, goal, closing(seconds, BACK));
      const next = inside(aim, 1);
      shown = same(shown, next, 1e-5) ? next : aboveLand(between(shown, next, closing(seconds, pace)));
      return !same(shown, next) || (!held && !same(aim, inside(aim)));
    },
  };
}
