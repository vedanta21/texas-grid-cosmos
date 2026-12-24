// Loads the price files and turns hour codes into words.
//
// An hour code looks like 2026-01-26T07-06: the date, the hour on a Texas
// clock, and how many hours Texas is behind UTC (6 in winter, 5 in summer).
// Python worked these out, so the page never does its own time zone math.

async function loadJson(name) {
  const response = await fetch(`data/${name}.json`).catch(() => {
    throw new Error("Can't reach the site's server. Run start_site.py, then reload.");
  });
  if (!response.ok) {
    throw new Error(`Couldn't load data/${name}.json (${response.status}). Run export_site_data.py, then reload.`);
  }
  return response.json();
}

export const loadIndex = () => loadJson('index');
export const loadTexas = () => loadJson('texas');

const months = new Map();

export function loadMonth(name) {
  if (!months.has(name)) {
    const loading = loadJson(name);
    loading.catch(() => months.delete(name)); // so a later try can work
    months.set(name, loading);
  }
  return months.get(name);
}

export const monthOf = (code) => code.slice(0, 7);
export const dayOf = (code) => code.slice(0, 10);
export const clockHour = (code) => Number(code.slice(11, 13));

// The calendar month right after this one, like 2026-01 after 2025-12.
export function monthAfter(name) {
  const [year, month] = name.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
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

// CST is Texas winter time and CDT is summer time.
export function formatHour(code) {
  return `${formatClock(clockHour(code))} ${code.endsWith('-06') ? 'CST' : 'CDT'}`;
}
