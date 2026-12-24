// Turns Polaris's numbers into plain sentences.
//
// Numbers go in and words come out. Nothing is loaded or drawn, so the tests can
// hold every sentence up against the numbers behind it.

import { clockHour, formatClock, formatDay, readTime } from '../js/data.js';
import { formatPrice } from '../js/scale.js';
import { addDays } from './day.js';

const WEEKDAY = { weekday: 'long', month: 'long', day: 'numeric' };
const MONTH_DAY = { month: 'long', day: 'numeric' };

const join = (words) => new Intl.ListFormat('en-GB').format(words); // "a, b and c"
const inCents = (dollars) => Math.round(dollars * 100);

// Sentences use whole dollars, and cents only below $1.
const rough = (dollars) => formatPrice(dollars, Math.abs(dollars) >= 1);

export const signed = (dollars, format = formatPrice) => `${dollars > 0 ? '+' : ''}${format(dollars)}`;

// --- Hours ---

// 12 AM and 12 PM are easy to mix up, so they get names.
const nameClock = (hour) => ({ 0: 'midnight', 12: 'noon' })[hour] ?? formatClock(hour);

// codes are the day's hour codes. In fall, 1 AM happens twice, so say which one.
export function nameHour(code, codes) {
  const name = nameClock(clockHour(code));
  const alike = codes.filter((other) => clockHour(other) === clockHour(code));
  if (alike.length < 2) return name;
  return `the ${code === alike[0] ? 'first' : 'second'} ${name}`;
}

export function describeMiss(forecast, real) {
  if (forecast === null) return 'No forecast';
  if (real === null) return 'Not known';
  const cents = inCents(forecast) - inCents(real);
  if (cents === 0) return 'Exactly right';
  return `${formatPrice(Math.abs(cents) / 100)} too ${cents > 0 ? 'high' : 'low'}`;
}

// The likely range in whole dollars, or in cents if it's narrower than $2.
export function describeRange({ low, high }) {
  if (low === null) return 'None';
  const whole = high - low >= 2;
  return `${formatPrice(low, whole)} to ${formatPrice(high, whole)}`;
}

// --- Why it said that ---

// What each group of inputs is called in a sentence. An effect says how far a group
// moved the forecast, not what the weather was: cold and heat can both raise a
// price. So these words don't claim to know.
const CAUSES = {
  'recent prices': 'recent prices',
  temperature: 'the temperature forecast',
  sunshine: 'the sunshine forecast',
  wind: 'the wind forecast',
  'day of the week': 'the day of the week',
  'time of year': 'the time of year',
};

const size = (cause) => Math.abs(cause.dollars);
const withAmount = ({ name, dollars }) => `${name} (${signed(dollars, rough)})`;

// One sentence for one hour. A forecast is the typical price for that hour plus
// what each group of inputs added or took away.
export function explainHour({ code, forecast, typical, effects }, codes) {
  if (forecast === null) return `Polaris has no forecast at ${nameHour(code, codes)}, so there's nothing to explain.`;

  const start = `At ${nameHour(code, codes)} Polaris said ${rough(forecast)}`;
  const usual = `a typical ${nameClock(clockHour(code))}`;
  const gap = (inCents(forecast) - inCents(typical)) / 100;
  const enough = Math.max(1, Math.abs(typical) / 20); // dollars; a smaller move doesn't matter much

  const causes = Object.entries(effects)
    .map(([group, dollars]) => ({ name: CAUSES[group], dollars }))
    .sort((a, b) => size(b) - size(a));
  const up = causes.filter(({ dollars }) => dollars > 0);
  const down = causes.filter(({ dollars }) => dollars < 0);

  if (Math.abs(gap) < enough) {
    if (size(causes[0]) < enough || !up.length || !down.length) {
      return `${start}, close to ${usual}, because nothing pushed it far either way.`;
    }
    return (
      `${start}, close to ${usual}, because its reasons nearly canceled out: ` +
      `${withAmount(up[0])} pushed up the most, and ${withAmount(down[0])} pulled down the most.`
    );
  }

  const [agreeing, opposing] = gap > 0 ? [up, down] : [down, up];
  const against = opposing[0];
  const twist =
    against && size(against) >= Math.max(enough, size(agreeing[0]) / 4)
      ? `, while ${against.name} ${gap > 0 ? 'pulled it down' : 'pushed it up'} (${signed(against.dollars, rough)})`
      : '';
  return (
    `${start}, ${rough(Math.abs(gap))} ${gap > 0 ? 'above' : 'below'} ${usual}, ` +
    `mostly because of ${join(mainReasons(agreeing).map(withAmount))}${twist}.`
  );
}

