// Open the page with ?measure to time the scene at full load, for example ?measure&style=paper&at=noon.
// ?measure=whole leaves out the times of the single parts, which is faster.
//
// The graphics chip slows down when it has little to do, so its own clock says little about a page
// that keeps up. This draws one thing after another without a pause, waits until the chip has
// really finished, and moves the camera all the while.

const FRAMES = 600;
const REPEATS = 12; // of a part before waiting, because the waiting takes time too

const rest = (ms = 0) => new Promise((done) => setTimeout(done, ms));
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
const slowest = (list, share) => mean([...list].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(list.length * share))));
const line = (name, times) => `${name}: ${mean(times).toFixed(2)} ms, slowest 5% ${slowest(times, 0.05).toFixed(2)}, slowest 1% ${slowest(times, 0.01).toFixed(2)}`;

// What a frame costs with the camera and the clock both moving, so that everything is drawn anew:
// shadows, clouds, land and sky. set changes the minute.
export async function measure(scene, asked, set) {
  while (scene.speed().arrived < 1) await rest(100);
  await rest(500);
  const { renderer, view, frame, ...parts } = scene.parts;
  const gl = renderer.getContext();
  const pixel = new Uint8Array(4);
  const finish = () => { // reading a pixel of the canvas waits until everything before it is done
    renderer.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  };
  const first = { ...view.view };
  const minute = Number(document.getElementById('minute').value);
  const move = (i) => {
    set(minute + i / 20);
    view.startAt({ turn: first.turn + 0.5 * Math.sin(i / 40), tilt: first.tilt + 0.12 * Math.sin(i / 27) });
  };

  const { width, height } = renderer.domElement;
  const lines = [`${width} × ${height} pixels, ${renderer.info.render.triangles.toLocaleString('en-US')} triangles in the last drawing`];
  for (const [name, draw] of asked.get('measure') === 'whole' ? [] : Object.entries(parts)) {
    const times = [];
    for (let i = 0; i < 40; i++) {
      move(i);
      frame();
      finish();
      const start = performance.now();
      for (let j = 0; j < REPEATS; j++) {
        draw();
        gl.flush(); // so the chip can't skip drawings that the next one covers
      }
      renderer.setRenderTarget(null);
      renderer.clear(); // shadows aren't drawn on the canvas, so give the last step something to wait for
      finish();
      times.push((performance.now() - start) / REPEATS);
      if (i % 10 === 0) await rest();
    }
    lines.push(`${name}: ${mean(times).toFixed(2)} ms`);
  }
  const [times, own] = [[], []];
  for (let i = -30; i < FRAMES; i++) {
    move(i);
    const start = performance.now();
    frame();
    const sent = performance.now();
    finish();
    if (i >= 0) {
      times.push(performance.now() - start);
      own.push(sent - start);
    }
    if (i % 60 === 0) await rest();
  }
  lines.push(line('whole frame', times), line('of that, the page’s own work', own));
  view.startAt(first);
  set(minute);
  return lines;
}
