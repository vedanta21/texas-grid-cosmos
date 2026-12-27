// The true story behind the three small charts on Home: a day's prices, the forecast for the
// next day, and what happened.

import { addDays, dayOf, loadBot, loadForecasts, loadIndex, loadMonth, monthOf } from '../js/data.js';

const ZONE = 'LZ_HOUSTON';
const DAYS_TO_TRY = 10;

// The newest graded day of the live record, however long ago it was, and the day before it. If
// that can't tell a whole story, it's the newest day with a forecast and a real price for every
// hour. That isn't always the last one. Three times in the week after the clocks spring forward,
// Polaris can't forecast 2 AM, because it looks that hour up on the day that skipped it.
export async function loadStory() {
  const [{ lastHour }, { live }] = await Promise.all([loadIndex(), loadBot()]);
  const newest = dayOf(lastHour);
  const graded = live.log.findLast(({ day, status }) => status === 'graded' && day <= newest);
  const lately = Array.from({ length: DAYS_TO_TRY }, (_, back) => addDays(newest, -back));
  for (const day of graded ? [graded.day, ...lately] : lately) {
    const story = await tellStory(day);
    if (story) return story;
  }
  throw new Error(`None of the last ${DAYS_TO_TRY} days has a forecast for every hour.`);
}

async function tellStory(day) {
  const before = addDays(day, -1);
  const pricesOn = async (wanted) => {
    const file = await loadMonth(monthOf(wanted));
    const hours = file.hours.filter((code) => dayOf(code) === wanted);
    return { hours, prices: hours.map((code) => file.real[ZONE][file.hours.indexOf(code)]) };
  };
  const [earlier, later, bot] = await Promise.all([pricesOn(before), pricesOn(day), loadForecasts(monthOf(day))]);
  const forecast = later.hours.map((code) => bot?.zones[ZONE].forecast[bot.hours.indexOf(code)] ?? null);
  const all = [...earlier.prices, ...later.prices, ...forecast];
  if (all.includes(null)) return null;
  return { before, day, earlier, later, forecast, mode: bot.days[day].mode, low: Math.min(0, ...all), high: Math.max(...all) };
}
