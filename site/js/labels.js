// The name and price beside each star. They're real buttons, so you can also
// reach every star with the keyboard.

import { formatPrice } from './scale.js';

const GAP = 15; // pixels between a star and its label

export function createLabels(holder, zones, onChoose) {
  const labels = zones.map((zone, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'label';
    const name = document.createElement('span');
    name.textContent = zone.name;
    const price = document.createElement('strong');
    button.append(name, ' ', price);
    button.addEventListener('click', () => onChoose(i));
    holder.append(button);
    return { button, price, width: 0, height: 0 };
  });

  function measure() {
    for (const label of labels) {
      label.width = label.button.offsetWidth;
      label.height = label.button.offsetHeight;
    }
  }
  document.fonts.ready.then(measure);

  let edges = { left: 0, right: Infinity }; // the part of the screen that's free
  new ResizeObserver(measure).observe(holder);

  return {
    setPrices(prices) {
      prices.forEach((price, i) => (labels[i].price.textContent = formatPrice(price)));
      measure();
    },

    choose(chosen) {
      labels.forEach((label, i) => label.button.setAttribute('aria-pressed', i === chosen));
    },

    setEdges(next) {
      edges = next;
    },

    // Put each label next to its star, then nudge apart any that overlap.
    place(points) {
      const boxes = labels.map((label, i) => {
        const { x, y, visible } = points[i];
        // Go on the left when another star is close by on the right.
        const crowded = points.some(
          (other, j) => j !== i && other.x > x && other.x - x < label.width && Math.abs(other.y - y) < 34,
        );
        const onRight = x + GAP;
        const onLeft = x - GAP - label.width;
        const goLeft = onLeft > edges.left && (crowded || onRight + label.width > edges.right);
        const left = goLeft ? onLeft : onRight;
        return { label, visible, left, top: y - label.height / 2 };
      });

      for (let round = 0; round < 6; round++) {
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i];
            const b = boxes[j];
            const sideBySide = a.left + a.label.width < b.left || b.left + b.label.width < a.left;
            const overlap = (a.label.height + b.label.height) / 2 - Math.abs(a.top - b.top);
            if (sideBySide || overlap <= 0) continue;
            const push = (a.top <= b.top ? -1 : 1) * (overlap / 2);
            a.top += push;
            b.top -= push;
          }
        }
      }

      for (const { label, visible, left, top } of boxes) {
        label.button.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
        label.button.style.visibility = visible ? 'visible' : 'hidden';
      }
    },
  };
}
