// Sends long jobs to the background and gives back a promise of the answer.
//
//   const { before, change } = await ask('improve', days, { rule });
//
// It also takes { rivals }, and { first, last } to use only some of the days, like slice().

let worker = null;
let sent = new WeakMap(); // the lists of days the worker already has
const waiting = new Map();
let count = 0;

export function ask(job, days, details) {
  worker ??= start();
  if (!sent.has(days)) {
    sent.set(days, ++count);
    worker.postMessage({ set: count, days });
  }
  const id = ++count;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, job, set: sent.get(days), ...details });
  });
}

function start() {
  const started = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  started.addEventListener('message', ({ data: { id, answer, problem } }) => {
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (problem) reject(new Error(problem));
    else resolve(answer);
  });
  started.addEventListener('error', () => {
    for (const { reject } of waiting.values()) reject(new Error("The background worker didn't start. Reload the page."));
    waiting.clear();
    [worker, sent] = [null, new WeakMap()]; // so the next job starts a new one
  });
  return started;
}
