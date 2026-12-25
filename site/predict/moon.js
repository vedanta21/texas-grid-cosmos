// The moon, and the slider that moves its light.

import { STAR } from '../js/polaris.js';
import { HINT, NO, YES } from './words.js';

// The edge of the light on a moon with radius r is half an ellipse from top to bottom. When
// it's r * (2 * share - 1) wide from the middle, the lit area is exactly that share of the
// whole moon. Past half, it curves out to the right.
export function edgeOfLight(share, r) {
  const width = r * (2 * share - 1);
  return `A${Math.abs(width)} ${r} 0 0 ${width > 0 ? 1 : 0} 0 ${r}`;
}

// The lit part, as an SVG path: down the edge of the light, and back up the moon's left side,
// which is half a circle.
export const litShape = (share, r) => `M0 ${-r}${edgeOfLight(share, r)}A${r} ${r} 0 0 1 0 ${-r}Z`;

// A small plain moon, for the rows and lists of questions.
export const smallMoon = (share) => `
  <svg class="moon" viewBox="-11 -11 22 22" aria-hidden="true">
    <circle class="disc" r="10"/><path class="light" d="${litShape(share, 10)}"/><circle class="rim" r="10"/>
  </svg>`;

// The big moon, with its slider below and the calls beside it. The slider is exactly as wide
// as the moon, so its dot always sits right under the edge of the light. You can drag anywhere
// on the moon, or use the arrow keys. What you'd win or lose stands at the ends of the slider.
export const DIAL = /* html */ `
  <div class="dial">
    <input type="range" min="1" max="99" aria-label="Your chance of yes" aria-describedby="predict-question predict-clues">
    <div class="globe"></div>
    <i class="level"></i>
    <i class="plumb"></i>
    <div class="ruler">
      <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 0H100${Array.from({ length: 11 }, (_, i) => `M${i * 10} 0V${i % 5 ? 5 : 10}`).join('')}"/>
      </svg>
      <i class="gap"></i>
      <span class="its-star">${STAR}</span>
      <i class="dot"></i>
      <p class="end no"><span>${NO}</span><strong></strong></p>
      <p class="end yes"><span>${YES}</span><strong></strong></p>
    </div>
  </div>
  <div class="calls">
    <p class="hint">${HINT}</p>
    <p class="yours"><strong></strong><span>chance of yes</span></p>
    <p class="lesson"></p>
    <p class="its"><span></span><strong></strong></p>
    <p class="answer"><strong></strong><span class="closer"></span><span class="contest"></span></p>
  </div>
`;

// onSlide gets the slider's new percent every time you move it.
export function createDial(holder, onSlide, signal) {
  const find = (selector) => holder.querySelector(selector);
  const dial = find('.dial');
  const slider = find('input');
  const moon = engraveMoon(find('.globe'));
  let before = 50; // where the slider was when a drag began

  // How much of the moon is lit
  function light(percent) {
    moon.light(percent / 100);
    dial.style.setProperty('--lit', percent / 100);
  }

  // Your call: the light, the dot under its edge, and the number.
  function setYours(percent) {
    slider.value = percent;
    light(percent);
    dial.style.setProperty('--yours', percent / 100);
    find('.yours strong').textContent = `${Math.round(percent)}%`;
  }

  // Polaris's call: its star, and where its light would end on the same moon.
  function setIts(percent) {
    moon.mark(percent / 100);
    dial.style.setProperty('--its', percent / 100);
    find('.its strong').textContent = `${Math.round(percent)}%`;
  }

  const slideTo = (percent) => onSlide(Math.min(99, Math.max(1, percent)));
  const follow = (event) => {
    const { left, width } = dial.getBoundingClientRect();
    slideTo(Math.round(((event.clientX - left) / width) * 100));
  };
  const on = (target, event, action) => target.addEventListener(event, action, { signal });
  on(slider, 'input', () => slideTo(Number(slider.value)));
  on(dial, 'pointerdown', (event) => {
    if (slider.disabled || event.button !== 0) return;
    before = Number(slider.value);
    dial.setPointerCapture(event.pointerId);
    follow(event);
  });
  on(dial, 'pointermove', (event) => dial.hasPointerCapture(event.pointerId) && follow(event));
  on(dial, 'pointercancel', () => slideTo(before)); // the finger was scrolling the page
  on(dial, 'pointerup', () => slider.focus({ preventScroll: true })); // so the arrow keys can finish the job

  return { light, setYours, setIts, slider };
}

