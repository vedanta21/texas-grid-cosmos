// What power costs in Texas right now: the newest hour that has already begun. Prices
// are set a day ahead, so the files usually reach past this moment.

import { loadIndex, loadMonth } from './data.js';
import { averageOf } from './scale.js';

const HOUR = 3600 * 1000; // milliseconds

// The exact moment an hour starts. 2026-01-26T07-06 is 7 AM in a place 6 hours behind
// UTC (the time zone computers count in), so it starts at 13:00 UTC.
export function startOf(code) {
  const [year, month, day, hour, behind] = code.split(/[-T]/).map(Number);
  return Date.UTC(year, month - 1, day, hour + behind);
}

// Of a list of hour codes in order, the last one that has begun. -1 if none has.
export const lastBegun = (hours, moment) => hours.findLastIndex((code) => startOf(code) <= moment);

export async function loadNow(moment = Date.now()) {
  const { months, zones } = await loadIndex();
  // On the last evening of a month the newest file holds only tomorrow's prices.
  for (const name of [months.at(-1), months.at(-2)]) {
    const month = await loadMonth(name);
    const at = lastBegun(month.hours, moment);
    if (at === -1) continue;
    const prices = zones.map(({ id }) => month.real[id][at]);
    const code = month.hours[at];
    return { code, prices, average: averageOf(prices), current: moment - startOf(code) < HOUR };
  }
  throw new Error("There are no prices up to now. Check this computer's clock.");
}