// Take the biggest reasons until they cover half of the whole push, so "mostly" is
// true. The second one also counts if it's at least a quarter as big as the first.
function mainReasons(causes) {
  const whole = causes.reduce((total, cause) => total + size(cause), 0);
  const chosen = [];
  let covered = 0;
  for (const cause of causes) {
    const secondCounts = chosen.length === 1 && size(cause) >= size(chosen[0]) / 4;
    if (covered >= whole / 2 && !secondCounts) break;
    chosen.push(cause);
    covered += size(cause);
  }
  return chosen;
}

// --- One day ---

// Say whether a forecast is a replay or live, in words nobody can mix up. label is
// shown in bold in front of the rest.
export function describeMode(day, about) {
  if (!about) return { label: 'No forecast.', words: 'Polaris has none for this day.' };
  const dayBefore = addDays(day, -1);
  if (about.mode === 'replay') {
    return {
      label: 'Replay.',
      words: `Polaris made this forecast later, using only what was known by 10 AM on ${formatDay(dayBefore, WEEKDAY)}.`,
    };
  }
  const [writtenDay, time] = readTime(about.issued_at);
  const auction =
    writtenDay === dayBefore
      ? 'the 10 AM auction set the real prices'
      : `the auction that sets the real prices closed at 10 AM on ${formatDay(dayBefore, WEEKDAY)}`;
  return { label: 'Live.', words: `Polaris wrote this down at ${time} on ${formatDay(writtenDay, WEEKDAY)}, before ${auction}.` };
}

// The day's average misses, from averageMisses. color is "up" for better and
// "down" for worse, and verdict always says which in a word.
export function describeDay({ polaris, yesterday }) {
  const words =
    `It missed by ${formatPrice(polaris)} on average that day. ` +
    `Yesterday's price would have missed by ${formatPrice(yesterday)}`;
  // Compare what's on the screen, so the verdict always matches it.
  const saved = inCents(yesterday) - inCents(polaris);
  if (saved > 0) return { words: `${words}, so Polaris did`, verdict: 'better', color: 'up' };
  if (saved < 0) return { words: `${words}, so Polaris did`, verdict: 'worse', color: 'down' };
  return { words: `${words}, so it's`, verdict: 'a tie', color: '' };
}

// What the shaded range means, when it was written down if that was after its
// forecast, and how it did once there are real prices.
export function describeInside(rows, promised, about) {
  const ranged = rows.filter(({ low }) => low !== null);
  if (ranged.length === 0) return '';
  const notes = [`The real price should land in the shaded range ${promised * 10} times out of 10.`];
  if (about?.range_issued_at) {
    const [[day, time], [rangeDay, rangeTime]] = [about.issued_at, about.range_issued_at].map(readTime);
    if (rangeDay !== day) notes.push(`Polaris added the range at ${rangeTime} on ${formatDay(rangeDay, WEEKDAY)}.`);
    else if (rangeTime !== time) notes.push(`Polaris added the range at ${rangeTime} that day.`);
  }
  const graded = ranged.filter(({ real }) => real !== null);
  const inside = graded.filter(({ low, high, real }) => low <= real && real <= high);
  if (graded.length > 0) notes.push(`This day, it did ${inside.length} times out of ${graded.length}.`);
  return notes.join(' ');
}

// The chance that some hour of the day tops the mark ($100), and whether one did.
export function describeSpike(rows, { chance, issuedAt, forecastIssuedAt }, mark) {
  if (chance === undefined) return '';
  const added = issuedAt && readTime(issuedAt).join() !== readTime(forecastIssuedAt).join();
  const [day, time] = added ? readTime(issuedAt) : [];
  const who = added ? `At ${time} on ${formatDay(day, WEEKDAY)}, Polaris` : 'Polaris';
  const prices = rows.map(({ real }) => real).filter((real) => real !== null);
  const start = `${who} put the chance of a price above ${formatPrice(mark, true)} at ${percent(chance)}`;
  if (prices.length < rows.length) return `${start}.`;
  const above = prices.filter((price) => price > mark).length;
  if (above === 0) return `${start}, and there was none.`;
  return `${start}, and ${above === 1 ? '1 hour' : `${above} hours`} went above it.`;
}

export function describeWait(day) {
  return (
    "The real prices aren't in yet. ERCOT, the Texas grid operator, posts them by about 1:30 PM on " +
    `${formatDay(addDays(day, -1), WEEKDAY)}.`
  );
}

