// Each star's name, price and gap from last week's price, written like a label in an
// atlas: a fine line draws out from the star to its words. They stay hidden until you
// point at a star, reach it with the keyboard, or pick it. They're real buttons, so
// keyboards and screen readers can use every star.

import { describeGap, formatPrice } from '../js/scale.js';

const LINE = 28; // pixels from a star's bright part to its words
const NEAR = 14; // pixels around a star's middle that a label should keep clear

export function createLabels(holder, zones, { onChoose, onFocus, signal }) {
  const labels = zones.map((zone, i) => {
    const line = document.createElement('i');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'label';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = zone.name;
    const price = document.createElement('strong');
    const gap = document.createElement('span');
    gap.className = 'gap';
    button.append(name, ' ', price, ' ', gap);
    button.addEventListener('click', () => onChoose(i), { signal });
    button.addEventListener('focus', () => onFocus(button.matches(':focus-visible') ? i : null), { signal });
    button.addEventListener('blur', () => onFocus(null), { signal });
    holder.append(line, button);
    return { line, button, price, gap };
  });

  let space = { left: 0, top: 0, right: Infinity, bottom: Infinity };
  const between = (low, value, high) => Math.max(low, Math.min(value, high));

  return {
    buttons: labels.map(({ button }) => button),

    setPrices(prices, guesses) {
      labels.forEach(({ price, gap }, i) => {
        price.textContent = prices[i] === null ? 'No price' : `${formatPrice(prices[i])} per MWh`;
        gap.textContent = describeGap(prices[i], guesses[i]);
      });
    },

    // lit is a set of star numbers. chosen is the one whose panel is open.
    show(lit, chosen) {
      labels.forEach(({ button, line }, i) => {
        button.classList.toggle('shown', lit.has(i));
        line.classList.toggle('shown', lit.has(i));
        button.setAttribute('aria-expanded', i === chosen);
      });
    },

    // The part of the screen that isn't covered by words and buttons.
    setSpace(next) {
      space = next;
    },

    // Put each label that's showing where it hides the fewest stars: up and to one side,
    // down and to one side, or straight above or below. The first in the list wins a tie.
    place(points) {
      labels.forEach(({ button, line }, i) => {
        if (!button.classList.contains('shown')) return;
        const { x, y, reach } = points[i];
        const { offsetWidth: width, offsetHeight: height } = button;
        const away = reach * 0.7 + LINE;
        const places = [
          { side: 1, up: -1 },
          { side: -1, up: -1 },
          { side: 1, up: 1 },
          { side: -1, up: 1 },
          { side: 0, up: -1 },
          { side: 0, up: 1 },
        ].map(({ side, up }) => ({
          side,
          up,
          left: between(space.left, [x - away - width, x - width / 2, x + away][side + 1], space.right - width),
          top: between(space.top, y + up * (away + (side ? 0 : height / 2)) - height / 2, space.bottom - height),
        }));
        // Covering its own star is the worst of all.
        const hides = ({ left, top }) =>
          points.reduce((sum, star, k) => {
            const across = between(left - NEAR, star.x, left + width + NEAR) === star.x;
            const down = between(top - NEAR, star.y, top + height + NEAR) === star.y;
            return sum + (across && down ? (k === i ? 9 : 1) : 0);
          }, 0);
        const { side, up, left, top } = places.reduce((best, spot) => (hides(spot) < hides(best) ? spot : best));
        button.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
        button.classList.toggle('on-left', side < 0);

        // The line starts just outside the star's core and ends beside the words.
        const end = {
          x: [left + width + 6, left + width / 2, left - 6][side + 1],
          y: side ? top + height / 2 : up < 0 ? top + height + 6 : top - 6,
        };
        const length = Math.hypot(end.x - x, end.y - y);
        const start = Math.min(reach * 0.5, length / 2);
        const angle = Math.atan2(end.y - y, end.x - x);
        const from = { x: x + Math.cos(angle) * start, y: y + Math.sin(angle) * start };
        line.style.width = `${(length - start).toFixed(1)}px`;
        line.style.transform = `translate(${from.x.toFixed(1)}px, ${from.y.toFixed(1)}px) rotate(${angle.toFixed(4)}rad)`;
      });
    },
  };
}
