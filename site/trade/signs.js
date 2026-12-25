// Each trader's own sign, drawn the same beside their name and on the chart. The shapes are
// SVG paths, around a middle at 0,0 and up to 12 units across each way.

import { STAR_PATH } from '../js/polaris.js';

// Drawn clockwise, like the star's outline. The other way round, it would cut a hole in the star.
const circle = (radius, x = 0, y = 0) =>
  `M${x - radius} ${y}a${radius} ${radius} 0 1 1 ${2 * radius} 0a${radius} ${radius} 0 1 1 ${-2 * radius} 0Z`;

const SIGNS = {
  you: { lines: circle(5) },
  polaris: { solid: STAR_PATH + circle(2.6) },
  echo: { lines: circle(3) + circle(8) },
  comet: { solid: circle(3.2, 5, -5), lines: 'M2 -1L-8 9M5 0L-1 7M0 -4L-7 3' },
  saturn: { lines: `${circle(4.5)}M9.87 -3.59A10.5 3 -20 1 0 -9.87 3.59A10.5 3 -20 1 0 9.87 -3.59Z` },
};

export function signFor(trader) {
  const { solid = '', lines = '' } = SIGNS[trader];
  return `<svg class="sign" viewBox="-12 -12 24 24" aria-hidden="true"><path class="solid" d="${solid}"/><path d="${lines}"/></svg>`;
}

// The same sign on a canvas, about 13 pixels wide
export function drawSign(pen, trader, across, down, color, strength) {
  const { solid, lines } = SIGNS[trader];
  pen.save();
  pen.translate(across, down);
  pen.scale(0.55, 0.55);
  pen.globalAlpha = strength;
  pen.fillStyle = pen.strokeStyle = color;
  pen.lineWidth = 1.8;
  if (solid) pen.fill(new Path2D(solid));
  if (lines) pen.stroke(new Path2D(lines));
  pen.restore();
}
