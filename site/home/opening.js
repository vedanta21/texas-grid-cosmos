// The opening: about 4 seconds, once per visit. Far stars come out, the zones' stars
// light up from cheapest to most expensive, the outline of Texas is drawn between
// points of light, and the nebula breathes outward. The words never wait for it, and
// any key, click or scroll skips to the end.

import { whenLeaving } from '../js/leaving.js';
import { addPart, setOpening } from '../sky/sky.js';

// When each part starts and ends, in seconds
const FAR_STARS = [0, 1.1];
const ZONE_STARS = [0.6, 2.3];
const ONE_STAR = 0.4;
const OUTLINE = [1.5, 3.5];
const NEBULA = [2.3, 4.3];
const END = 4.3;
const SKIPPING = 14; // times faster, so skipping is quick but never a flash

// How far along something is, from 0 to 1, starting fast and settling gently.
function progress(time, [start, end]) {
  const share = Math.min(1, Math.max(0, (time - start) / (end - start)));
  return 1 - (1 - share) ** 2.2;
}

export function playOpening(texas, prices, signal) {
  // Cheapest first. A star without a price goes last.
  const order = prices.map((price, i) => ({ i, price: price ?? Infinity })).sort((a, b) => a.price - b.price);
  const wait = (ZONE_STARS[1] - ZONE_STARS[0] - ONE_STAR) / (prices.length - 1);

  let time = 0;
  let speed = 1;
  function draw() {
    const lit = [];
    order.forEach(({ i }, place) => {
      const start = ZONE_STARS[0] + place * wait;
      lit[i] = progress(time, [start, start + ONE_STAR]);
    });
    texas.setOpening(lit, progress(time, OUTLINE));
    setOpening(progress(time, FAR_STARS), progress(time, NEBULA));
  }

  const stop = addPart({
    update(seconds) {
      time += seconds * speed;
      draw();
      if (time >= END) stop();
      return true;
    },
  });
  draw();

  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(event, () => (speed = SKIPPING), { signal, passive: true });
  }
  whenLeaving(signal, () => {
    stop();
    time = END;
    draw();
  });
}
