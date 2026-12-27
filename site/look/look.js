// A temporary page to look at the 3D scene: one real day, with a clock you can move. Like the game,
// it hands the scene only what whatIsKnown() gives for that minute.

import { MINUTES, whatIsKnown } from '../game/known.js';
import { openSky } from '../game/sky-file.js';
import { openScene } from '../scene/scene.js';

const DAY = 24 * 60;
const SECONDS_FOR_A_DAY = 180; // at 1x
const find = (id) => document.getElementById(id);
const asked = new URLSearchParams(location.search); // only for taking pictures and measuring

const load = async (name) => {
  const response = await fetch(new URL(name, import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${name} gave error ${response.status}`);
  return response.json();
};

let minute = Number(asked.get('minute') ?? 600);
let playing = !asked.has('paused');
let speed = Number(asked.get('speed') ?? 1);

async function open() {
  const [day, file, nets] = await Promise.all(['storm_day.json', '../data/skies/0.json', '../data/skies/index.json'].map(load));
  const sky = openSky(file, nets);
  const start = asked.get('view') && Object.fromEntries(asked.get('view').split(',').map((value, i) => [['turn', 'tilt', 'distance', 'x', 'z'][i], Number(value)]));
  const scene = await openScene(find('scene'), { start });

  // Only ask again when another turn is over. The answer in between is the same.
  let known = null;
  const show = () => {
    const turn = Math.floor(minute / MINUTES);
    if (known?.turn !== turn) known = whatIsKnown(day, sky, turn);
    scene.setScene({ minute, known, label: 'Texas from above on May 6, 2025, with that day’s recorded weather. Drag to turn it.' });
    const hour = Math.floor(minute / 60) % 24;
    find('clock').textContent = `${hour % 12 || 12}:${String(Math.floor(minute % 60)).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
    if (document.activeElement !== find('minute') || playing) find('minute').value = minute;
  };

  let last = 0;
  requestAnimationFrame(function tick(time) {
    const seconds = Math.min(0.1, (time - last) / 1000);
    last = time;
    if (playing) minute = (minute + (seconds * speed * DAY) / SECONDS_FOR_A_DAY) % DAY;
    show();
    requestAnimationFrame(tick);
  });

  const setPlaying = (on) => {
    playing = on;
    find('play').textContent = on ? 'Pause' : 'Play';
  };
  setPlaying(playing);
  find('play').addEventListener('click', () => setPlaying(!playing));
  find('reset').addEventListener('click', scene.resetView);
  find('minute').addEventListener('input', () => (minute = Math.min(DAY - 0.01, Number(find('minute').value))));
  for (const choice of document.querySelectorAll('[name="speed"]')) {
    choice.checked = Number(choice.value) === speed;
    choice.addEventListener('change', () => (speed = Number(choice.value)));
  }

  setInterval(() => {
    const { frames, average, slowest1 } = scene.speed();
    if (frames < 30 || asked.has('measure')) return;
    find('speed').textContent = `${average.toFixed(1)} ms a frame, ${Math.round(1000 / average)} a second\nslowest 1%: ${slowest1.toFixed(1)} ms`;
  }, 500);
  window.look = { scene, set: (next) => ((minute = next), show()) };
  if (asked.has('measure')) {
    setPlaying(false);
    window.look.measured = import('./measure.js').then(({ measure }) => measure(scene, asked));
    window.look.measured.then((lines) => (find('speed').textContent = lines.join('\n')));
  }
}

open().catch((error) => {
  console.error(error);
  find('problem').hidden = false;
  find('problem').textContent = `The scene didn’t open: ${error.message}`;
});
