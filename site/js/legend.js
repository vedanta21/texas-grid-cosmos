// The key: a row of small stars, drawn with the same scale as the map.

import { brightnessAt, cssColor, formatPrice, heightAt, squeeze } from './scale.js';

const PRICES = [-20, 0, 25, 50, 100, 500, 2000, 9000];
const STEP = 41; // space between stars
const GROUND = 86; // where $0 sits
const TALL = 14; // pixels for each map unit of height
const SVG = 'http://www.w3.org/2000/svg';

export function drawLegend(holder) {
  const width = STEP * PRICES.length;
  const svg = make('svg', { viewBox: `0 0 ${width} 118`, role: 'img' });
  svg.setAttribute('aria-label', `Star sizes and colors from ${formatPrice(-20)} to ${formatPrice(9000)} per megawatt-hour`);
  svg.append(make('line', { x1: 0, x2: width, y1: GROUND, y2: GROUND, class: 'ground' }));

  PRICES.forEach((price, i) => {
    const level = squeeze(price);
    const x = STEP * (i + 0.5);
    const y = GROUND - heightAt(level) * TALL;
    const color = cssColor(price);
    const size = 3.5 + brightnessAt(level) * 7;
    svg.append(
      make('line', { x1: x, x2: x, y1: GROUND, y2: y, stroke: color, class: 'stem' }),
      make('circle', { cx: x, cy: y, r: size * 0.95, fill: color, opacity: 0.22 }),
      make('path', { d: fivePoints(x, y, size), fill: color }),
    );
    const label = make('text', { x, y: 112 });
    label.textContent = `${price < 0 ? '\u2212' : ''}$${Math.abs(price).toLocaleString('en-US')}`;
    svg.append(label);
  });
  holder.append(svg);
}

function fivePoints(x, y, size) {
  const corners = [];
  for (let i = 0; i < 10; i++) {
    const reach = i % 2 ? size * 0.3 : size;
    const angle = (i * Math.PI) / 5;
    corners.push(`${(x + Math.sin(angle) * reach).toFixed(1)} ${(y - Math.cos(angle) * reach).toFixed(1)}`);
  }
  return `M${corners.join('L')}Z`;
}

function make(name, attributes) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}
