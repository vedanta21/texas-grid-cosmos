// Checks that the background worker gets another chance after it failed to start.
// Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

// A stand-in for the browser's worker. The first one never starts, and the next ones answer.
const made = [];
globalThis.Worker = class {
  constructor() {
    this.listeners = {};
    this.messages = [];
    made.push(this);
  }

  addEventListener(name, listen) {
    this.listeners[name] = listen;
  }

  postMessage(message) {
    this.messages.push(message);
    if (this === made[0] || message.id === undefined) return;
    queueMicrotask(() => this.listeners.message({ data: { id: message.id, answer: 'done' } }));
  }
};
const { ask } = await import('../site/market/ask.js');

// Without a new worker, the second job would wait forever. So this one has a time limit.
test('a worker that failed to start is replaced, and the new one gets the days again', { timeout: 5000 }, async () => {
  const days = [{ day: '2025-04-03' }];
  const first = ask('improve', days, {});
  made[0].listeners.error();
  await assert.rejects(first, /didn't start/);

  assert.equal(await ask('improve', days, {}), 'done');
  assert.equal(await ask('improve', days, {}), 'done');
  assert.equal(made.length, 2); // one that works is kept
  assert.deepEqual(made[1].messages.map((message) => message.days), [days, undefined, undefined]); // and gets the days once
});
