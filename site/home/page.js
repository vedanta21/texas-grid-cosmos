// The home page's HTML.

import { STAR } from '../js/polaris.js';

// &#8288; is an invisible joiner. It stops the line from breaking at the hyphen.
const OUT_PREDICT = 'out&#8288;-&#8288;predict';

export const PAGE = /* html */ `
  <section class="hero">
    <div class="words">
      <h1>Can you ${OUT_PREDICT} the Texas power grid?</h1>
      <p class="lede">
        Electricity in Texas gets a new price every hour. A bot predicts tomorrow's prices. See how it
        does, then trade a real day yourself.
      </p>
      <dl class="figures">
        <div><dt>${STAR}The bot's average miss</dt><dd class="bot-miss">&nbsp;</dd></div>
        <div><dt>A simple guess's average miss</dt><dd class="guess-miss">&nbsp;</dd></div>
        <div><dt>The average price</dt><dd class="average-price">&nbsp;</dd></div>
      </dl>
      <p class="tested small">&nbsp;</p>
      <div class="ways">
        <a class="action" href="#/play/desk">Trade a day</a>
        <a class="quiet" href="#/bot">Meet the bot</a>
        <button class="quiet new-here" type="button">New here?</button>
      </div>
    </div>
    <p class="caption small"></p>
  </section>

  <section class="how">
    <h2 tabindex="-1">How it works</h2>
    <ol class="steps">
      <li>
        <figure data-step="price"></figure>
        <h3>Every hour gets a price</h3>
        <p>An auction the day before sets one for each hour, in each of 8 zones. Cold, heat and calm winds push it up.</p>
      </li>
      <li>
        <figure data-step="forecast"></figure>
        <h3>The bot draws its forecast</h3>
        <p>It's called Polaris. Before that auction closes, it predicts all 24 prices from past prices and weather forecasts.</p>
      </li>
      <li>
        <figure data-step="landing"></figure>
        <h3>Then the real prices land</h3>
        <p>Each dot is a real price. The gap between a dot and the line is how far off Polaris was.</p>
      </li>
    </ol>
    <p class="origin small"></p>
  </section>

  <section class="places">
    <h2>What you can do here</h2>
    <ul>
      <li>
        <h3>The Desk</h3>
        <p>Trade with $10,000 of play money while a real, hidden Texas power day plays again.</p>
        <a href="#/play/desk">Trade a day</a>
      </li>
      <li>
        <h3>Make a Market</h3>
        <p>Post a price to buy at and one to sell at, all day long, against Polaris and two other rivals.</p>
        <a href="#/play/trade">Play a day</a>
      </li>
      <li>
        <h3>Strategy Lab</h3>
        <p>Turn the way you trade into one sentence, and watch it play a whole year of days at once.</p>
        <a href="#/play/lab">Build a rule</a>
      </li>
      <li>
        <h3>Predict</h3>
        <p>Read three clues, say how sure you are, then see how sure Polaris was and what really happened.</p>
        <a href="#/play/predict">Make a call</a>
      </li>
      <li>
        <h3>Bot</h3>
        <p>Put Polaris's forecast next to the real price for any day, and see its worst misses.</p>
        <a href="#/bot">Meet the bot</a>
      </li>
      <li>
        <h3>Cosmos</h3>
        <p>Watch prices rise and fall over Texas as 8 stars, through storms and quiet nights.</p>
        <a href="#/cosmos">Open the map</a>
      </li>
      <li>
        <h3>Planner</h3>
        <p>Say how much power a job needs, and find the cheapest and the cleanest hours to run it.</p>
        <a href="#/plan">Plan a job</a>
      </li>
      <li>
        <h3>About</h3>
        <p>How the market works, who this helps, and where the numbers come from.</p>
        <a href="#/about">Read about it</a>
      </li>
    </ul>
  </section>
`;
