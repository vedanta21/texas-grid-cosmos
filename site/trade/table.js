// Everyone at the table, best first, with what they'd have if the day ended now. Press a
// rival to see its habit: its prices light up on the chart.

import { STAR } from '../js/polaris.js';
import { RIVALS } from '../market/rules.js';
import { YOU } from '../market/year.js';
import { colorOf, signedWhole } from './words.js';

const glyph = (shapes) => `<svg class="glyph" viewBox="-12 -12 24 24" aria-hidden="true">${shapes}</svg>`;

// Each trader's own mark. Polaris keeps its star.
export const GLYPHS = {
  you: glyph('<circle r="5"/>'),
  polaris: STAR.replace('class="polaris"', 'class="glyph solid"'),
  echo: glyph('<circle r="3"/><circle r="8"/>'),
  comet: glyph('<circle class="solid" cx="5" cy="-5" r="3.2"/><path d="M2-1-8 9M5 0-1 7M0-4-7 3"/>'),
  saturn: glyph('<circle r="4.5"/><ellipse rx="10.5" ry="3" transform="rotate(-20)"/>'),
};

const SLIDE = 260; // milliseconds

// onWatch gets a trader's place in the market, or null when nobody is being watched.
export function createTable(list, rivals, onWatch, signal) {
  let watched = null;
  const rows = ['you', ...rivals].map((id, trader) => {
    const row = document.createElement('li');
    const body = document.createElement(trader === YOU ? 'span' : 'button');
    body.className = 'player';
    body.innerHTML = `${GLYPHS[id]}<span class="name">${trader === YOU ? 'You' : RIVALS[id].name}</span><span class="worth"></span>`;
    if (trader !== YOU) {
      body.type = 'button';
      body.setAttribute('aria-pressed', 'false');
      body.addEventListener('click', () => watch(watched === trader ? null : trader), { signal });
    }
    row.append(body);
    return { row, body, worth: body.querySelector('.worth') };
  });
  list.replaceChildren(...rows.map(({ row }) => row));

  function watch(trader) {
    watched = trader;
    rows.forEach(({ body }, i) => i !== YOU && body.setAttribute('aria-pressed', String(i === watched)));
    onWatch(watched);
  }

  // order comes from standings(). Rows that change places slide past each other.
  function show(order, withWorth) {
    const before = rows.map(({ row }) => row.getBoundingClientRect());
    for (const { trader, worth } of order) {
      const text = rows[trader].worth;
      text.textContent = withWorth ? signedWhole(worth) : '';
      text.className = `worth ${withWorth ? colorOf(Math.abs(worth) < 50 ? 0 : worth) : ''}`;
    }
    const focused = document.activeElement;
    list.append(...order.map(({ trader }) => rows[trader].row));
    if (list.contains(focused)) focused.focus({ preventScroll: true }); // moving it took the focus away
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    rows.forEach(({ row }, i) => {
      const now = row.getBoundingClientRect();
      const [across, down] = [before[i].left - now.left, before[i].top - now.top];
      if (before[i].width === 0 || (across === 0 && down === 0)) return;
      row.animate([{ transform: `translate(${across}px, ${down}px)` }, { transform: 'none' }], { duration: SLIDE, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
    });
  }

  return { show, watch };
}
