// Checks what the ending says a day of trading cost, with numbers you can work out by hand. The rest
// of the ending is checked in test_desk_words.mjs. Run with: node --test "tests/*.mjs"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { act, advance, openDesk } from '../site/desk/engine.js';
import { costsOf } from '../site/desk/story.js';
import { gap } from './pretend_desk.mjs';

const buy = (type, price = null) => ({ do: 'place', side: 'buy', type, size: 1, price });

test('a waiting order that the price jumps past pays its fee, and no gap', () => {
  // You wait to buy at 2950, and the price falls from 3000 to 2500. You get your own price, and hold
  // until midnight. That's two fees of 30. The other 450 are the price's fault, not a cost of trading.
  const day = gap(2500);
  const game = advance(act(openDesk(day, 1), buy('limit', 2950)), day, 1440);
  assert.deepEqual(game.fills.map(({ price }) => price), [2950]);
  assert.equal(costsOf(game), 60);
});

test('an order that trades at once pays half the gap too', () => {
  // The middle price is 3000 and the crowd sells at 3015. So 15 for the gap, and two fees of 30.
  const day = gap(2500);
  for (const order of [buy('market'), buy('limit', 3015)]) {
    assert.equal(costsOf(advance(act(openDesk(day, 1), order), day, 1440)), 75);
  }
});