// Explain whatever looks odd in the chart: a short or long day, or a gap. findSkipped
// takes an hour code and gives the day whose clocks skipped that hour, or null.
export function describeGaps(rows, findSkipped) {
  const codes = rows.map((row) => row.code);
  const notes = [];
  if (rows.length === 23) notes.push('The clocks jump ahead at 2 AM, so this day has 23 hours.');
  if (rows.length === 25) notes.push('The clocks go back at 2 AM, so 1 AM happens twice and this day has 25 hours.');

  const listHours = (some) => join(some.map((row) => nameHour(row.code, codes)));
  const blank = rows.filter((row) => row.forecast === null);
  if (blank.length > 0 && blank.length < rows.length) {
    const skipped = findSkipped(blank[0].code);
    notes.push(
      blank.length === 1 && skipped
        ? `There's no forecast at ${listHours(blank)}, because the clocks skipped that hour on ${formatDay(skipped, MONTH_DAY)} and Polaris needs its price.`
        : `There's no forecast at ${listHours(blank)}, because something Polaris needs was missing.`,
    );
  }
  const unpriced = rows.filter((row) => row.real === null);
  if (unpriced.length > 0 && unpriced.length < rows.length) notes.push(`There's no real price at ${listHours(unpriced)}.`);
  return notes.join(' ');
}

// --- The record ---

// A score holds average misses: { bot, yesterday, last_week }.
export function describeScore({ bot, yesterday, last_week: lastWeek }) {
  const [rival, name] = yesterday <= lastWeek ? [yesterday, "yesterday's price"] : [lastWeek, "last week's price"];
  const percent = Math.round((1 - bot / rival) * 100);
  if (percent > 0) return `Polaris came closest. Its misses were ${percent}% smaller than with ${name}.`;
  if (percent < 0) return `Polaris wasn't the closest. Its misses were ${-percent}% bigger than with ${name}.`;
  return `Polaris did about as well as ${name}.`;
}

const count = new Intl.NumberFormat('en-US');

// zones is the score of each zone. Every zone was graded on its own hours.
export function describeTest({ first, last, scores, zones }) {
  const each = Object.values(zones).map((zone) => zone.hours);
  const even = each.every((hours) => hours === each[0]);
  const long = { month: 'long', day: 'numeric', year: 'numeric' };
  return (
    `These are replays, not live forecasts. From ${formatDay(first, long)} to ${formatDay(last, long)}, ` +
    `all three were graded on the same ${count.format(scores.all.hours)} prices` +
    (even ? `: ${count.format(each[0])} hours in each of ${each.length} zones.` : '.')
  );
}

const percent = (share) => `${Math.round(share * 100)}%`;

// How often the likely ranges held, and how wide they were next to the same thing
// built around yesterday's price.
export function describeRanges({ all, yesterday }) {
  const width = ({ typical_width: dollars }) => rough(dollars);
  const alike = Math.abs(all.held - yesterday.held) <= 0.01;
  return (
    `It landed inside ${percent(all.held)} of the time, and a typical range was ${width(all)} wide. ` +
    (alike
      ? `Around yesterday's price, the same method needs ${width(yesterday)} to do as well.`
      : `Around yesterday's price, the same method gives ${width(yesterday)}, and the real price lands inside ${percent(yesterday.held)} of the time.`)
  );
}

export function describeRangeMonths({ months }) {
  const ranked = Object.entries(months).sort(([, a], [, b]) => a.held - b.held);
  const name = ([month]) => formatDay(`${month}-01`, { month: 'long', year: 'numeric' });
  const [worst, best] = [ranked[0], ranked.at(-1)];
  return `Its worst month was ${name(worst)}, at ${percent(worst[1].held)}, and its best was ${name(best)}, at ${percent(best[1].held)}.`;
}

// How well the chances of a price spike came true. The Brier score gets explained,
// because hardly anyone has met it.
export function describeSpikes({ groups }) {
  const farthest = Math.max(...groups.map(({ said, happened }) => Math.abs(said - happened)));
  return (
    'Each row is a group of days that got about the same chance. The star is what Polaris said, and the dot is how often it ' +
    `happened. They're never more than ${Math.ceil(farthest * 100)} points apart.`
  );
}

export function describeBrier({ brier: { bot, yesterday, how_often: howOften } }) {
  const [rival, name] = yesterday <= howOften ? [yesterday, 'going by the day before'] : [howOften, 'going by how often it happens'];
  return (
    `The Brier score sums that up. It's the average of the gap between the chance and what happened, squared, so lower is ` +
    `better. Polaris scored ${bot.toFixed(3)}, and ${name} scored ${rival.toFixed(3)}.`
  );
}

