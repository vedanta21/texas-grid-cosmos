// The live record: what day it is in Texas, and what the record says about it. Home and the
// Bot tab both use this, so they can never tell two different stories.
//
// The auction for a day closes at 10 AM in Texas the day before. From then on, a day without a
// forecast is missed for good.

import { addDays, capitalize, formatDay, readTime } from './data.js';

const CLOSES = 10; // the hour in Texas when the auction for the next day closes
const LATE = 26 * 3600 * 1000; // milliseconds. The daily update should have come by then.

const TEXAS_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});

// The day and the hour on a Texas clock at some moment, wherever in the world the visitor is.
export function texasTime(moment) {
  const { year, month, day, hour } = Object.fromEntries(TEXAS_CLOCK.formatToParts(moment).map(({ type, value }) => [type, value]));
  return { day: `${year}-${month}-${day}`, hour: Number(hour) };
}

// The record as it stands at this moment: today and tomorrow in Texas, whether tomorrow's
// auction has closed, and every day since the first live one, oldest first. The page never
// decides that a day was missed. The daily job writes that down, and it's the only one that
// can tell. isOld says that the page couldn't load the newest files.
export function readRecord({ updated, live }, { moment = Date.now(), isOld = false } = {}) {
  // A visitor's clock can run behind, but it can't really be earlier than these files.
  const now = Math.max(moment, Date.parse(updated));
  const { day: today, hour } = texasTime(now);
  return { today, tomorrow: addDays(today, 1), closed: hour >= CLOSES, log: live.log, update: describeUpdate(updated, now, isOld) };
}

// When the numbers on the page are from. late is true if there should be newer ones.
export function describeUpdate(updated, moment, isOld = false) {
  const [day, time] = readTime(updated);
  const when = `${time} on ${formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}, Texas time`;
  if (isOld) return { late: true, words: `Can't reach the site's server, so there may be newer numbers. These are from ${when}.` };
  if (moment - Date.parse(updated) <= LATE) return { late: false, words: `Last updated at ${when}.` };
  return { late: true, words: `The daily update is late. These are the newest numbers there are, from ${when}.` };
}

// How many days of the record there are of each kind.
export function countDays(log) {
  const count = (wanted) => log.filter(({ status }) => status === wanted).length;
  return { graded: count('graded'), missed: count('missed'), waiting: count('waiting'), pending: count('pending') };
}

const inCents = (dollars) => Math.round(dollars * 100);

// How Polaris did next to both simple guesses, from its average miss and theirs. Each part has
// a verdict, its color, and the words after it. It compares the cents on the screen, so the
// words always match the numbers.
export function compare({ bot, yesterday, last_week: lastWeek }) {
  const against = (miss) => {
    const saved = inCents(miss) - inCents(bot);
    if (saved === 0) return { verdict: 'the same', color: '', than: 'as' };
    return saved > 0 ? { verdict: 'better', color: 'up', than: 'than' } : { verdict: 'worse', color: 'down', than: 'than' };
  };
  const [first, second] = [against(yesterday), against(lastWeek)];
  if (first.verdict === second.verdict) return [{ ...first, than: `${first.than} both` }];
  return [{ ...first, than: `${first.than} yesterday's price` }, { ...second, than: `${second.than} last week's` }];
}

// The same as HTML, like "Better than both" with the verdict in its color.
export const verdictHtml = (parts) =>
  parts.map(({ verdict, color, than }, i) => `<strong class="${color}">${i ? verdict : capitalize(verdict)}</strong> ${than}`).join(', ');
