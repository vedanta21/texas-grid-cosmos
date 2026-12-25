// The rules of the prediction game. This file only does arithmetic: it never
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
//
// You answer first. Your bet moves the odds from 50% to your call, and then Polaris's bet
// moves them on to its own. Say you gave what happened a chance of q, and Polaris gave it p.
// Then you make b * ln(q / 0.5), and Polaris makes b * ln(p / q). Two things follow:
//
//   - What you make depends on your call and nobody else's, and on average you make the
//     most by saying what you really think.
//   - Polaris is paid only for what its call adds to yours. It makes money when it was
//     closer than you, and loses money when you were closer.
//
// So going first pays better, and comparing profits wouldn't be fair. The Brier score judges
// each call by itself, whoever made theirs first, so that's what decides who wins.

import { seededRandom } from '../js/random.js';

export const B = 20; // dollars; a bigger b makes the odds harder to move
export const GAME_LENGTH = 5; // questions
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
//   asking     the odds are 50%              placeBet       -> placed
//   placed     they're at your call          polarisBets    -> revealed
//   revealed   they're at Polaris's call     settle         -> settled
//   settled    the answer is out             nextQuestion   -> asking, or over
//   over       every question is settled     no moves left
//
// Calls are whole percents from 1 to 99. Money is in whole cents, because computers add
// whole numbers exactly, so everyone's gains and losses add up to exactly zero.

const NEXT_STEP = {
  asking: "It's your turn to answer.",
  placed: "Polaris hasn't said its chance yet.",
  revealed: 'Both calls are in, so the next step is the answer.',
  settled: 'This question is settled, so go on to the next one.',
  over: 'This game is over, so start a new one.',
};

function mustBe(state, game) {
  if (game.state !== state) throw new Error(`You can't do that now. ${NEXT_STEP[game.state]}`);
}

const NOTHING_SOLD = { yes: 0, no: 0 };

export function newGame(questions, seed) {
  return {
    state: 'asking',
    questions: pickQuestions(questions, seed),
    at: 0, // which question is on
    sold: NOTHING_SOLD,
    bets: [], // on this question, yours and then Polaris's
    rounds: [], // one for each settled question
  };
}

export const questionOf = (game) => game.questions[game.at];

export function placeBet(game, percent) {
  mustBe('asking', game);
  if (!Number.isInteger(percent) || percent < 1 || percent > 99) {
    throw new RangeError('A chance has to be a whole percent from 1 to 99.');
  }
  return { ...addBet(game, percent), state: 'placed' };
}

// Polaris worked out its chance from what was known the day before. Your call doesn't change it.
export function polarisBets(game) {
  mustBe('placed', game);
  return { ...addBet(game, Math.round(questionOf(game).chance * 100)), state: 'revealed' };
}

export function settle(game) {
  mustBe('revealed', game);
  const { answer } = questionOf(game);
  const [you, polaris] = game.bets.map(({ percent, ifYes, ifNo }) => ({ percent, made: answer ? ifYes : ifNo }));
  return { ...game, state: 'settled', rounds: [...game.rounds, { answer, you, polaris }] };
}

export function nextQuestion(game) {
  mustBe('settled', game);
  if (game.at + 1 === game.questions.length) return { ...game, state: 'over' };
  return { ...game, state: 'asking', at: game.at + 1, sold: NOTHING_SOLD, bets: [] };
}

function addBet(game, percent) {
  const bet = betTo(percent / 100, game.sold);
  return { ...game, sold: bet?.after ?? game.sold, bets: [...game.bets, { percent, ...stakesOf(bet) }] };
}

// What a bet makes for each answer, in cents: what its shares pay, minus what they cost.
function stakesOf(bet) {
  if (!bet) return { ifYes: 0, ifNo: 0 };
  const makes = (answer) => Math.round(((bet.side === answer ? bet.shares : 0) - bet.cost) * 100);
  return { ifYes: makes('yes'), ifNo: makes('no') };
}

// What you'd make or lose with a call, before you decide on it
export const yourStakes = (percent) => stakesOf(betTo(percent / 100, NOTHING_SOLD));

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

// --- Keeping score ---

// How far a call was from what happened, squared. Yes is 100% and no is 0%.
export const missOf = (percent, answer) => ((percent - (answer ? 100 : 0)) / 100) ** 2;

// The Brier score: the average of those misses. 0 is perfect.
export const brierScore = (rounds, who) =>
  sum(rounds.map(({ answer, [who]: { percent } }) => missOf(percent, answer))) / rounds.length;

export const totalMade = (rounds, who) => sum(rounds.map(({ [who]: { made } }) => made));

// Who was nearer the answer on one question: 'you', 'polaris', or null for neither
export const closerOf = ({ answer, you, polaris }) => lower(missOf(you.percent, answer), missOf(polaris.percent, answer));

// The lower Brier score wins the game, judged by the scores as they're shown.
export const winnerOf = (rounds) =>
  lower(...['you', 'polaris'].map((who) => Number(brierScore(rounds, who).toFixed(3))));

const lower = (yours, its) => (yours === its ? null : yours < its ? 'you' : 'polaris');
