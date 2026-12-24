// The rules of the Prediction Market. This file only does arithmetic: it never
// loads or draws anything, so its tests can check every step.
//
// Each question has a market maker that sells two kinds of shares. A yes share
// pays $1 if the answer is yes, and a no share pays $1 if it's no. The more it has
// sold of one side, the higher that side's odds, and the more the next share
// costs. This is called a logarithmic market scoring rule:
//
//   cost(yes, no) = b * ln(e^(yes/b) + e^(no/b))
//   odds of yes   = e^(yes/b) / (e^(yes/b) + e^(no/b))
//
// yes and no are the shares sold so far. A bet costs cost(after) - cost(before).
// The market maker can never lose more than cost(0, 0), which is b * ln 2.

import { seededRandom } from '../js/random.js';

export const B = 20; // dollars; a bigger b makes the odds harder to move
export const START_MONEY = 100;
export const GAME_LENGTH = 5; // questions
const LOWEST = 0.01;
const HIGHEST = 0.99;
const CRUMB = 1e-9; // computers round, so an amount this small counts as nothing

// e^(yes/b) gets too big for a computer. Taking the larger count out of the
// logarithm gives the same answer, and leaves only powers of e from 0 to 1.
export function cost({ yes, no }) {
  return Math.max(yes, no) + B * Math.log1p(Math.exp(-Math.abs(yes - no) / B)); // log1p(x) is ln(1 + x)
}

// The formula above, with its top and bottom both divided by e^(yes/b).
export function oddsOfYes({ yes, no }) {
  return 1 / (1 + Math.exp((no - yes) / B));
}

// The bet that moves the odds to a chance: which side to buy, how many shares and
// what they cost. It's null if the odds are already there.
export function betTo(chance, sold) {
  // Turned around, the odds formula says yes - no = b * ln(chance / (1 - chance)).
  const change = B * Math.log(chance / (1 - chance)) - (sold.yes - sold.no);
  if (Math.abs(change) < CRUMB) return null;
  const side = change > 0 ? 'yes' : 'no';
  const shares = Math.abs(change);
  const after = { ...sold, [side]: sold[side] + shares };
  return { side, shares, cost: cost(after) - cost(sold), after };
}

// --- A game ---
//
// A game is always in one of these states, and each move works in only one of
// them. A move gives back a new game and leaves the old one as it was.
//
//   opening    the odds are 50%                polarisOpens    -> betting
//   betting    they're at Polaris's chance     placeBet        -> replying
//   replying   they're at your chance          polarisReplies  -> closed
//   closed     they're at Polaris's again      settle          -> settled
//   settled    the answer is out               nextQuestion    -> opening, or over
//   over       every question is settled       no moves left

const NEXT_STEP = {
  opening: 'Polaris has to bet first.',
  betting: "It's your turn to bet.",
  replying: 'Polaris gets to reply first.',
  closed: 'The bets are in, so the next step is the answer.',
  settled: 'This question is settled, so go on to the next one.',
  over: 'This game is over, so start a new one.',
};

function mustBe(state, game) {
  if (game.state !== state) throw new Error(`You can't do that now. ${NEXT_STEP[game.state]}`);
}

export function newGame(questions, seed) {
  return {
    state: 'opening',
    questions: pickQuestions(questions, seed),
    at: 0, // which question is on
    sold: { yes: 0, no: 0 },
    bets: [], // on this question, by you and Polaris
    chance: null, // yours, for this question
    money: START_MONEY,
    rounds: [], // one for each settled question
  };
}

export const questionOf = (game) => game.questions[game.at];

export function polarisOpens(game) {
  mustBe('opening', game);
  return { ...polarisBets(game), state: 'betting' };
}

export function placeBet(game, chance) {
  mustBe('betting', game);
  if (!Number.isFinite(chance) || chance < LOWEST || chance > HIGHEST) {
    throw new RangeError('A chance has to be a number from 1% to 99%.');
  }
  const bet = betTo(chance, game.sold);
  if (bet && bet.cost > game.money + CRUMB) throw new RangeError('That bet costs more than you have.');
  const money = Math.max(0, game.money - (bet?.cost ?? 0));
  return { ...addBet(game, 'you', bet), state: 'replying', chance, money };
}

// If you moved the odds, Polaris moves them back. It buys as many shares as you
// did, on the other side, so what you win here it loses.
export function polarisReplies(game) {
  mustBe('replying', game);
  return { ...polarisBets(game), state: 'closed' };
}

