// The name and price beside each star. They're real buttons, so you can also
// reach every star with the keyboard.

import { watchSize } from '../js/leaving.js';
import { formatPrice } from '../js/scale.js';

const GAP = 15; // pixels between a star and its label

export function createLabels(holder, zones, onChoose, signal) {
  // On a small screen, use shorter names and whole dollars. The panel has the cents.
  const small = window.matchMedia('(max-width: 599px)');

  const labels = zones.map((zone, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'label';
    const name = document.createElement('span');
    const price = document.createElement('strong');
    button.append(name, ' ', price);
    button.addEventListener('click', () => onChoose(i), { signal });
    holder.append(button);
    return { button, name, price, width: 0, height: 0, spot: 0 };
  });

  function measure() {
    for (const label of labels) {
      label.width = label.button.offsetWidth;
      label.height = label.button.offsetHeight;
    }
  }
  document.fonts.ready.then(measure);

  let edges = { left: 0, top: 0, right: Infinity, bottom: Infinity };
  let blocked = [];
  watchSize(holder, measure, signal);

  let prices = zones.map(() => null);
  function write() {
    labels.forEach((label, i) => {
      label.name.textContent = small.matches ? zones[i].name.replace(' Energy', '') : zones[i].name;
      label.price.textContent = formatPrice(prices[i], small.matches);
    });
    measure();
  }
  small.addEventListener('change', write, { signal });

  return {
    setPrices(next) {
      prices = next;
      write();
    },

    choose(chosen) {
      labels.forEach((label, i) => label.button.setAttribute('aria-pressed', i === chosen));
    },

    // Where labels can go: inside the edges, and not over the blocked boxes.
    setSpace(nextEdges, nextBlocked) {
      edges = nextEdges;
      blocked = nextBlocked;
    },

    // Give each label the clearest of 8 spots around its star.
    place(points) {
      const taken = [...blocked];
      labels.forEach((label, i) => {
        const { x, y, visible } = points[i];
        const others = points.filter((_, j) => j !== i);
        const scores = spotsAround(x, y, label).map((box, spot) => {
          // Earlier spots are nicer. Staying put avoids labels that flicker.
          const habit = spot * 25 - (spot === label.spot ? 60 : 0);
          return habit + clutter(box, taken, others);
        });
        label.spot = scores.indexOf(Math.min(...scores));
        const box = spotsAround(x, y, label)[label.spot];
        if (visible) taken.push(box);
        label.button.style.transform = `translate(${box.left.toFixed(1)}px, ${box.top.toFixed(1)}px)`;
        label.button.style.visibility = visible ? 'visible' : 'hidden';
      });
    },
  };

  // How bad a spot is: leaving the screen or covering words is worst, then
  // covering another star.
  function clutter(box, taken, stars) {
    let score = 0;
    for (const other of taken) {
      const wide = Math.min(box.right, other.right) - Math.max(box.left, other.left);
      const tall = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
      if (wide > 0 && tall > 0) score += 300 + wide * tall;
    }
    const outside =
      Math.max(0, edges.left - box.left) + Math.max(0, box.right - edges.right) +
      Math.max(0, edges.top - box.top) + Math.max(0, box.bottom - edges.bottom);
    if (outside > 0) score += 500 + outside * 20;
    for (const { x, y } of stars) {
      const near = x > box.left - 6 && x < box.right + 6 && y > box.top - 4 && y < box.bottom + 4;
      if (near) score += 250;
    }
    return score;
  }
}

function spotsAround(x, y, { width, height }) {
  const right = x + GAP;
  const left = x - GAP - width;
  const spots = [
    [right, y - height / 2],
    [left, y - height / 2],
    [right - 5, y - height - 3],
    [left + 5, y - height - 3],
    [right - 5, y + 3],
    [left + 5, y + 3],
    [x - width / 2, y - GAP - height],
    [x - width / 2, y + GAP],
  ];
  return spots.map(([spotLeft, top]) => ({ left: spotLeft, top, right: spotLeft + width, bottom: top + height }));
}
