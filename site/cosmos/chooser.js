// On a phone, Austin Energy and LCRA are closer together than a fingertip is wide. If
// a tap could mean more than one star, this offers all of them by name.

import { formatPrice } from '../js/scale.js';

const FINGER = 16; // pixels a tap can be off by and still have meant the farther star

// near is a list of { i, distance }, closest first. Which of them could a tap mean?
export const couldMean = (near) => near.filter(({ distance }) => distance - near[0].distance < FINGER).map(({ i }) => i);

export function createChooser(box, zones, onChoose, signal) {
  function hide() {
    box.hidden = true;
  }

  // Listen in the "capture" step, which comes first, so a tap that closes this
  // doesn't also pick a star.
  document.addEventListener('pointerdown', (event) => {
    if (!box.hidden && !box.contains(event.target)) hide();
  }, { signal, capture: true });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  }, { signal });

  return {
    hide,
    offer(stars, prices, x, y) {
      box.replaceChildren(
        ...stars.map((i) => {
          const button = document.createElement('button');
          button.type = 'button';
          const price = document.createElement('strong');
          price.textContent = formatPrice(prices[i]);
          button.append(`${zones[i].name} `, price);
          button.addEventListener('click', () => {
            hide();
            onChoose(i);
          });
          return button;
        }),
      );
      box.hidden = false;
      const { offsetWidth: width, offsetHeight: height } = box;
      const left = Math.min(Math.max(8, x - width / 2), window.innerWidth - width - 8);
      const top = y - height - 28 > 60 ? y - height - 28 : y + 28; // above the finger if there's room
      box.style.transform = `translate(${left}px, ${top}px)`;
      box.firstChild.focus({ preventScroll: true });
    },
  };
}
