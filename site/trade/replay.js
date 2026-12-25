// Plays a finished game back in 10 seconds: what a contract was worth, your two prices around
// it, and the moment that made or lost the most.

import { expected } from '../market/day.js';
import { whenLeaving } from '../js/leaving.js';
import { TABLE } from '../market/year.js';
import { createChart } from './chart.js';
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
    amount.textContent = moment.amount;
    caption.append(`${moment.text} `, amount);
  }
  chart.onDrawn(() => caption.classList.toggle('shown', mark !== null && chart.now() >= mark.at));
  chart.jump(0);
  chart.run(game.market.rounds, LENGTH);
}

// The same in an empty box, for a game the Strategy Lab played. market is what playDay() in
// ../market/year.js gives: the rule comes first, and then the usual rivals.
export function showGame(box, { day, market }, signal) {
  box.classList.add('replay');
  const picture = document.createElement('div');
  picture.className = 'picture';
  picture.role = 'img';
  picture.ariaLabel = `The day hour by hour, with the rule's prices. ${momentOf({ day, market })?.text ?? 'Nobody traded.'}`;
  const caption = document.createElement('p');
  caption.className = 'moment';
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'quiet';
  again.textContent = 'Watch again';
  box.append(picture, caption, again);

  const chart = createChart(picture, { day, turns: market.rounds, side: () => 58, rivals: TABLE, signal });
  const play = () => playBack(chart, { day, market }, caption);
  again.addEventListener('click', play, { signal });
  whenLeaving(signal, () => box.classList.remove('replay'));
  play();
}
