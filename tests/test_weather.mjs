// Tests for the weather on the map: which way the wind blows, and what the panel says.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PAGE as COSMOS } from '../site/cosmos/page.js';
import { blend, blow, compass, describeWeather, WEATHER_CREDIT, weatherAt } from '../site/js/weather.js';

const FOLDER = new URL('../site/data/', import.meta.url);
const missingData = !existsSync(new URL('weather.json', FOLDER)) && 'needs the exported site data';
const load = (name) => JSON.parse(readFileSync(new URL(name, FOLDER)));
const near = (found, expected) => found.forEach((number, i) => assert.ok(Math.abs(number - expected[i]) < 1e-9, `${found} is not ${expected}`));

const PLACES = [{ name: 'Midland', x: -2, y: 1 }, { name: 'Houston', x: 4, y: -1 }];
const FILE = {
  hours: ['2026-06-01T13-05', '2026-06-01T14-05', '2026-06-01T23-05'],
  temperature: [[88, 90, null], [92, 93, 81]],
  sun: [[1040, 515, null], [3, 0, 0]],
  wind: [[20, 10, null], [0, 1, 5]],
  wind_from: [[270, 0, null], [90, 45, 359]],
};

test("Open-Meteo's link stands next to its forecasts", () => {
  assert.equal(WEATHER_CREDIT, '<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>');
  const within = (html, start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  assert.ok(within(COSMOS, '<p class="weather">', '</p>').includes(WEATHER_CREDIT)); // in a star's panel
  assert.ok(within(COSMOS, '<div class="weather-key">', '</div>').includes(WEATHER_CREDIT)); // and where the map's sun and wind are explained
  const bot = readFileSync(new URL('../site/bot/bot.js', import.meta.url), 'utf8');
  assert.ok(within(bot, '<section class="why split">', '</section>').includes('${WEATHER_CREDIT}'));
});

test('the air moves away from where the wind comes from', () => {
  near(blow(10, 0), [0, -10]); // a north wind blows south
  near(blow(10, 90), [-10, 0]); // an east wind blows west
  near(blow(10, 180), [0, 10]);
  near(blow(10, 270), [10, 0]);
  near(blow(0, 123), [0, 0]);
});

test('compass points have the closest name, all the way around', () => {
  const names = [[0, 'north'], [22, 'north'], [23, 'northeast'], [90, 'east'], [135, 'southeast'], [180, 'south'], [225, 'southwest'], [270, 'west'], [315, 'northwest'], [338, 'north'], [360, 'north']];
  for (const [degrees, name] of names) assert.equal(compass(degrees), name, `${degrees} degrees`);
});

test('each hour gives the map its sun and wind', () => {
  const first = weatherAt(FILE, '2026-06-01T13-05');
  assert.deepEqual(first.sun, [1, 0.003]); // full sun is as bright as it gets
  near(first.wind[0], [20, 0]);
  // A blank draws nothing, and an hour or a month without a forecast gives no weather at all.
  assert.deepEqual(weatherAt(FILE, '2026-06-01T23-05').sun, [0, 0]);
  assert.equal(weatherAt(FILE, '2026-06-02T00-05'), null);
  assert.equal(weatherAt(null, '2021-02-16T07-06'), null);
});

test('the nearest place counts most, and the blend never goes past the places', () => {
  const winds = [[20, 0], [-10, 5]];
  const [atMidland, halfway, atHouston] = [[-2, 1], [1, 0], [4, -1]].map(([x, y]) => blend(PLACES, winds, x, y));
  near(halfway, [5, 2.5]); // the same distance from both, so exactly their average
  assert.ok(atMidland[0] > 19.5 && atHouston[0] < -9.5);
  for (let x = -6; x <= 6; x += 0.5) {
    const [east, north] = blend(PLACES, winds, x, 3);
    assert.ok(east <= 20 && east >= -10 && north >= 0 && north <= 5);
  }
});

test('the panel puts the forecast into words', () => {
  const say = (city, code) => describeWeather(PLACES, FILE, city, code);
  assert.equal(say('Midland', '2026-06-01T13-05'), 'Weather forecast for Midland, made two days ahead: 88°F, sun at 100% of full strength, 20 mph wind from the west at turbine height.');
  assert.equal(say('Houston', '2026-06-01T13-05'), 'Weather forecast for Houston, made two days ahead: 92°F, sun at 1% of full strength, no wind at turbine height.');
  assert.equal(say('Houston', '2026-06-01T23-05'), 'Weather forecast for Houston, made two days ahead: 81°F, 5 mph wind from the north at turbine height.');
  assert.equal(say('Midland', '2026-06-01T23-05'), "There's no weather forecast for this hour.");
  assert.equal(describeWeather(PLACES, null, 'Midland', '2021-02-16T07-06'), "There's no weather forecast for days before 2024.");
});

test('every real hour can be drawn and described', { skip: missingData }, () => {
  const { places, months } = load('weather.json');
  const cities = load('index.json').zones.map(({ city }) => city);
  for (const city of cities) assert.ok(places.some(({ name }) => name === city), `${city} has no forecast`);
  assert.deepEqual(readdirSync(FOLDER).filter((name) => /^weather-/.test(name)).sort(), months.map((month) => `weather-${month}.json`));
  let sunniest = 0;
  for (const month of months) {
    const file = load(`weather-${month}.json`);
    for (const code of file.hours) {
      const { sun, wind } = weatherAt(file, code);
      assert.ok(sun.length === places.length && wind.length === places.length);
      assert.ok(sun.every((light) => light >= 0 && light <= 1) && wind.flat().every(Number.isFinite), code);
      const hour = Number(code.slice(11, 13));
      if (hour >= 22 || hour < 5) assert.ok(sun.every((light) => light === 0), `sunshine at night: ${code}`);
      sunniest = Math.max(sunniest, ...sun);
      const told = describeWeather(places, file, cities[code.length % cities.length], code);
      assert.doesNotMatch(told, /null|undefined|NaN/);
    }
  }
  assert.ok(sunniest > 0.9);
});
