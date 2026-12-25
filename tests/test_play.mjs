// Checks the Play tab's own small menu: addresses it doesn't know, and pages that don't open.
// Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mount } from '../site/play/play.js';

test('an address that is no page opens the first one, even if every object has something by that name', async () => {
  const opened = [];
  globalThis.window = { location: { replace: (address) => opened.push(address) } };
  for (const page of ['toString', 'constructor', '__proto__', 'nowhere']) await mount({}, page);
  delete globalThis.window;
  assert.equal(opened.length, 4);
  for (const address of opened) assert.match(address, /^#\/play\/[a-z]+$/);
});

test('a page that does not open says so under the menu, which stays', async (t) => {
  // Just enough of a page for the menu. Make a Market can't load here, because only the
  // browser knows where its 3D library is.
  const element = (tag) => ({ tag, children: [], classList: { add() {} }, setAttribute() {}, append(...more) { this.children.push(...more); } });
  globalThis.document = { createElement: element };
  t.mock.method(console, 'error', () => {});
  const root = { ...element('div'), isConnected: true };
  await mount(root, 'trade');
  delete globalThis.document;
  const [menu, box] = root.children;
  assert.equal(menu.tag, 'nav');
  assert.ok(menu.children.some(({ textContent }) => textContent === 'Make a Market'));
  assert.equal(box.className, 'problem');
  assert.match(box.textContent, /^This page didn't open\. ./);
});
