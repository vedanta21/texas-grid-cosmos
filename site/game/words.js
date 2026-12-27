// Everything the game says. Money and prices come in as whole cents, and power as megawatts.

import { CHARGE, FULL, HOLD, SELL } from './battery.js';
import { formatClock } from '../js/data.js';
import { formatPrice } from '../js/scale.js';

export const TRUTH = 'Real past prices, pretend battery. No power is bought or sold.';
export const GOAL = ['Buy low.', 'Sell high.', 'Beat Polaris.'];
export const KINDS = { any: 'Surprise me', calm: 'Calm wind', heat: 'Heat wave', freeze: 'Freeze', windy: 'Windy day' };
export const LEFT_OVER = 'Power needed, minus wind and sun';

// What the extra lines are, once the day is over
export const KEYS_AFTER = {
  price: '<i class="dashes"></i>Polaris\'s forecast <i class="thin"></i>Day-ahead',
  battery: '<i class="dashes"></i>Polaris\'s',
};

export const dollars = (cents) => formatPrice(cents / 100, true);
// The whole dollars that dollars() shows. A half rounds away from 0, as it does there.
export const whole = (cents) => Math.sign(cents) * Math.round(Math.abs(cents) / 100) + 0;
export const signed = (cents) => (whole(cents) > 0 ? `+${dollars(cents)}` : dollars(cents));
export const gigawatts = (megawatts) => `${Math.round(megawatts / 1000)} GW`;
export const megawattHours = (steps) => Math.round(steps * 1.25);
export const percent = (share) => `${Math.round(share * 100)}%`;

// clock lists the day's hours, because on two days a year one is missing or comes twice.
export function timeAt(minute, clock) {
  const hour = clock[Math.floor(minute / 60)];
  if (hour === undefined) return 'Midnight';
  return formatClock(hour).replace(' ', `:${String(Math.floor(minute % 60)).padStart(2, '0')} `);
}

export function lasting(minutes) {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours && `${hours} hour${hours === 1 ? '' : 's'}`, rest && `${rest} minutes`].filter(Boolean).join(' ');
}

export const welcome = (city) =>
  `Run a giant battery in ${city} for one real, hidden day. Charge it when power is cheap, and sell when it's expensive.`;
export const CLUE = 'Your clue is the faint shape. It\'s the power that wind and sun were expected to leave for other plants to make. The more is left over, the more power usually costs.';
export const RIVAL = 'runs the same battery, and planned its day from its own price forecast.';

// One short line about what the battery is doing, and what to watch for.
export function doing({ move, me, known, length }, toGo) {
  const left = length - known.turn * 15;
  if (me.level > 0 && move !== SELL && left <= 150) return `${lasting(left)} to midnight. Power still in the battery then is worth nothing.`;
  if (move === CHARGE) return `Charging. Full in ${lasting(toGo)}.`;
  if (move === SELL) return `Selling. Empty in ${lasting(toGo)}.`;
  if (me.level === FULL) return 'Full. Wait for a high price, then sell.';
  if (me.level === 0) return me.trades.length ? 'Empty. Charge again if power gets cheap.' : 'Empty. Charge when power looks cheap.';
  return 'Holding. Nothing is bought or sold.';
}

// What 15 minutes of a move would bring in at the last price. The next price can be different.
export const NAMES = { [CHARGE]: 'Charge', [HOLD]: 'Hold', [SELL]: 'Sell' };

export function compareLeft({ left, expected }) {
  if (!left.length) return 'No hour is over yet';
  const gap = Math.round(left.at(-1) / 1000) - Math.round(expected[left.length - 1] / 1000);
  return gap === 0 ? 'as expected' : `${Math.abs(gap)} ${gap > 0 ? 'more' : 'less'} than expected`;
}

export function verdict({ profit }) {
  if (whole(profit) === 0) return 'You broke even.';
  if (profit < 0) return `You lost ${dollars(-profit)}.`;
  return `You made ${dollars(profit)}.`;
}

export function shareText({ profit, share }) {
  if (share === null) return 'Nobody could have made money that day.';
  if (profit <= 0) return 'Knowing every price, you could have made the most on this list.';
  return `That's ${percent(share)} of the most anyone could have made.`;
}

export function raceText({ profit, profits: { polaris } }) {
  const gap = (whole(profit) - whole(polaris)) * 100; // of the amounts on screen, so anyone can check it
  if (gap === 0) return 'You and Polaris came out even.';
  return gap > 0 ? `You beat Polaris by ${dollars(gap)}.` : `Polaris beat you by ${dollars(-gap)}.`;
}

export const FAIRNESS = 'Polaris used its own price forecast, and the starter strategy saw the day-ahead prices, set in an auction the day before. You had neither. Your fair rival does the same thing at the same hours every day.';
export const LEAVES_OUT = 'Polaris and the starter strategy were tuned on this same year, so they probably look a little better than they should. Wear, fees and the effect of your own trades on the price are left out.';
