// Plays a finished game back in 10 seconds: what a contract was worth, your two prices around
// it, and the moment that made or lost the most.

import { keepWhole } from '../js/scale.js';
import { expected } from '../market/day.js';
import { knownSoFar } from './game.js';
import { colorOf, momentOf } from './words.js';

const LENGTH = 10_000; // milliseconds

// Play a finished game on a chart. caption gets the moment's words when the day reaches it.
export function playBack(chart, game, caption) {
  const knowns = knownSoFar(game);
  const moment = momentOf(game);
  // New prices show when their turn is over. Trades show halfway through theirs.
  const mark = moment && {
    at: moment.turn + (moment.kind === 'move' ? 1 : 0.5),
    price: expected(knowns[moment.kind === 'move' ? moment.turn + 1 : moment.turn]),
  };
  chart.show({ knowns, market: game.market, yours: null, mark });

  caption.replaceChildren();
  if (moment) {
    const amount = document.createElement('strong');
    amount.className = colorOf(moment.gain);
    amount.textContent = keepWhole(moment.amount);
    caption.append(`${moment.text} `, amount);
  }
  chart.onDrawn(() => caption.classList.toggle('shown', mark !== null && chart.now() >= mark.at));
  chart.jump(0);
  chart.run(game.market.rounds, LENGTH);
}
