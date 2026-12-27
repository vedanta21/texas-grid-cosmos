// Why the price moved. After a big move, the page says how far the price went and the likely reason.
// Both functions here only get what whatIsKnown() gives, so they can't use anything later.
//
// "Likely" has to mean more likely than not. So every reason was tried on the big moves of all 363
// days, and it only counts from the size where at least 2 in 3 went the way it points. (If it meant
// nothing, 1 in 2 would.) Two passed, both about the newest real price:
//
//   turn  how far it is from the real price when the move began. It counts from 5% of the day's
//         usual price, the size of a big move.
//   miss  how far it is from the auction's price for that hour. It counts from 25%.
//
// When the two disagree, the turn was right in 73% of the jumps, so it wins. In slower moves
// neither was right often enough, and then the page says that nothing explains it.
//
// Real wind, solar and demand stay out of it. Those figures were published the next morning, so
// nobody knew them at that minute.

import { isFar } from './engine.js';
import { QUARTER } from './known.js';

const MISS = 0.25; // a share of the day's usual price
const QUIET = (3 * 60) / QUARTER; // quarters

// The big move that ends now and its likely reason, or null if there isn't one. It's the shortest
// stretch in which the price went far enough, so a jump began just one quarter ago. Prices are cents.
export function explain({ prices, quarters, auction, terms, opens }) {
  const now = prices.length - 1;
  let from = now - 1;
  while (from >= opens / QUARTER && !isFar(prices[from], prices[now], terms)) from -= 1;
  if (from < opens / QUARTER) return null;

  const change = prices[now] - prices[from];
  const way = Math.sign(change);
  const jump = from === now - 1;
  const real = quarters[now - 1]; // the newest one. A real price is out when its 15 minutes are over.
  const before = quarters[from - 1];
  const auctions = auction[Math.floor((now - 1) / 4)];

  // Above 0 points the way the price went, below 0 points the other way, and 0 is too small to count.
  const turn = isFar(before, real, terms) ? way * (real - before) : 0;
  const miss = Math.abs(real - auctions) >= MISS * terms.usual ? way * (real - auctions) : 0;
  let why = null;
  if (turn > 0 && (miss >= 0 || jump)) why = 'turn';
  if (miss > 0 && turn >= 0 && miss >= turn) why = 'miss'; // of two good reasons, name the bigger one
  return { change, jump, from: from * QUARTER, minute: now * QUARTER, why, real, before, auctions };
}

// Whether a jump is worth a sentence while time runs. It has to be the biggest in 3 hours, or a wild
// day would never stop talking. That leaves about 3 a day, and always the biggest one.
export function standsOut({ prices, terms, opens }) {
  const now = prices.length - 1;
  const first = opens / QUARTER + 1;
  const jump = (i) => Math.abs(prices[i] - prices[i - 1]);
  if (now < first || !isFar(prices[now - 1], prices[now], terms)) return false;
  for (let i = Math.max(first, now - QUIET); i < now; i++) if (jump(i) >= jump(now)) return false;
  return true;
}
