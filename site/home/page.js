// The home page's HTML.

import { STAR } from '../js/polaris.js';

export const PAGE = /* html */ `
  <section class="hero">
    <div class="words">
      <h1>Tomorrow's Texas power prices, today</h1>
      <p class="lede">
        Polaris is a bot that predicts what electricity will cost in Texas for every hour of tomorrow,
        before an auction sets the real prices.
      </p>
      <div class="tomorrow">
        <p class="title small">&nbsp;</p>
        <dl class="figures"><div><dt>&nbsp;</dt><dd>&nbsp;</dd></div></dl>
        <p class="note small">&nbsp;</p>
      </div>
      <table class="tested">
        <caption class="small">How far off on average, in $ per megawatt-hour</caption>
        <thead>
          <tr>
            <th scope="col">${STAR}Polaris</th>
            <th scope="col">Yesterday's price <span>same hour, a day earlier</span></th>
            <th scope="col">Last week's price <span>same hour, a week earlier</span></th>
          </tr>
        </thead>
        <tbody class="latest">
          <tr><th scope="rowgroup" colspan="3"><span class="which">&nbsp;</span> <span class="verdict"></span></th></tr>
          <tr><td>&nbsp;</td><td></td><td></td></tr>
        </tbody>
        <tbody class="replayed">
          <tr><th scope="rowgroup" colspan="3"><span class="which">12-month test, a replay of past days</span> <span class="verdict"></span></th></tr>
          <tr><td>&nbsp;</td><td></td><td></td></tr>
        </tbody>
      </table>
      <p class="so-far">&nbsp;</p>
      <div class="ways">
        <a class="action" href="#/bot">See the track record</a>
        <a class="quiet" href="#/play/desk">Trade a past day</a>
        <button class="quiet new-here" type="button">New here?</button>
        <p class="updated small">&nbsp;</p>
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
        <h3>Bot</h3>
        <p>See how Polaris was tested, its live record, its worst days, and every forecast next to the real price.</p>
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
