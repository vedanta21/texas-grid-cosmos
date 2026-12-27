// The conditions beside the chart: weather, grid, clock and Playbook. They show evidence and
// never advice. Everything comes from whatIsKnown(), so a panel can't show what isn't out yet.

import { keepWhole } from '../js/scale.js';
import { makeSvg } from '../js/svg.js';
import { clockLine, compared, FORECAST_NOTE, gigawatts, GRID_NOTE, playbookText, setupRecord, WEATHER_CREDIT } from './words.js';

const DARK = 50; // watts per square meter. Below this, solar farms make next to nothing.
const MOST_SETUPS = 3;

const PANELS = /* html */ `
  <button class="quiet shut" type="button" popovertarget="desk-conditions" popovertargetaction="hide">Close</button>
  <section class="hour"><h2>Clock</h2><p></p></section>
  <section class="weather"><h2>Weather <span class="small">${FORECAST_NOTE}</span></h2><div class="facts"></div><p class="small">${WEATHER_CREDIT}</p></section>
  <section class="grid"><h2>Grid</h2><div class="facts"></div><p class="small">${GRID_NOTE}</p></section>
  <section class="playbook"><h2>Playbook</h2><div></div></section>
`;

export function makePanels(root, { city, tested }) {
  root.innerHTML = PANELS;
  const find = (selector) => root.querySelector(selector);
  const fact = (parent, name) => {
    const row = document.createElement('div');
    row.className = 'fact';
    row.innerHTML = '<p class="name"></p><p class="value"><strong></strong> <span class="small"></span></p>';
    row.querySelector('.name').textContent = name;
    find(parent).append(row);
    return row;
  };
  const rows = {
    temperature: fact('.weather .facts', city),
    windForecast: fact('.weather .facts', 'Wind country'),
    demand: fact('.grid .facts', 'Demand'),
    wind: fact('.grid .facts', 'Wind power'),
    solar: fact('.grid .facts', 'Solar power'),
  };
  let shown = null; // the last hour drawn. Nothing here changes in between.

  return function show(known) {
    const hour = Math.floor(known.minute / 60);
    const setups = known.setups.filter(({ to }) => known.minute < to).slice(0, MOST_SETUPS);
    const state = `${hour} ${setups.map(({ name }) => name)}`;
    if (state === shown) return;
    shown = state;

    const { weather, usual, grid, clock } = known;
    const at = Math.min(hour, clock.length - 1);
    const dark = clock[weather.sun.findLastIndex((light) => light >= DARK)] + 1;
    find('.hour p').textContent = clockLine(clock[at], dark);

    const high = Math.max(...weather.temperature);
    fill(rows.temperature, `${weather.temperature[at]}°F`, `high of ${high}, usually ${Math.max(...usual.weather.temperature)}`);
    draw(rows.temperature, weather.temperature, usual.weather.temperature, at);
    fill(rows.windForecast, `${weather.wind[at]} mph`, `${compared(mean(weather.wind.slice(at)), mean(usual.weather.wind.slice(at)))} until midnight`);
    draw(rows.windForecast, weather.wind, usual.weather.wind, at);

    const last = grid.demand.length - 1; // the newest hour that has ended
    for (const name of ['demand', 'wind', 'solar']) {
      fill(rows[name], gigawatts(grid[name][last]), compared(grid[name][last], usual.grid[name][last], Math.max(...usual.grid[name])));
      draw(rows[name], grid[name], usual.grid[name], last);
    }
    showSetups(setups);
  };

  function fill(row, value, note) {
    row.querySelector('strong').textContent = value;
    row.querySelector('.value .small').textContent = note;
  }

  function showSetups(setups) {
    find('.playbook div').replaceChildren(...(setups.length ? setups.map(card) : [paragraph(playbookText(tested))]));
  }

  function card(setup) {
    const box = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = setup.name;
    box.append(title, paragraph(setup.rule), paragraph(setupRecord(setup)));
    return box;
  }
}

function paragraph(text) {
  const line = document.createElement('p');
  line.textContent = keepWhole(text);
  return line;
}

const mean = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;

function draw(row, values, usual, at) {
  row.querySelector('svg')?.remove();
  row.append(picture(values, usual, at));
}

// A small chart of the day: what's usual as a faint line, and this day as a bright one. It has a dot
// at now, once there is a now.
export function picture(values, usual, at = null, height = 40) {
  const width = 200;
  const top = Math.max(...values, ...usual);
  const bottom = Math.min(...values, ...usual, top - 1);
  const x = (hour) => 3 + (hour / (usual.length - 1)) * (width - 6);
  const y = (value) => height - 4 - ((value - bottom) / (top - bottom)) * (height - 8);
  const line = (numbers) => numbers.map((value, hour) => `${hour ? 'L' : 'M'}${x(hour).toFixed(1)} ${y(value).toFixed(1)}`).join('');
  const svg = makeSvg('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
  svg.append(makeSvg('path', { class: 'usual', d: line(usual) }), makeSvg('path', { class: 'today', d: line(values) }));
  if (at !== null) svg.append(makeSvg('circle', { cx: x(at), cy: y(values[at]), r: 2.5 }));
  return svg;
}
