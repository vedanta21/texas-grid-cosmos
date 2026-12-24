// Plays a fixed list of games by the Trading Floor's first rules: one trader, ten rounds and
// five visitors in each. old_games.json says what each one came to on Dec 24, 2026, before the
// market's rules moved into site/market/market.js. test_market.mjs checks that nothing changed.
//
// The days are pretend ones, with ordinary, tiny, negative and storm-sized prices. That way the
// test needs no downloads, and it covers days that haven't happened.

import { seededRandom } from '../site/js/random.js';

const GAMES = 300; // for each habit below

function pretendDay(random) {
  const size = [5, 40, 40, 900][Math.floor(random() * 4)];
  const price = () => Math.round((random() * 1.5 - 0.3) * size * 100) / 100;
  return { real: price(), public: price(), forecast: price(), usual_miss: Math.round(random() * 3000) / 100 };
}

// Ways to choose prices. The last two test the edges: nobody ever trades, and everybody sells
// until there's no room for another contract.
const habitsOf = (rules) => {
  const middle = ({ day }) => rules.toCents(day.public);
  const around = (share) => (game) => {
    const half = Math.max(1, Math.round(share * Math.max(Math.abs(middle(game)), 1000)));
    const lean = 20 * game.you.contracts;
    return { buy: middle(game) - half - lean, sell: middle(game) + half - lean };
  };
  return {
    polaris: () => ({ day, you }) => rules.polarisPrices(day, you.contracts),
    untouched: () => ({ day }) => rules.startingPrices(day),
    anything: (random) => (game) => {
      const reach = Math.max(1000, Math.abs(middle(game)));
      const buy = Math.round(middle(game) + (random() * 2 - 1.2) * reach);
      return { buy, sell: buy + 1 + Math.floor(random() ** 2 * reach) };
    },
    narrow: () => around(0.01),
    wide: () => around(0.7),
    nobody: () => () => ({ buy: rules.LOWEST, sell: rules.HIGHEST }),
    greedy: () => (game) => ({ buy: middle(game) + 2000, sell: middle(game) + 2001 }),
  };
};

export function playOldGames(rules) {
  const random = seededRandom(20261224);
  return Object.entries(habitsOf(rules)).flatMap(([habit, start]) =>
    Array.from({ length: GAMES }, () => {
      const day = pretendDay(random);
      const seed = Math.floor(random() * 2 ** 31);
      const choose = start(seededRandom(seed + 1));
      const inRange = (game) => {
        const prices = choose(game); // on a pretend storm day, these can go past what the rules allow
        const buy = Math.max(rules.LOWEST, Math.min(prices.buy, rules.HIGHEST - 1));
        return { buy, sell: Math.max(buy + 1, Math.min(prices.sell, rules.HIGHEST)) };
      };
      return { habit, ...everythingAbout(rules.playOut(rules.startGame(day, seed), inRange)) };
    }),
  );
}

const everythingAbout = ({ prices, visits, visitors, you, real, settlement, profit }) => ({
  prices: prices.map(({ buy, sell }) => [buy, sell]),
  visits: visits.map(({ round, side, price, atLimit, informed, closed }) => [round, side, price, atLimit, informed, closed]),
  visitors: visitors.map(({ informed, value, cash, contracts }) => [informed, value, cash, contracts]),
  you: [you.cash, you.contracts, you.openCost, you.closedGain],
  real,
  settlement,
  profit,
});
