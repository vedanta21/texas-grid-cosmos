// A temporary page to choose the look of the 3D scene: one real day in two art directions, with a
// clock you can move. Like the game, it hands the scene only what whatIsKnown() gives for that minute.

import { MINUTES, whatIsKnown } from '../game/known.js';
import { openSky } from '../game/sky-file.js';
import { sunTimes } from '../scene/day.js';
import { openScene } from '../scene/scene.js';

const DAY = 24 * 60;
const SECONDS_FOR_A_DAY = 180;
const find = (id) => document.getElementById(id);
const asked = new URLSearchParams(location.search); // style, minute or at, and more for taking pictures and measuring

const load = async (name) => {
  const response = await fetch(new URL(name, import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${name} gave error ${response.status}`);
  return response.json();
};

async function open() {
  const [day, file, nets] = await Promise.all(['storm_day.json', '../data/skies/0.json', '../data/skies/index.json'].map(load));
  const sky = openSky(file, nets);
  const { rise, noon, set } = sunTimes(day.starts);
  const jumps = { dawn: rise + 24, noon, sunset: set - 26, night: set + 125 };

  let minute = jumps[asked.get('at')] ?? Number(asked.get('minute') ?? noon);
  let playing = false;
  let scene = null;
  let closing = null;
  let known = null;

  const show = () => {
    // Only ask again when another turn is over. The answer in between is the same.
    const turn = Math.floor(minute / MINUTES);
    if (known?.turn !== turn) known = whatIsKnown(day, sky, turn);
    scene?.setScene({ minute, known, label: 'A miniature of Texas on May 6, 2025, with that day’s recorded weather. Drag to turn it.' });
    const hour = Math.floor(minute / 60) % 24;
    find('clock').textContent = `${hour % 12 || 12}:${String(Math.floor(minute % 60)).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
    if (document.activeElement !== find('minute') || playing) find('minute').value = minute;
  };

  async function use(style) {
    closing?.abort();
    closing = new AbortController();
    scene = null;
    const { signal } = closing;
    const start = asked.get('view') && Object.fromEntries(asked.get('view').split(',').map((value, i) => [['turn', 'tilt', 'distance', 'x', 'z'][i], Number(value)]));
    try {
      const opened = await openScene(find('scene'), { start, style, signal });
      if (signal.aborted) return;
      scene = window.look.scene = opened;
      show();
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  window.look = { scene, jumps, set: (next) => ((minute = next), show()) };

  let last = 0;
  requestAnimationFrame(function tick(time) {
    const seconds = Math.min(0.1, (time - last) / 1000);
    last = time;
    if (playing) minute = (minute + (seconds * DAY) / SECONDS_FOR_A_DAY) % DAY;
    show();
    requestAnimationFrame(tick);
  });

  const setPlaying = (on) => {
    playing = on;
    find('play').textContent = on ? 'Pause' : 'Play';
  };
  setPlaying(asked.has('play'));
  find('play').addEventListener('click', () => setPlaying(!playing));
  find('reset').addEventListener('click', () => scene?.resetView());
  find('minute').addEventListener('input', () => (minute = Math.min(DAY - 0.01, Number(find('minute').value))));
  for (const button of document.querySelectorAll('[data-jump]')) {
    button.addEventListener('click', () => {
      setPlaying(false);
      minute = jumps[button.dataset.jump];
    });
  }

  const report = (error) => {
    console.error(error);
    find('problem').hidden = false;
    find('problem').textContent = `The scene didn’t open: ${error.message}`;
  };
  const style = asked.get('style') ?? 'storybook';
  for (const choice of document.querySelectorAll('[name="style"]')) {
    choice.checked = choice.value === style;
    choice.addEventListener('change', () => use(choice.value).catch(report));
  }

  setInterval(() => {
    if (!scene || asked.has('measure')) return;
    const { frames, average, slowest1 } = scene.speed();
    if (frames >= 30) find('speed').textContent = `${Math.round(1000 / average)} frames a second\nslowest 1%: ${slowest1.toFixed(1)} ms apart`;
  }, 500);
  await use(style);
  if (asked.has('measure')) {
    window.look.measured = import('./measure.js').then(({ measure }) => measure(scene, asked, (next) => ((minute = next), show())));
    window.look.measured.then((lines) => (find('speed').textContent = lines.join('\n')));
  }
}

open().catch((error) => {
  console.error(error);
  find('problem').hidden = false;
  find('problem').textContent = `The scene didn’t open: ${error.message}`;
});
