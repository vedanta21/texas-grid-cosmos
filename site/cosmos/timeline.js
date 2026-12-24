// The slider. Behind it is the month's skyline: a bar for each hour, as tall as
// the highest price among the 8 zones.

import { dayOf, formatDay, formatHour } from '../js/data.js';
import { watchSize } from '../js/leaving.js';
import { cssColor, squeeze } from '../js/scale.js';

const LOWEST_TOP = 300; // so a calm month looks calm

export function createTimeline({ slider, skyline }, onMove, signal) {
  let month = null;
  slider.addEventListener('input', () => onMove(Number(slider.value)), { signal });
  watchSize(skyline, draw, signal);

  function draw() {
    if (!month) return;
    const scale = Math.min(window.devicePixelRatio, 2);
    const width = (skyline.width = skyline.clientWidth * scale);
    const height = (skyline.height = skyline.clientHeight * scale);
    const pen = skyline.getContext('2d');

    const highest = month.hours.map((_, i) => {
      const prices = Object.values(month.real).map((zone) => zone[i]).filter((price) => price !== null);
      return prices.length ? Math.max(...prices) : null;
    });
    const top = squeeze(Math.max(LOWEST_TOP, ...highest));

    highest.forEach((price, i) => {
      if (price === null) return;
      const left = Math.floor((i / highest.length) * width);
      const right = Math.floor(((i + 1) / highest.length) * width);
      const tall = Math.max(scale, (squeeze(price) / top) * height);
      pen.fillStyle = cssColor(price);
      pen.fillRect(left, height - tall, right - left, tall);
    });
  }

  return {
    show(nextMonth, i) {
      if (nextMonth !== month) {
        month = nextMonth;
        slider.max = month.hours.length - 1;
        draw();
      }
      slider.value = i;
      slider.setAttribute('aria-valuetext', `${formatDay(dayOf(month.hours[i]))}, ${formatHour(month.hours[i])}`);
    },
  };
}
