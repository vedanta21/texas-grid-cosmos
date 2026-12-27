// What anyone can know about a hidden day at a given minute.
//
// A contract on the Desk pays one zone's average real-time price for the day. ERCOT sets a
// real price every 15 minutes, and each one counts as known when its 15 minutes are over.
//
// whatIsKnown() is the only way from a day's file to the chart, the panels, the Playbook and
// the simulated traders. It never hands over anything later, so nobody can peek. The date
// and what the contract pays come from reveal(), and only once the day is over.
//
// Prices are whole cents. Minutes count from the start of the day, so 90 is 1:30 AM.

export const QUARTER = 15; // minutes
const OPEN_HOURS = 18; // the Desk opens at 6 AM, which is 18 hours before the end on every day

// The clock hour of each hour of the day. The two days when the clocks change bring their own.
const ORDINARY = Array.from({ length: 24 }, (_, hour) => hour);
export const clockOf = ({ clock }) => clock ?? ORDINARY;

export const minutesIn = ({ quarters }) => quarters.length * QUARTER;
export const opensAt = (day) => minutesIn(day) - OPEN_HOURS * 60;

export function whatIsKnown(day, minute) {
  const over = Math.min(Math.max(Math.floor(minute / QUARTER), 0), day.quarters.length); // quarters that are over
  const hours = Math.floor(over / 4);
  return {
    minute,
    minutes: minutesIn(day),
    opens: opensAt(day),
    zone: day.zone,
    clock: clockOf(day),
    terms: day.terms, // the day's usual price and what trading costs, fixed before it begins
    auction: day.auction, // hourly prices, out since about 1:30 PM the day before
    weather: day.weather, // hourly forecasts, made two days before
    expected: day.expected, // each hour's demand, wind and solar power, as our own models saw them by 7 AM the day before
    usual: day.usual, // each hour's average over the 30 days before
    quarters: day.quarters.slice(0, over), // real prices, as far as they're out
    prices: day.prices.slice(0, over + 1), // the fair price at the start of each quarter so far
    grid: Object.fromEntries(Object.entries(day.grid).map(([name, hourly]) => [name, hourly.slice(0, hours)])),
    setups: day.setups.filter(({ from }) => from <= minute),
  };
}

// The day's average real price, which is what a contract pays
export function reveal(day, minute) {
  if (!(minute >= minutesIn(day))) throw new RangeError("The day isn't over yet."); // no minute at all isn't enough either
  return { date: day.day, pays: Math.round(day.quarters.reduce((sum, price) => sum + price, 0) / day.quarters.length) };
}