export function settle(game) {
  mustBe('closed', game);
  const { answer, chance } = questionOf(game);
  const round = {
    answer,
    you: { chance: game.chance, ...addUp(game.bets, 'you', answer) },
    polaris: { chance, ...addUp(game.bets, 'polaris', answer) },
  };
  return { ...game, state: 'settled', money: game.money + round.you.paid, rounds: [...game.rounds, round] };
}

export function nextQuestion(game) {
  mustBe('settled', game);
  if (game.at + 1 === game.questions.length) return { ...game, state: 'over' };
  return { ...game, state: 'opening', at: game.at + 1, sold: { yes: 0, no: 0 }, bets: [], chance: null };
}

// Polaris always has the money for its bets, and always bets on its own chance.
const polarisBets = (game) => addBet(game, 'polaris', betTo(questionOf(game).chance, game.sold));

function addBet(game, who, bet) {
  if (!bet) return game;
  const { side, shares, cost, after } = bet;
  return { ...game, sold: after, bets: [...game.bets, { who, side, shares, cost }] };
}

// What someone's bets on a question cost, and what they paid out.
function addUp(bets, who, answer) {
  const theirs = bets.filter((bet) => bet.who === who);
  const winners = theirs.filter((bet) => bet.side === (answer ? 'yes' : 'no'));
  return { cost: sum(theirs.map((bet) => bet.cost)), paid: sum(winners.map((bet) => bet.shares)) };
}

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

// No two questions come from the same week. There's at most one question a day
// and they're in order, so 7 places apart is always at least 7 days apart.
function pickQuestions(questions, seed) {
  const random = seededRandom(seed);
  const picked = [];
  let open = questions.map((_, place) => place);
  while (picked.length < GAME_LENGTH) {
    if (open.length === 0) throw new RangeError(`A game needs ${GAME_LENGTH} questions from different weeks.`);
    const place = open[Math.floor(random() * open.length)];
    picked.push(questions[place]);
    open = open.filter((other) => Math.abs(other - place) >= 7);
  }
  return picked;
}

// --- The slider ---
//
// It moves in whole percents, but Polaris's chance can be 18.7%. The percent
// closest to Polaris stands for its exact chance, so leaving the slider there is
// no bet at all.

export const percentOf = (chance) => Math.round(chance * 100);

export const chanceAt = (percent, { chance }) => (percent === percentOf(chance) ? chance : percent / 100);

// The lowest and highest percent your money can reach when it's your turn. Spending
// $m to raise the odds of yes shrinks the chance of no to e^(-m/b) of what it was,
// and spending it to lower them shrinks the chance of yes the same way.
export function reachOf(game) {
  mustBe('betting', game);
  const { chance } = questionOf(game); // where Polaris has just put the odds
  const shrink = Math.exp(-game.money / B);
  const lowest = Math.ceil(100 * chance * shrink);
  const highest = Math.floor(100 - 100 * (1 - chance) * shrink);
  return {
    lowest: Math.max(1, Math.min(lowest, percentOf(chance))), // agreeing is always possible
    highest: Math.min(99, Math.max(highest, percentOf(chance))),
  };
}

// --- Keeping score ---

// The average of (chance - what happened) squared, with yes as 1 and no as 0.
export function brierScore(rounds, who) {
  return sum(rounds.map((round) => (round[who].chance - Number(round.answer)) ** 2)) / rounds.length;
}

// Whoever saw the days better, judged by the scores as they're shown. Profit would be
// unfair: Polaris always bets first, so it can earn more than someone who's never wrong.
export function winnerOf(rounds) {
  const [yours, its] = ['you', 'polaris'].map((who) => Number(brierScore(rounds, who).toFixed(3)));
  if (yours === its) return null;
  return yours < its ? 'you' : 'polaris';
}

// A streak counts calls in a row on the right side of 50%. A call of 50% picks no
// side, so it can't be right, and it ends the streak.
export function extendStreak({ current, best }, { answer, you }) {
  const percent = percentOf(you.chance);
  const right = answer ? percent > 50 : percent < 50;
  const next = right ? current + 1 : 0;
  return { current: next, best: Math.max(best, next) };
}

// Reads a saved streak. Anything missing or odd starts it from zero.
export function readStreak(text) {
  try {
    const { current, best } = JSON.parse(text);
    if ([current, best].every(Number.isSafeInteger) && current >= 0 && best >= current) return { current, best };
  } catch {
    // It wasn't something we saved.
  }
  return { current: 0, best: 0 };
}
