// Finds the hours when wind and sun can cover the most of what the grid needs, and
// puts them into words.
//
// Nothing here loads or draws anything, so the tests can check every answer by hand.
// forecast is ERCOT's own, with demand, wind and solar in megawatts for each hour.

import { lowestHours, nameHours } from './hours.js';

const average = (numbers) => numbers.reduce((total, number) => total + number, 0) / numbers.length;

// How much of each hour's demand wind and sun could cover, in percent.
export function coverage({ demand, wind, solar }) {
  const percent = (megawatts) => megawatts.map((amount, hour) => (100 * amount) / demand[hour]);
  return {
    wind: percent(wind),
    sun: percent(solar),
    both: percent(wind.map((amount, hour) => amount + solar[hour])),
  };
}

// The cleanest hours, and the average share over them and over the whole day.
export function cleanestHours(forecast, hoursNeeded, backToBack) {
  const { wind, both } = coverage(forecast);
  // The least uncovered is the most covered. Whole hundredths of a percent keep ties exact.
  const uncovered = both.map((share) => -Math.round(share * 100));
  const hours = lowestHours(uncovered, hoursNeeded, backToBack);
  const over = (shares) => average(hours.map((hour) => shares[hour]));
  return { hours, both: over(both), wind: over(wind), day: average(both) };
}

// When Polaris expects the same job to be cheapest, to follow its name in a sentence.
// prices are its forecasts for the day. With any of them missing, there's nothing fair to say.
export function describeExpected(codes, prices, cleanest, backToBack, zoneName) {
  const count = cleanest.length;
  if (prices.length !== codes.length || prices.includes(null) || count === codes.length) return '';
  const cents = prices.map((price) => Math.round(price * 100));
  const cheapest = lowestHours(cents, count, backToBack);
  const same = cheapest.every((hour, i) => hour === cleanest[i]);
  return `expects power in the ${zoneName} zone to be cheapest ${same ? 'then too' : `from ${nameHours(codes, cheapest)}`}.`;
}

// Whole percents whose parts add up to the total on the screen.
export function roundShares(both, wind) {
  const total = Math.round(both);
  const windy = Math.min(total, Math.round(wind));
  return { both: total, wind: windy, sun: total - windy };
}

export function describeCleanest(codes, { hours, both, wind, day }) {
  const shares = roundShares(both, wind);
  return {
    headline: `Run ${nameHours(codes, hours)}`,
    share: `${shares.both}% wind and sun`,
    wind: `${shares.wind}%`,
    sun: `${shares.sun}%`,
    day: `${Math.round(day)}%`,
    notes: shares.both > 100 ? 'Above 100% means wind and sun could make more than the grid needs.' : '',
  };
}
