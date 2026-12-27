// The home page's sentences that hold numbers.

import { addDays, clockHour, dayOf, formatClock, formatDay, nameHour, readTime } from '../js/data.js';
import { countDays } from '../js/live.js';
import { averageOf, formatPrice, moodAt } from '../js/scale.js';

const MONTH_DAY = { month: 'long', day: 'numeric' };

// The first fact: tomorrow's forecast, or today's while tomorrow's can still come. It gives a
// title, some numbers with their names, and a line about when the forecast was written down.
// record comes from readRecord, and newest is the newest forecast in the same file.
export function describeTomorrow({ today, tomorrow, closed, log }, newest) {
  const [now, next] = [today, tomorrow].map((day) => log.find((entry) => entry.day === day));
  if (next || closed || !now) return tellDay('Tomorrow', tomorrow, next, newest, log);
  const told = tellDay('Today', today, now, newest, log);
  return { ...told, note: `${told.note} Tomorrow's is due by 10 AM.` };
}

function tellDay(name, day, entry, newest, log) {
  const title = `${name} in Texas: ${formatDay(day, { weekday: 'long', ...MONTH_DAY })}`;
  if (log.length === 0) return { title, numbers: [['None yet', 'Forecast']], note: "Polaris hasn't published a live forecast yet." };
  if (!entry) return { title, numbers: [['Not known', 'Forecast']], note: 'No forecast had come in when this page was last updated.' };
  if (entry.status === 'missed') {
    const dayBefore = formatDay(addDays(day, -1), MONTH_DAY);
    return { title, numbers: [['Missed', 'Forecast']], note: `No forecast was published before 10 AM on ${dayBefore}, Texas time.` };
  }

  const numbers = [[formatPrice(entry.average), 'Average forecast']];
  if (newest?.day === day) {
    const highest = Math.max(...newest.forecast.filter((price) => price !== null));
    const hour = newest.hours[newest.forecast.indexOf(highest)];
    numbers.push([formatPrice(highest), `Highest, at ${nameHour(hour, newest.hours)}`]);
    if (newest.real) numbers.push([formatPrice(averageOf(newest.real)), 'Average real price']);
  }
  const [writtenOn, time] = readTime(entry.issued_at);
  const late = entry.status === 'pending' ? ' The real prices are late.' : '';
  return { title, numbers, note: `Written down at ${time} on ${formatDay(writtenOn, MONTH_DAY)}, Texas time.${late}` };
}

// The second fact: the newest live day with a grade. scores is null if there's none yet.
export function describeLatest({ tomorrow, log }) {
  const latest = log.findLast(({ status }) => status === 'graded');
  if (!latest) return { title: 'No live day has a grade yet', scores: null };
  // Real prices come out the day before, so tomorrow can have its grade already.
  const which = latest.day === tomorrow ? ' (tomorrow)' : '';
  return { title: `Latest graded day, ${formatDay(latest.day, MONTH_DAY)}${which}`, scores: latest };
}

// This goes right next to the 12-month test, so nobody takes the test for live forecasts.
export function describeLiveSoFar(log) {
  const { graded, missed } = countDays(log);
  return `Live so far: ${graded === 1 ? '1 day' : `${graded} days`} graded, ${missed} missed.`;
}

// What the picture behind the words means, at the newest hour that has begun. It comes
// from loadNow, and current is false if that hour is already over.
export function describeSky({ code, average, current }) {
  const mood = moodAt(average);
  const price = current
    ? `Right now power costs ${formatPrice(average)} on average`
    : `At ${formatClock(clockHour(code))} on ${formatDay(dayOf(code), MONTH_DAY)}, power cost ${formatPrice(average)} on average`;
  const sky =
    mood < 0.2
      ? "so the sky is emerald. It turns crimson as prices climb."
      : mood < 0.8
        ? 'so crimson is spreading through the sky.'
        : "so the sky burns crimson. It's emerald when power is cheap.";
  return `The 8 stars are the zones of the Texas market, and lines join the ones whose prices match most often. ${price}, ${sky}`;
}
