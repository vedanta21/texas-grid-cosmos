// The weather forecast for one hour: numbers for the map, and words for a star's panel.
//
// It's the forecast Polaris was given, made two days ahead. It covers 11 places. In
// between, every spot gets a blend of all of them, and the nearest ones count most.

import { dayOf } from './data.js';

// Open-Meteo makes these forecasts. Its license asks for this link next to them, wherever they're on show.
export const WEATHER_CREDIT = '<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>';

const FULL_SUN = 1000; // watts per square meter, about a clear summer noon

// How a place's say fades with distance: 1 / (distance² + SOFT)². The map's shader does
// the same sum. SOFT keeps a place from standing out as a dot.
export const SOFT = 0.6;

// What the map draws at this hour: how strong the sun is at each place, from 0 to 1, and
// which way the air moves, in mph toward the east and the north. null without a forecast.
export function weatherAt(file, code) {
  const i = file ? file.hours.indexOf(code) : -1;
  if (i === -1) return null;
  return {
    sun: file.sun.map((hours) => Math.min(1, (hours[i] ?? 0) / FULL_SUN)),
    wind: file.wind.map((hours, place) => blow(hours[i] ?? 0, file.wind_from[place][i] ?? 0)),
  };
}

// Forecasts say where wind comes from: 0° is the north and 90° the east. The air moves
// the other way, so a north wind blows toward the south.
export function blow(speed, from) {
  const angle = (from * Math.PI) / 180;
  return [-speed * Math.sin(angle), -speed * Math.cos(angle)];
}

// The wind at any spot on the map.
export function blend(places, winds, x, y) {
  let [east, north, total] = [0, 0, 0];
  for (let i = 0; i < places.length; i++) {
    const weight = 1 / ((x - places[i].x) ** 2 + (y - places[i].y) ** 2 + SOFT) ** 2;
    east += winds[i][0] * weight;
    north += winds[i][1] * weight;
    total += weight;
  }
  return [east / total, north / total];
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

export const compass = (degrees) => COMPASS[Math.round(degrees / 45) % 8];

// The forecast for a zone's city, like "Weather forecast for Midland, made two days ahead:
// 54°F, sun at 51% of full strength, 18 mph wind from the northwest at turbine height."
// The wind is the one 80 meters up, which is stronger than what you'd feel on the street.
export function describeWeather(places, file, city, code) {
  const place = places.findIndex(({ name }) => name === city);
  const i = file ? file.hours.indexOf(code) : -1;
  const [temperature, sun, wind, from] = [file?.temperature, file?.sun, file?.wind, file?.wind_from].map((all) => all?.[place]?.[i] ?? null);
  if (temperature === null) return `There's no weather forecast for ${dayOf(code) < '2024' ? 'days before 2024' : 'this hour'}.`;
  const parts = [`${temperature}°F`];
  if (sun > 0) parts.push(`sun at ${Math.min(100, Math.max(1, Math.round((sun / FULL_SUN) * 100)))}% of full strength`);
  if (wind !== null) parts.push(`${wind === 0 ? 'no wind' : `${wind} mph wind from the ${compass(from)}`} at turbine height`);
  return `Weather forecast for ${city}, made two days ahead: ${parts.join(', ')}.`;
}