// The gap between two zones' prices: West Texas minus Houston. The middle gap is the one
// in the middle when a year of them is put in order, so "usually" fits it.
export function describeGapAverages({ average: { west, houston } }) {
  return (
    `Over the test year the two paid almost the same on average: ${formatPrice(west)} in West Texas and ${formatPrice(houston)} ` +
    "in Houston. Hour by hour, they part ways. When the power lines between them are full, cheap power can't get across."
  );
}

export function describeGapHour(hour, real, forecast) {
  const more = (dollars) => `${formatPrice(Math.abs(dollars))} ${dollars > 0 ? 'more' : 'less'}`;
  return `At ${hour}, West Texas usually paid ${more(real)} than Houston. Polaris usually said ${more(forecast)}.`;
}

export function describeGapRecord({ small, miss, right_side: right }) {
  return (
    `Polaris has a model just for this gap. In replays of the test year it missed by ${formatPrice(miss.bot)} on average, and going ` +
    `by the day before missed by ${formatPrice(miss.yesterday)}. When the gap was ${formatPrice(small, true)} or more, Polaris got the ` +
    `cheaper side right ${percent(right.bot)} of the time, against ${percent(right.yesterday)}.`
  );
}

// What the forecasts were worth to a battery that buys low and sells high.
export function describeBattery({ made }) {
  const { perfect, bot, ...guesses } = made;
  const ahead = bot - Math.max(...Object.values(guesses));
  const dollars = (amount) => formatPrice(amount, true);
  return (
    `Going by Polaris, it would have made ${dollars(bot)} in a year, in the average zone. That's ${Math.round((100 * bot) / perfect)}% of what a ` +
    `perfect forecast could make, and ${dollars(Math.abs(ahead))} ${ahead < 0 ? 'less' : 'more'} than the best simple guess.`
  );
}

export function describeBatteryRules({ days, hours, kept }) {
  return (
    `The battery is simulated. It moves 1 megawatt, holds ${hours} hours of power and loses ${Math.round(100 * (1 - kept))}% on the way. ` +
    `It planned ${days} days of the test year from what was known by 10 AM the day before, then got its zone's real prices. ` +
    `A real battery would get the price at its own spot on the grid.`
  );
}

// Where that battery would have made the most. nameOf turns a zone's id into its name.
export function describeBatteryZones({ zones }, nameOf) {
  const ranked = Object.entries(zones).sort(([, a], [, b]) => b.bot - a.bot);
  const [best, worst] = [ranked[0], ranked.at(-1)].map(([id, { bot }]) => ({ name: nameOf(id), made: formatPrice(bot, true) }));
  const ahead = ranked.filter(([, { bot, yesterday, last_week, typical }]) => bot > Math.max(yesterday, last_week, typical)).length;
  const count = ahead === ranked.length ? `all ${ahead}` : `${ahead} of the ${ranked.length}`;
  return (
    `The best zone for it was ${best.name}, at ${best.made}, and the worst was ${worst.name}, at ${worst.made}. ` +
    `Polaris beat every simple guess in ${count} zones.`
  );
}

export const describeDownload = ({ rows, megabytes }) => `It's a spreadsheet with ${count.format(rows)} rows (${megabytes}\u00a0MB).`;

export function describeLive({ days, missed, scores, range }) {
  if (days.length === 0) return '';
  if (!scores) {
    const forecasts = days.length === 1 ? '1 live forecast' : `${days.length} live forecasts`;
    return `Polaris has also written down ${forecasts}. ${days.length === 1 ? 'It gets' : 'They get'} a separate grade once the real prices are out.${describeMissed(missed)}`;
  }
  const inside = range ? ` ${count.format(range.held)} of ${range.prices === scores.hours ? 'them' : count.format(range.prices)} landed in its likely ranges.` : '';
  return `Written down before each auction closed, and graded on ${count.format(scores.hours)} prices so far.${inside}${describeMissed(missed)}`;
}

// A forecast can't be written down late, so a skipped day stays skipped.
function describeMissed(days) {
  if (days.length === 0) return '';
  const names = days.map((day) => formatDay(day, { month: 'long', day: 'numeric' }));
  const which = days.length <= 2 ? names.join(' or ') : `${days.length} days, most recently ${names.at(-1)}`;
  return ` No forecast was written down in time for ${which}.`;
}

export function describeWorst({ hour, forecast, real }, zoneName) {
  return `At ${nameHour(hour, [])} in the ${zoneName} zone, it said ${rough(forecast)}. The real price was ${rough(real)}.`;
}
