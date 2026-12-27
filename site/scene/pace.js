// Watches how long frames take, and picks how much detail the clouds can have. It moves in steps
// too small to see: down when frames come late, and slowly back up when there's room.

export const GOAL = 1000 / 60; // milliseconds between frames
const EVERY = 24; // frames between two decisions
const DOWN = 0.05;
const UP = 0.02;
const CALM = 4; // good decisions in a row before trying more detail
const WAIT = 40; // decisions before trying again what was too much, about 16 seconds. It doubles each time

export function createPace({ detail = 0.7 } = {}) {
  const recent = new Float32Array(900); // the last 15 seconds
  let count = 0;
  let ceiling = 1; // detail that turned out to be too much
  let wait = WAIT;
  let waited = 0;
  let calm = 0;
  let since = 0;
  let late = 0;

  return {
    get detail() { return detail; },
    // between is the time since the frame before, in milliseconds. Returns whether the detail changed.
    note(between) {
      recent[count++ % recent.length] = between;
      since++;
      if (between > GOAL * 1.4) late++;
      if (since < EVERY) return false;
      const tooMuch = late > EVERY * 0.12; // one late frame can have any reason
      since = late = 0;
      const before = detail;
      if (tooMuch) {
        detail = Math.max(0, detail - DOWN);
        if (ceiling < 1) wait = Math.min(wait * 2, WAIT * 32);
        ceiling = detail;
        calm = waited = 0;
      } else {
        if (++waited > wait) [ceiling, waited] = [Math.min(1, ceiling + UP), 0];
        if (++calm >= CALM) detail = Math.min(1, ceiling, detail + UP);
      }
      return detail !== before;
    },
    forget() { // the page was hidden or stood still
      since = late = 0;
    },
    // How long recent frames took, in milliseconds. slowest5 and slowest1 are the means of the slowest 5% and 1%.
    summary() {
      const times = Array.from(recent.subarray(0, Math.min(count, recent.length))).sort((a, b) => b - a);
      const mean = (list) => list.reduce((sum, time) => sum + time, 0) / (list.length || 1);
      const slowest = (share) => mean(times.slice(0, Math.max(1, Math.round(times.length * share))));
      return { frames: times.length, average: mean(times), slowest5: slowest(0.05), slowest1: slowest(0.01), detail };
    },
  };
}
