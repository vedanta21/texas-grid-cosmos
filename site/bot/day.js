// One day of forecasts and real prices, lined up hour by hour.
//
// This file only does arithmetic. It never loads or draws anything, so its tests
// can check every answer by hand.

import { clockHour, dayOf } from '../js/data.js';

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

// The calendar day some days later, like 2026-03-01 one day after 2026-02-28.
export function addDays(day, count) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10);
}

// Make a row for every hour of the day, with null for whatever is missing. The two
// files can hold different hours: Polaris leaves some blank, and a day it has just
// forecast has no real prices yet. Either file can be null.
export function readDay(day, zone, forecasts, prices) {
  const bot = forecasts?.zones[zone];
  const codes = new Set([...(forecasts?.hours ?? []), ...(prices?.hours ?? [])].filter((code) => dayOf(code) === day));
  return [...codes].sort().map((code) => {
    const i = forecasts ? forecasts.hours.indexOf(code) : -1;
    const forecast = bot?.forecast[i] ?? null;
    return {
      code,
      hour: clockHour(code),
      forecast,
      low: bot?.low[i] ?? null, // the ends of its likely range
      high: bot?.high[i] ?? null,
      real: prices?.real[zone][prices.hours.indexOf(code)] ?? null,
      yesterday: bot?.yesterday[i] ?? null,
      typical: bot?.typical[i] ?? null,
      effects: forecast === null ? {} : pickHour(bot.effects, i),
    };
  });
}

const pickHour = (effects, i) => Object.fromEntries(Object.entries(effects).map(([group, dollars]) => [group, dollars[i]]));

// How far off Polaris was on average, and how far off yesterday's price would have
// been. Both are graded on exactly the same hours: the ones where all three prices
// are known. With no such hours, the answer is null.
export function averageMisses(rows) {
  const graded = rows.filter(({ real, forecast, yesterday }) => ![real, forecast, yesterday].includes(null));
  if (graded.length === 0) return null;
  // Prices are whole cents. Adding them up as cents keeps the total exact.
  const cents = (price) => Math.round(price * 100);
  const average = (guess) => sum(graded.map((row) => Math.abs(cents(row[guess]) - cents(row.real)))) / graded.length / 100;
  return { hours: graded.length, polaris: average('forecast'), yesterday: average('yesterday') };
}

// Polaris looks at the same hour's price 1, 2 and 7 days earlier. In spring the
// clocks skip an hour, so a few forecasts after that have nothing to look at. This
// finds the day that skipped it, or null if that isn't what happened.
export function dayThatSkipped(code, priceHours) {
  for (const daysAgo of [1, 2, 7]) {
    const earlier = addDays(dayOf(code), -daysAgo);
    const hours = priceHours.filter((other) => dayOf(other) === earlier).map(clockHour);
    if (hours.length > 0 && !hours.includes(clockHour(code))) return earlier;
  }
  return null;
}