// Its lines are drawn twice: faint light ones over the whole disc, then dark ones that show
// only where the light falls. So is the line that marks Polaris's call.
function engraveMoon(globe) {
  globe.innerHTML = `
    <svg class="moon" viewBox="-101 -101 202 202" aria-hidden="true">
      <defs>
        <g id="moon-lines">
          <path fill="currentColor" d="${engrave()}"/>
          ${CRATERS.map(drawCrater).join('')}
        </g>
        <path id="moon-mark" fill="none"/>
        <clipPath id="moon-lit"><use href="#moon-light"/></clipPath>
      </defs>
      <circle class="disc" r="100"/>
      <use class="lines-in-dark" href="#moon-lines"/>
      <use class="mark-in-dark" href="#moon-mark"/>
      <path class="light" id="moon-light"/>
      <g clip-path="url(#moon-lit)">
        <use class="lines-in-light" href="#moon-lines"/>
        <use class="mark-in-light" href="#moon-mark"/>
      </g>
      <circle class="rim" r="100"/>
    </svg>`;
  const lit = globe.querySelector('.light');
  const marked = globe.querySelector('#moon-mark');
  return {
    light: (share) => lit.setAttribute('d', litShape(share, 100)),
    mark: (share) => marked.setAttribute('d', `M0 -100${edgeOfLight(share, 100)}`),
  };
}

// --- The engraving ---
//
// An engraver shades with nothing but lines. These run around the globe like the
// parallels on a map, and they swell wherever the moon is darker. All sizes here
// are measured in moon radii.

const LINES = 88;
const STEPS = 60; // points along each line
const TILT = -0.18; // how far the top leans toward you, in radians

// The dark plains: right and up from the middle, radius, and how dark.
const PLAINS = [
  [-0.3, 0.52, 0.34, 0.42],
  [0.24, 0.48, 0.21, 0.45],
  [0.44, 0.16, 0.27, 0.45],
  [0.79, 0.3, 0.14, 0.48],
  [-0.64, 0.2, 0.34, 0.3],
  [-0.56, -0.38, 0.16, 0.36],
  [-0.22, -0.3, 0.24, 0.34],
  [0.68, -0.12, 0.2, 0.36],
  [0.5, -0.3, 0.12, 0.36],
];

// Craters: right and up from the middle, and radius.
const CRATERS = [
  [-0.12, -0.7, 0.1],
  [-0.3, 0.12, 0.085],
  [-0.06, 0.82, 0.07],
  [0.17, -0.5, 0.12],
  [0.36, -0.7, 0.08],
  [-0.42, -0.64, 0.06],
  [0.05, -0.08, 0.07],
  [0.6, 0.56, 0.07],
];

const heightAt = (x, y) => Math.sqrt(Math.max(0, 1 - x * x - y * y)); // toward you, on a ball

// 0 is as bright as paper, and 1 is solid ink.
function darknessAt(x, y) {
  const z = heightAt(x, y);
  let dark = 0.1 + 0.5 * (1 - z) ** 2; // darker toward the edge, which makes it look round
  for (const [right, up, radius, depth] of PLAINS) {
    const angle = Math.acos(Math.min(1, x * right + y * up + z * heightAt(right, up)));
    const inside = 1 - angle / radius; // 0 on the shore, 1 in the middle
    if (inside > 0) dark += depth * Math.min(1, inside * 4);
  }
  return Math.min(0.85, dark);
}

function engrave() {
  let shape = '';
  for (let line = 1; line < LINES; line++) {
    const latitude = Math.PI * (line / LINES - 0.5);
    const [flat, up] = [Math.cos(latitude), Math.sin(latitude)];
    const end = Math.acos(Math.max(-1, Math.min(1, (-up * Math.tan(TILT)) / flat))); // where it goes behind the ball
    const above = [];
    const below = [];
    for (let step = 0; step <= STEPS; step++) {
      const around = end * ((2 * step) / STEPS - 1);
      const x = flat * Math.sin(around);
      const y = up * Math.cos(TILT) - flat * Math.cos(around) * Math.sin(TILT);
      const gap = (Math.PI / LINES) * Math.abs(flat * Math.cos(TILT) + up * Math.cos(around) * Math.sin(TILT));
      const half = (gap * darknessAt(x, y)) / 2; // half the line's thickness
      above.push(`${(x * 100).toFixed(1)} ${(-(y + half) * 100).toFixed(2)}`);
      below.unshift(`${(x * 100).toFixed(1)} ${(-(y - half) * 100).toFixed(2)}`);
    }
    shape += `M${above.join('L')}L${below.join('L')}Z`;
  }
  return shape;
}

// A ring with a crescent of shadow, since the light comes from the left. Near the
// moon's edge you see a crater at a slant, so it's squashed toward the middle.
function drawCrater([right, up, radius]) {
  const angle = (Math.atan2(-up, right) * 180) / Math.PI;
  const squash = `rotate(${angle}) scale(${heightAt(right, up)} 1) rotate(${-angle})`;
  return `<g transform="translate(${right * 100} ${-up * 100}) ${squash}">
    <circle r="${radius * 100}" fill="none" stroke="currentColor" stroke-width="0.4"/>
    <path fill="currentColor" d="${litShape(0.3, radius * 100)}"/></g>`;
}
