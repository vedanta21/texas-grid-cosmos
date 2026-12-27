// The briefing before the open. The big picture is the auction's price for each hour, and the small
// ones are what was expected of the temperature, the wind and the sun. Once the day starts, the chart
// takes its place.
//
// The page draws it from what was known at midnight. By then the day has no real price and no reading
// of its own yet, so none can get in here.

import { formatPrice, keepWhole } from '../js/scale.js';
import { clockAt } from './candles.js';
import { picture } from './panels.js';
import { auctionText, BRIEFING_NOTE, compared, gigawatts, price, WEATHER_CREDIT } from './words.js';

const SMALL = 50; // how tall the small pictures are when they're 200 wide

const PAGE = /* html */ `
  <h2>Day-ahead price for each hour</h2>
  <p class="span small"></p>
  <div class="hours"><div class="ticks" aria-hidden="true"></div><ol></ol></div>
  <div class="outlook"></div>
  <p class="small">${BRIEFING_NOTE}</p>
  <p class="small">${WEATHER_CREDIT}</p>
`;

export function showBriefing(root, known) {
  const { hours, ticks, span, outlook } = briefingOf(known);
  root.innerHTML = PAGE;
  root.querySelector('.span').textContent = keepWhole(span);
  root.querySelector('.ticks').innerHTML = ticks.map(({ at, text }) => `<p style="--at: ${at}"><span>${text}</span></p>`).join('');
  root.querySelector('ol').innerHTML = hours
    .map(({ text, label, from, tall, below }) => `<li class="${below ? 'below' : ''}" style="--from: ${from}; --tall: ${tall}" title="${text}"><span class="spoken">${text}</span>${label ? `<b class="every-${label.every}" aria-hidden="true">${label.text}</b>` : ''}</li>`)
    .join('');
  root.querySelector('.outlook').replaceChildren(...outlook.map(({ name, value, note, values, usual }) => {
    const box = document.createElement('div');
    box.className = 'fact';
    box.innerHTML = `<p class="name">${name} <span class="small">${note}</span></p><p class="value"><strong>${value}</strong></p>`;
    box.append(picture(values, usual, null, SMALL));
    return box;
  }));
}

// Everything in it, as words and shares of the chart's height
export function briefingOf({ auction, clock, weather, expected, usual }) {
  const { ticks, share } = scaleOf(auction);
  const timeOf = (i) => `${clockAt(i * 60, clock)}${i && clock[i] === clock[i - 1] ? ' again' : ''}`;
  const hours = auction.map((cents, i) => {
    const [low, high] = [Math.min(cents, 0), Math.max(cents, 0)].map(share);
    const every = [12, 6, 3].find((step) => clock[i] % step === 0); // a small screen leaves out the ones for every 3 hours
    const label = every ? { text: timeOf(i).replace(/^12 PM$/, 'Noon'), every } : null;
    return { text: `${timeOf(i)}: ${price(cents)}`, label, from: low, tall: high - low, below: cents < 0 };
  });
  const at = (cents) => ({ cents, time: timeOf(auction.indexOf(cents)) });
  const power = (name, values, before) => ({ name, value: `up to ${gigawatts(Math.max(...values))}`, note: compared(sum(values), sum(before)), values, usual: before });
  return {
    hours, ticks,
    span: auctionText(at(Math.min(...auction)), at(Math.max(...auction))),
    outlook: [
      { name: 'Temperature', value: `up to ${Math.max(...weather.temperature)}°F`, note: `usually ${Math.max(...usual.weather.temperature)}`, values: weather.temperature, usual: usual.weather.temperature },
      power('Wind power', expected.wind, usual.grid.wind),
      power('Solar power', expected.solar, usual.grid.solar),
    ],
  };
}

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

// The dearest hour reaches the top, and a few round prices mark the way there. The scale always
// has $0 in it, so an hour that costs twice as much is twice as tall.
function scaleOf(prices) {
  const low = Math.min(0, ...prices) / 100;
  const high = Math.max(0, low + 1, ...prices.map((cents) => cents / 100));
  const share = (cents) => (cents / 100 - low) / (high - low);
  const rough = (high - low) / 5;
  const size = 10 ** Math.floor(Math.log10(rough));
  const gap = [1, 2, 5, 10].map((times) => times * size).find((step) => step >= rough);
  const first = Math.ceil(low / gap);
  const ticks = Array.from({ length: Math.floor(high / gap) - first + 1 }, (_, i) => (first + i) * gap || 0);
  return { share, ticks: ticks.map((dollars) => ({ at: share(dollars * 100), text: formatPrice(dollars, Number.isInteger(dollars)) })) };
}
