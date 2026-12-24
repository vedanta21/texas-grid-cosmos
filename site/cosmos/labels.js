// Each star's name, price and gap from the simple guess. They stay hidden until
// you point at a star, reach it with the keyboard, or pick it. They're real
// buttons, so keyboards and screen readers can use every star.

import { describeGap, formatPrice } from '../js/scale.js';

const GAP = 8; // pixels between a star's ring and its label
const NEAR = 10; // pixels around a star's middle that a label should keep clear

export function createLabels(holder, zones, { onChoose, onFocus, signal }) {
  const labels = zones.map((zone, i) => {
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
    holder.append(button);
    return { button, price, gap };
  });

  let space = { left: 0, top: 0, right: Infinity, bottom: Infinity };
  const between = (low, value, high) => Math.max(low, Math.min(value, high));

  return {
    setPrices(prices, guesses) {
      labels.forEach(({ price, gap }, i) => {
        price.textContent = prices[i] === null ? 'No price' : `${formatPrice(prices[i])} per MWh`;
        gap.textContent = describeGap(prices[i], guesses[i]);
      });
    },

    // lit is a set of star numbers. chosen is the one whose panel is open.
    show(lit, chosen) {
      labels.forEach(({ button }, i) => {
        button.classList.toggle('shown', lit.has(i));
        button.setAttribute('aria-expanded', i === chosen);
      });
    },

    // The part of the screen that isn't covered by words and buttons.
    setSpace(next) {
      space = next;
    },

    // Put each label that's showing next to its star, on the side where it hides
    // the fewest stars. If sides tie, the first one in the list wins.
    place(points) {
      labels.forEach(({ button }, i) => {
        if (!button.classList.contains('shown')) return;
        const { x, y, reach } = points[i];
        const { offsetWidth: width, offsetHeight: height } = button;
        const away = reach + GAP;
        const sides = [
          { left: x + away, top: y - height / 2 },
          { left: x - away - width, top: y - height / 2 },
          { left: x - width / 2, top: y + away },
          { left: x - width / 2, top: y - away - height },
        ].map(({ left, top }) => ({
          left: between(space.left, left, space.right - width),
          top: between(space.top, top, space.bottom - height),
        }));
        const hides = ({ left, top }) =>
          points.filter(
            (star) =>
              between(left - NEAR, star.x, left + width + NEAR) === star.x &&
              between(top - NEAR, star.y, top + height + NEAR) === star.y,
          ).length;
        const { left, top } = sides.reduce((best, side) => (hides(side) < hides(best) ? side : best));
        button.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
      });
    },
  };
}
