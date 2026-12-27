// How the camera follows a hand: the same at every frame rate, at rest whenever the hand is, and back
// inside the limits after it lets go.
import assert from 'node:assert/strict';
import test from 'node:test';
import { closing, createMotion } from '../site/scene/camera-motion.js';

const ring = [[-6, -6], [6, -6], [6, 6], [-6, 6], [-6, -6]];
const START = { x: 0, z: 0, turn: 0, tilt: 0.9, distance: 12 };
function begin(options) {
  const motion = createMotion(options);
  motion.setLimits({ fitting: 16, ring });
  motion.jump(START);
  return motion;
}
// Turn the view by so much every 10 milliseconds, with a frame after each
function drag(motion, { steps = 20, by = 0.02, part = 'turn' } = {}) {
  motion.hold();
  for (let i = 1; i <= steps; i++) {
    motion.drag({ [part]: motion.aim[part] + by }, i * 10);
    motion.step(0.01);
  }
  return steps * 10;
}
const run = (motion, seconds, frame = 1 / 60) => {
  let steps = 0;
  for (let time = 0; time < seconds; time += frame, steps++) if (!motion.step(frame)) break;
  return steps * frame;
};

test('damping closes the same gap in the same time at any frame rate', () => {
  const left = (frames) => (1 - closing(0.1 / frames, 0.05)) ** frames;
  assert.ok(Math.abs(left(3) - left(12)) < 1e-12);
  const at = (frame) => {
    const motion = begin();
    motion.push({ distance: 6 });
    for (let i = 0; i < Math.round(0.1 / frame); i++) motion.step(frame);
    return motion.shown.distance;
  };
  assert.ok(Math.abs(at(1 / 30) - at(1 / 120)) < 1e-9);
});

test('it answers in the very next frame, and is almost there after a tenth of a second', () => {
  const motion = begin();
  motion.hold();
  motion.drag({ turn: 0.2 }, 5);
  motion.step(1 / 60);
  assert.ok(motion.shown.turn > 0.06, `${motion.shown.turn}`);
  for (let i = 0; i < 5; i++) motion.step(1 / 60);
  assert.ok(motion.shown.turn > 0.18, `${motion.shown.turn}`);
});

test('nothing moves unless a hand does', () => {
  const motion = begin();
  assert.equal(motion.step(1 / 60), false);
  assert.deepEqual(motion.shown, START);
  drag(motion);
  motion.release(1000); // the hand stood still before it let go
  run(motion, 2);
  const { turn } = motion.shown;
  assert.ok(Math.abs(turn - 0.4) < 1e-9, `${turn}`);
  for (let i = 0; i < 100; i++) assert.equal(motion.step(1 / 60), false);
  assert.equal(motion.shown.turn, turn);
});

test('after a quick drag it runs on a little, without a jerk, and then rests', () => {
  const motion = begin();
  const end = drag(motion);
  const before = motion.shown.turn;
  motion.release(end);
  motion.step(0.01);
  const speed = motion.shown.turn - before;
  assert.ok(speed > 0.015 && speed < 0.0215, `it went on at ${speed} instead of 0.02`);
  let last = speed;
  for (let i = 0; i < 10; i++) {
    const { turn } = motion.shown;
    motion.step(0.01);
    assert.ok(motion.shown.turn - turn <= last + 1e-9, 'it only gets slower');
    last = motion.shown.turn - turn;
  }
  assert.ok(run(motion, 5) < 1.6);
  assert.ok(motion.shown.turn > 0.5 && motion.shown.turn < 0.62, `${motion.shown.turn}`);
});

test('pushed past a limit, it gives way and slides back when the hand lets go', () => {
  const motion = begin();
  motion.hold();
  motion.drag({ tilt: 3 }, 10);
  for (let i = 0; i < 60; i++) motion.step(1 / 60);
  const pushed = motion.shown.tilt;
  motion.release(500);
  run(motion, 3);
  assert.ok(motion.shown.tilt < pushed - 0.02 && motion.shown.tilt > 1.3, `${pushed} and then ${motion.shown.tilt}`);
  assert.equal(motion.step(1 / 60), false);
});

test('a reset ends at exactly that view, and a hand can catch it on the way', () => {
  const motion = begin();
  motion.jump({ x: 2, z: 1, turn: 2, tilt: 0.5, distance: 4 });
  motion.travel(START);
  run(motion, 2);
  assert.deepEqual(motion.shown, START);
  motion.jump({ distance: 4 });
  motion.travel(START);
  for (let i = 0; i < 15; i++) motion.step(1 / 60);
  const caught = motion.shown.distance;
  motion.hold();
  for (let i = 0; i < 60; i++) motion.step(1 / 60);
  assert.equal(motion.shown.distance, caught);
});

test('with reduced motion it goes there at once and never runs on', () => {
  const motion = begin({ still: () => true });
  const end = drag(motion);
  assert.ok(Math.abs(motion.shown.turn - 0.4) < 1e-9);
  motion.release(end);
  assert.equal(motion.step(1 / 60), false);
  assert.ok(Math.abs(motion.shown.turn - 0.4) < 1e-9);
  motion.travel({ ...START, distance: 5 });
  assert.equal(motion.shown.distance, 5);
});
