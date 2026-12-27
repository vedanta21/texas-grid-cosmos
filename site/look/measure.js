// Open the page with ?measure to time the scene at full load, for example ?measure&minute=780.
//
// The graphics chip slows down when it has little to do, so its own clock says little about a page
// that keeps up. This draws one thing after another without a pause, waits until the chip has
// really finished, and moves the camera all the while.

import { HalfFloatType } from 'three';

const FRAMES = 600;
const REPEATS = 12; // of a part before waiting, because the waiting takes time too

const rest = (ms = 0) => new Promise((done) => setTimeout(done, ms));
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
const slowest = (list, share) => mean([...list].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(list.length * share))));
const line = (name, times) => `${name}: ${mean(times).toFixed(2)} ms, slowest 5% ${slowest(times, 0.05).toFixed(2)}, slowest 1% ${slowest(times, 0.01).toFixed(2)}`;

export async function measure(scene, asked) {
  while (scene.speed().arrived < 1) await rest(100);
  await rest(500);
  const { renderer, view, weather, detail, frame, ...parts } = scene.parts;
  const gl = renderer.getContext();
  const [bytes, halves] = [new Uint8Array(4), new Uint16Array(4)];
  const finish = (target = null) => { // reading a pixel waits until the picture it's in is done
    if (target) return renderer.readRenderTargetPixels(target, 0, 0, 1, 1, target.texture.type === HalfFloatType ? halves : bytes);
    renderer.setRenderTarget(null);
    return gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  };
  detail(Number(asked.get('detail') ?? 1));
  const first = { ...view.view };
  const move = (i) => view.startAt({ turn: first.turn + 0.5 * Math.sin(i / 40), tilt: first.tilt + 0.12 * Math.sin(i / 27) });

  const lines = [];
  const results = {};
  const only = asked.get('only');
  for (const [name, draw] of Object.entries(parts)) {
    if (only && name !== only) continue;
    const times = [];
    for (let i = 0; i < 40; i++) {
      move(i);
      frame();
      finish();
      const start = performance.now();
      let target;
      for (let j = 0; j < REPEATS; j++) {
        target = draw();
        gl.flush(); // so the chip can't skip drawings that the next one covers
      }
      finish(target);
      times.push((performance.now() - start) / REPEATS);
      if (i % 10 === 0) await rest();
    }
    results[name] = mean(times);
    lines.push(`${name}: ${mean(times).toFixed(2)} ms`);
  }
  const times = [];
  for (let i = -30; i < FRAMES; i++) {
    move(i);
    const start = performance.now();
    frame();
    finish();
    if (i >= 0) times.push(performance.now() - start);
    if (i % 60 === 0) await rest();
  }
  lines.push(line('whole frame', times));
  // Frames one after another, with the chip always busy
  const start = performance.now();
  for (let i = 0; i < 120; i++) {
    move(i);
    frame();
    gl.flush();
  }
  finish();
  lines.push(`whole frame without waiting: ${((performance.now() - start) / 120).toFixed(2)} ms`);
  view.startAt(first);
  return lines;
}
