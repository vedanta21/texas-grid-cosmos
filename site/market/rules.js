// Rules for setting two prices, and the rivals who follow them.
//
// A strategy is a function: what a trader can see now goes in, and a buy price and a sell
// price come out, in whole cents. pricesFrom() turns a rule from the Strategy Lab into one.
// The rivals are rules too, so you can open any of them in the Lab.

import { averageWith } from './day.js';
import { HIGHEST, LOWEST } from './market.js';

const mean = (numbers) => numbers.reduce((total, number) => total + number, 0) / numbers.length;

// What each hour still to come will cost, by four ways of guessing
export const STARTS = {
  auction: ({ auction }) => auction,
  polaris: ({ polaris }) => polaris,
  yesterday: ({ yesterday }) => yesterday,
  // The newest prices came in above or below the auction's. Expect the rest of the day to do the same.
  newest(known) {
    const { auction, finished, newest } = known;
    if (newest.length === 0) return auction;
    const surprise = mean(newest) - mean(auction.slice(finished.length - newest.length, finished.length));
    return auction.map((price) => price + surprise);
  },
};

// The gaps a rule can have. Each step is about a fifth wider than the last.
export const GAPS = [0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.15, 0.18, 0.22, 0.26, 0.3, 0.35, 0.4, 0.5, 0.6, 0.8];
export const LEANS = { none: 0, little: 0.05, lot: 0.15 }; // of the gap, for each contract
export const STORMS = { same: 1, double: 2, out: Infinity }; // times the gap

// Whether something kept in the browser is still a rule that this page knows
export const isRule = (kept) =>
  kept?.start in STARTS && GAPS.includes(kept.gap) && typeof kept.narrow === 'boolean' && kept.lean in LEANS && kept.storm in STORMS;

// A rule: { start, gap, narrow, lean, storm }. The gap runs from the buy price to the sell
// price, as a share of the day's price.
export function pricesFrom({ start, gap, narrow, lean, storm }) {
  return (known) => {
    const stretch = known.stormy ? STORMS[storm] : 1;
    if (stretch === Infinity) return { buy: LOWEST, sell: HIGHEST }; // nobody trades at these
    const shrink = narrow ? (known.high - known.low) / known.firstWidth : 1;
    const width = gap * known.size * 100 * stretch * shrink;
    // Owning contracts moves both prices down, and owing them moves both up. That brings in
    // the visitors who'd take the trader back toward zero.
    const middle = averageWith(known, STARTS[start](known)) * 100 - LEANS[lean] * width * known.contracts;
    return inRange(middle - width / 2, middle + width / 2);
  };
}

// --- The rivals ---
//
// Each one has a habit you can see in its prices, and use.

export const RIVALS = {
  polaris: {
    name: 'Polaris',
    says: 'Trusts its own forecast, even when the auction disagrees.',
    rule: { start: 'polaris', gap: 0.35, narrow: true, lean: 'little', storm: 'double' },
  },
  echo: {
    name: 'Echo',
    says: 'Expects every hour to cost what it did yesterday.',
    rule: { start: 'yesterday', gap: 0.4, narrow: true, lean: 'little', storm: 'same' },
  },
  comet: {
    name: 'Comet',
    says: 'Chases every new price, and expects it to last.',
    rule: { start: 'newest', gap: 0.35, narrow: true, lean: 'little', storm: 'same' },
  },
  saturn: {
    name: 'Saturn',
    says: 'Leaves a very wide gap, and waits.',
    rule: { start: 'auction', gap: 0.5, narrow: true, lean: 'little', storm: 'double' },
  },
};

// Whole cents, at least one cent apart, and never past what the market allows
function inRange(buy, sell) {
  const low = Math.max(LOWEST, Math.min(Math.round(buy), HIGHEST - 1));
  return { buy: low, sell: Math.max(low + 1, Math.min(Math.round(sell), HIGHEST)) };
}
