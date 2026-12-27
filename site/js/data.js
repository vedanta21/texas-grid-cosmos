// Loads the data files and turns hour codes into words.
//
// An hour code looks like 2026-01-26T07-06: the date, the hour on a Texas
// clock, and how many hours Texas is behind UTC (6 in winter, 5 in summer).
// Python worked these out, so the page never does time zone math on a price.

// What went wrong, in words for a visitor. The hint is for whoever runs the site, and goes to
// the browser's console with the rest of the error.
const problem = (words, hint) => new Error(words, { cause: hint });

async function fetchJson(name) {
  // The site's public host lets browsers keep a file for 10 minutes without asking for it again.
  // Then a page could show one new file next to an old one. With no-cache, the browser always
  // asks whether there's a newer one first.
  const response = await fetch(`data/${name}.json`, { cache: 'no-cache' }).catch(() => {
    throw problem("Can't reach the site's server. Check your connection, then reload the page.", 'On your own computer, run start_site.py.');
  });
  if (!response.ok) {
    throw problem(
      'Some of the numbers for this page are missing. Try reloading the page in a few minutes.',
      `data/${name}.json gave error ${response.status}. export_site_data.py makes it.`,
    );
  }
  return response.json();
}

// Each file is fetched once and then shared by every tab.
const files = new Map();
const copies = new Map(); // what each file said the last time it loaded

function loadJson(name) {
  if (!files.has(name)) files.set(name, loadNewest(name));
  return files.get(name);
}

async function loadNewest(name) {
  try {
    copies.set(name, await fetchJson(name));
  } catch (error) {
    files.delete(name); // so a later try can work
    if (!copies.has(name)) throw error;
    console.error(error); // the server may be gone, but the copy from before is still good
  }
  return copies.get(name);
}

// Load every file again the next time it's needed, in case there's a newer one.
export const forgetFiles = () => files.clear();

// True if a file didn't load again, so the page only has its copy from before.
export const isOldCopy = (name) => copies.has(name) && !files.has(name);

// For a file the page can do without. If it won't load, the browser's console says why.
export const orElse = (loading, instead) =>
  loading.catch((error) => {
    console.error(error);
    return instead;
  });

export const loadIndex = () => loadJson('index');
export const loadTexas = () => loadJson('texas');
export const loadMonth = (name) => loadJson(name); // real prices, like 2026-01

// The bot's score and its forecasts. Python made these, and every file says which
// version of its shape it has, so the page never misreads a file it doesn't know.
const KNOWN_VERSION = 12;

async function loadChecked(name) {
  const contents = await loadJson(name);
  if (contents.schema_version > KNOWN_VERSION) {
    throw problem('The site was just updated, and this page is from before that. Reload it in a few minutes.', `data/${name}.json is version ${contents.schema_version}.`);
  }
  if (contents.schema_version !== KNOWN_VERSION) {
    throw problem(
      "The site is being updated, and its numbers aren't here yet. Reload the page in a few minutes.",
      `data/${name}.json is version ${contents.schema_version}, and this page needs ${KNOWN_VERSION}. export_site_data.py makes a new one.`,
    );
  }
  return contents;
}

export const loadBot = () => loadChecked('bot');
export const loadMatches = () => loadChecked('matches'); // the zones whose prices match most often
export const loadGrid = () => loadChecked('grid'); // ERCOT's own forecast of demand, wind and sun
export const loadDesk = () => loadChecked('desk/index'); // how many days the Desk can replay
export const loadDeskDay = (number) => loadChecked(`desk/${number}`);
export const loadGameDays = () => loadChecked('days/index'); // which days the battery game may pick
export const loadGameDay = (number) => loadChecked(`days/${number}`);
export const loadPlayDays = async () => (await loadChecked('play')).days; // the hidden days for Make a Market

// A month of forecasts, or null for a month from before the bot's test.
export async function loadForecasts(name) {
  const { months } = await loadBot();
  return months.includes(name) ? loadChecked(`bot-${name}`) : null;
}

// The places the weather forecasts are for, and one month of them. A month without any,
// like February 2021, gives null.
export const loadWeatherPlaces = async () => (await loadChecked('weather')).places;

export async function loadWeather(name) {
  const { months } = await loadChecked('weather');
  return months.includes(name) ? loadChecked(`weather-${name}`) : null;
}

export const monthOf = (code) => code.slice(0, 7);
export const dayOf = (code) => code.slice(0, 10);
export const clockHour = (code) => Number(code.slice(11, 13));

// The calendar month right after this one, like 2026-01 after 2025-12.
export function monthAfter(name) {
  const [year, month] = name.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

// The calendar day some days later, like 2026-03-01 one day after 2026-02-28.
export function addDays(day, count) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10);
}

export function formatDay(day, options = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) {
  const [year, month, date] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(
    Date.UTC(year, month - 1, date),
  );
}

export function formatClock(hour) {
  return `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;
}

// 12 AM and 12 PM are easy to mix up, so they get names.
export const nameClock = (hour) => ({ 0: 'midnight', 12: 'noon' })[hour] ?? formatClock(hour);

// codes are the day's hour codes. In fall, 1 AM happens twice, so say which one.
export function nameHour(code, codes) {
  const name = nameClock(clockHour(code));
  const alike = codes.filter((other) => clockHour(other) === clockHour(code));
  if (alike.length < 2) return name;
  return `the ${code === alike[0] ? 'first' : 'second'} ${name}`;
}

// Split a time like 2026-12-24T06:04:31-06:00, which is Texas time already, into its
// day and a clock time like 6:04 AM.
export function readTime(text) {
  const [, day, hour, minute] = text.match(/^([\d-]+)T(\d\d):(\d\d)/);
  return [day, `${hour % 12 || 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`];
}

// An hour's name, like "noon to 1 PM", gets a capital when it starts a line.
export const capitalize = (text) => text[0].toUpperCase() + text.slice(1);

// Never split "3 AM" or "$5 too high" over two lines.
export const keepTogether = (text) => text.replace(/ (AM|PM|high|low)\b/g, '\u00a0$1');

// CST is Texas winter time and CDT is summer time.
export function formatHour(code) {
  return `${formatClock(clockHour(code))} ${code.endsWith('-06') ? 'CST' : 'CDT'}`;
}
