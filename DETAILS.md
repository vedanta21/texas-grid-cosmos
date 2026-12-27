# Texas Grid Cosmos: the details

The [README](README.md) has the short version. This has the rest: the data, every result with its
limits, how the live record works, and how the two games were made fair.

- [The live record](#the-live-record)
- [Open the site](#open-the-site)
- [Data](#data)
- [Results](#results)
- [The Desk](#the-desk) and [Make a Market](#make-a-market)
- [Does it work outside Texas?](#does-it-work-outside-texas)
- [Every script](#every-script)

## The live record

Once a day, before the auction closes, Polaris's forecast for the next day is written down in this
repo. Since the log began on December 26, 2026, these files only ever grow:

| File | What it holds |
| --- | --- |
| `live_forecasts.csv` | each hour's forecast in each zone, and what pushed it |
| `live_ranges.csv` | the likely range around each one |
| `live_chances.csv` | each zone's chance of a price above $100 that day |
| `live_weather.csv` | the weather forecasts it was made from |
| `live_prices.csv` | the real prices, as ERCOT first posted them |
| `live_log.csv` | a line for everything above, and for every grade and every missed day |

**What each forecast comes with.** Its line in the log has the time it was written, a version number
worked out from the model's code, when its newest price and its newest weather forecast were due out,
and when they were downloaded. Prices are due at 1:30 PM the day before, and weather forecasts 7 hours
after they're started.

**When it counts.** Since this repo went public, a forecast has to be in it by 10:00 AM Texas time on
the day before. The job stops trying at 9:58. The site follows a few minutes after the repo. A day with no
forecast by then is written down as missed. It's never filled in, and no replay is shown in its place.

**Why nobody can change it quietly.** Each line of the log ends with a fingerprint (a SHA-256 hash),
worked out from the line itself and the fingerprint before it. Change one old line, and every
fingerprint after it stops fitting. The log also holds a fingerprint of the lines in the other files.
Someone could work them all out again, so there are two more locks: GitHub is set to refuse any push
that rewrites this repo's history, and each day's files are signed and entered in a
[public list](https://docs.sigstore.dev/logging/overview/) that nobody can take back, not even the
owner of this repo.

Check all of it yourself:

```
.venv/bin/python live_log.py                                  every fingerprint, line and grade
.venv/bin/python live_log.py HEAD~10                          and that the files only grew since then
gh attestation verify live_log.csv --repo vedanta21/texas-grid-cosmos    who signed it
```

The fingerprints alone can't show that the newest line is gone. The second command can, and so can the
signed copies.

**The first days.** December 25, 2026 was forecast by hand on a Mac, before the log and this public repo
existed. The first version of Polaris made it, from one past year of prices and without sunshine. It's
the one that missed by 11.86 in the test. Its lines end one number sooner than the rest, and its lines
in the log say so. December 26 and 27 were missed, because nobody ran it.

**What runs it.** GitHub can start a job on a schedule, but often does so hours late. So `clock.py`
sets its own alarms, two at a time and half an hour apart, and GitHub's schedule is only the backup.
There's a limit to how many it sets, so they can't multiply. When the clock rings and something is
due, it starts the daily job (`on_github.py`): the forecast from 6 AM, and the grades once ERCOT
posts the prices, usually at 12:33 PM. If the forecast, a grade or the site fails, the job is marked
as failed and the next ring tries again, on another computer. A site that doesn't pass its own check
(`check_site.py`) never goes online, and the last good one stays up.

**Late, missing or corrected prices.** If ERCOT is late, the day says "pending" until every zone has a
price for every hour. If that never happens, it stays pending. Polaris looks at the prices from 1, 2 and
7 days before, so three later days are missed too, and all the others go on. ERCOT can still correct a
price after posting it. The record keeps the first ones.

## Open the site

- **Home** says what this is and how the bot is doing. The lines between its stars join the
  zones whose prices match most often (`matches.py`).
- **Cosmos** is a 3D map of Texas. Each load zone is a star that grows taller, brighter
  and warmer as its power gets more expensive. Click one to see its whole day. The land
  shows the weather forecast Polaris was given: sunshine lights up the county lines, and
  fine streaks drift with the wind.
- **Bot** puts Polaris's forecast and its likely range next to the real price for any day,
  gives the chance of a price spike, says why it predicted that, lists its worst misses,
  shows what its forecasts are worth to a battery, and how West Texas and Houston swap places
  every day.
- **Play** holds two games. They use real past days and play money.
  - **The Desk** replays a real, hidden power day on a trading screen, from 6 AM to midnight.
    A contract pays one zone's average real-time price for that day. You start with $10,000 of
    play money, and buy, sell or short with market, limit and stop orders. At midnight you see
    the date, and the one trade that mattered most.
  - **Make a Market** gives you a hidden day in one zone. A contract pays that day's average
    real-time price. Before every 3 hours you post a price to buy at and a price to sell at, and
    so do up to three rivals.
- **Planner** finds the cheapest hours of a day to run something, and the hours when wind and
  sun can cover the most of what the grid needs.
- **About** covers how the market works, the sources and the limits.

Behind every tab is one sky. It's emerald when power is cheap and turns crimson as the
statewide average price climbs.

`start_site.py` opens the site on your own computer. It makes the site's data again whenever
something it's made from is newer. Add `--phone` to open it on a phone on the same Wi-Fi.

The site is plain HTML, CSS and JavaScript in `site/`, with nothing to build. Each tab
has its own folder, and its code loads only when you open it. `site/sky/` draws the sky,
`site/texas/` draws the 3D Texas that Home and Cosmos share, `site/market/` holds the rules
of Make a Market, `site/desk/engine.js` holds the Desk's, and `site/tokens.css` holds every
color, size and sky setting.
Its tests need [Node](https://nodejs.org):

```
node --test "tests/*.mjs"
```

## Data

Prices from 2024 through today come from ERCOT through [gridstatus](https://github.com/gridstatus/gridstatus).
Those from before the live record began are in `frozen/`, and the days since then in
`live_prices.csv`. Anything you download yourself goes in `data/`, which isn't committed. February 2021, the
month of Winter Storm Uri, has its own file that only the map uses. The model never sees it.

Real-time prices, set every 15 minutes on the day itself, come from ERCOT's yearly files.
`download_realtime.py` saves every one of them, and their averages for each whole hour. They
settle the trading games, and they show how close the auction came. The model never sees them either.

Forecasts of temperature, wind and sunshine for 11 places come from [Open-Meteo](https://open-meteo.com) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), converted to Texas time.
They are the values forecast 48 hours ahead, so they were known before the deadline.

ERCOT's own forecasts of demand, wind power and solar power are saved once a day by
`download_grid.py`, starting with December 18, 2026. It keeps the newest set published by
6 AM the day before, and writes down when each one came out. The Planner uses the newest
one for its cleanest hours. The bot doesn't use them yet,
because there isn't enough history to learn from. After a week, ERCOT only has them in an
archive that needs an account, so `grid_forecasts.csv` is part of the repo.

What Texas really used, and what wind and sun really gave, are ERCOT's own hourly readings,
from the [U.S. Energy Information Administration](https://www.eia.gov/electricity/gridmonitor/)
(December 2026). `trial.py` learns from them, and only when they're at least five days old. The
Desk shows them too, after each hour ends, and says they were published the next morning. The
same files hold a "day-ahead" demand forecast, and nothing here uses it: on the three days
checked, it was the one ERCOT put out at 2:30 PM, after the auction had closed.

Map lines come from the US Census Bureau's 2025
[cartographic boundary files](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html).
The site is drawn with [Three.js](https://threejs.org) 0.187.0 (MIT) and set in
[Overpass](https://github.com/RedHatOfficial/Overpass) and
[Libre Caslon Display](https://github.com/impallari/Libre-Caslon-Display) (both OFL). The
Desk's chart is drawn with [TradingView](https://www.tradingview.com/)'s
[Lightweight Charts](https://github.com/tradingview/lightweight-charts) 5.4.0 (Apache 2.0).
All four are saved in `site/` with their licenses.

### Take the numbers

The Bot tab links to `polaris.csv`, a spreadsheet of every forecast next to its real price.
Take the days from December 24, 2025 to December 23, 2026, and only the rows where `real_price`,
`day_before` and `week_before` are all filled in. Average the distance between `forecast` and
`real_price`, and you get the scores below.

| Column | What it holds |
| --- | --- |
| `day`, `hour` | The hour the price is for, in Texas time. Hour 0 is midnight to 1 AM. |
| `utc_offset` | -6 in winter and -5 in summer. It keeps the fall's two 1 AMs apart. |
| `zone` | ERCOT's name for the load zone, like `LZ_WEST`. |
| `forecast` | What Polaris said, in $/MWh. |
| `likely_low`, `likely_high` | The range that should hold the real price 80% of the time. |
| `spike_chance` | The chance that some hour of that day tops $100, from 0 to 1. |
| `real_price` | ERCOT's day-ahead price, blank until it's posted. |
| `day_before`, `week_before` | The simple guesses: that hour's price 1 and 7 days earlier. |
| `kind` | `live` if it was written down before the auction closed, otherwise `replay`. |
| `written_at` | When a live forecast was written down. |

ERCOT's [terms](https://www.ercot.com/help/terms) let its raw public data be shared in
compilations, charts and analyses, and say ERCOT doesn't guarantee their accuracy.

## Results

Average miss in $/MWh from December 24, 2025 to December 23, 2026, on the same 70,056
hours for all three. Expensive hours are the top 5% in each zone.

|                 | Polaris | Yesterday's price | Last week's price |
| --------------- | ------: | ----------------: | ----------------: |
| All hours       |   10.62 |             15.42 |             22.02 |
| Normal hours    |    5.55 |              8.81 |             15.93 |
| Expensive hours |  107.05 |            140.90 |            137.67 |

- This is a replay: Polaris forecast these days later, retrained every Monday, using
  only what was known by 10 AM the day before.
- A year has 8,760 hours, and 8 zones make that 70,080. The other 24 have no forecast: on
  March 8 the clocks skipped 2 AM, so there was no 2 AM price to look back at 1, 2 and 7
  days later. Nothing was filled in.
- Its settings were chosen on the year before (`choose_settings.py`), never on this one.
- This is the second Polaris graded on this year. The first missed by 11.86. Sunshine, the
  temperature across all of Texas and the three memories came later, and each is here because
  it helped on the year before, where the miss went from 8.30 to 7.94. At least two more were
  graded too: one that did worse, and one that did better but was adjusted after seeing this
  year (see "A new version" below).
- Most of what they gained on this year is one winter storm. Without January 23 to 31, the
  miss went from 6.90 to 6.53, or 5%.
- Each forecast has a likely range that should hold the real price 80% of the time. It held
  79% of them: 80% in normal hours, 53% in expensive ones, and 70% in January, its worst
  month. A typical range is $16 wide. Built the same way around yesterday's price, it would
  have to be $28 wide to do as well (`ranges.py`).
- Each day also gets a chance that some hour tops $100, from the 100 past forecasts most like
  it. Over the test year those chances came true about as often as they said: 2% happened 1%
  of the time, 10% happened 8%, 26% happened 25%, 49% happened 50%, 66% happened 69% and 91%
  happened 93%. Their Brier score, the average squared gap between the chance and what
  happened, is 0.062. Going by the day before scores 0.087, and lower is better (`spikes.py`).
- West Texas and Houston paid almost the same on average over the test year, $35.90 and
  $35.36, but hour by hour they trade places. West Texas is usually about $8 cheaper in the
  early afternoon and $3 to $5 dearer at night. A model trained on that gap misses it by $7.11.
  Subtracting Polaris's two forecasts misses by $7.90, and going by the day before misses by
  $11.72. When the gap is $2 or more, it gets the cheaper side right 91% of the time (`gap.py`).
- The auction is itself a guess at the real-time price, which is set on the day. From December
  24, 2025 to December 19, 2026, the auction's price missed it by $12.90 on average, Polaris by
  $16.52, and the day before's auction price by $18.57. The year before, Polaris looked closer,
  at $13.66 against $12.69 (`realtime.py`). In an early try, a model trained on real-time
  prices did about the same there, so there's only one Polaris.
- The auction charged $2.57 more than real time on average, almost all of it from January 23 to
  31. On January 26 it averaged $718, and real time came in at $161. Without those nine days,
  the two averages are 3 cents apart.
- To weigh its misses in dollars, `battery.py` simulates a 1 MW battery. Before any costs, going
  by Polaris earns $31,163 over the year in the average zone, or 84% of what a perfect forecast
  could. The best simple guess, last week's price, earns $25,459. That isn't a real battery, or
  a claim that Polaris makes money.
- Trained on shuffled prices, it misses by about 17.5, and guessing their average misses by
  about 17. With nothing to learn it's no better than the average, as it should be.
- Expensive hours are still hard. Its worst was 8 PM on January 26, 2026, in a winter
  storm: it said $2,488 in the Rayburn zone, and the price was $407.

### A new version, waiting for its test

Wind and sun get used first, and plants that burn fuel make most of the rest. The more they
have to make, the higher the price. So `trial.py` holds a version of Polaris that sees tomorrow
in two ways: the weather forecast itself, and what that weather should do to demand, wind power
and solar power, which `power.py` forecasts. It averages the two.

- Its first try failed. On the year for choosing settings it missed by 7.48, against 7.94 for
  Polaris. On the test year it missed by 12.13, against 10.62, so it didn't replace Polaris.
- One day did that. The new version was closer on 64% of the test year's days, but on January
  26 it said $8,233 for an hour that cost $2,003. That storm was colder than any it had learned
  from, and past the edge of what it knows, its forecasts grow by multiplying.
- A larger penalty keeps it calmer. Over both years together, it then misses by 8.57, against
  9.28 for Polaris. On the test year alone, that's 9.55 against 10.62. But the penalty was
  picked after seeing both years, so this isn't a test.
- Only new days can be one. So the new version was fixed on December 24, 2026, and `trial.py`
  grades both on every day from December 26 to March 31, 2027. If it misses by less, it
  replaces Polaris.

```
.venv/bin/python download_power.py
.venv/bin/python power.py
.venv/bin/python trial.py
```

### The Desk

The Desk replays 363 days from December 24, 2024 to December 23, 2025, each in one zone. The
year after that stays out of it. One contract pays the zone's average real-time price for the
day, on 100 megawatt-hours. The price on the screen is an estimate of that average: the
15-minute prices so far, and a guess for the rest.

The simple guess is the auction's price, and it isn't fair to trade. When power turns out dearer
than the auction said, it usually stays dearer for a while. So 87% of the simple price's moves
go the same way as the one before, and following them is free money. It also ends lower than it
was at 6 AM on 65% of days, which helps anyone who sells. `desk_price.py` corrects both with
what earlier days teach:

1. How the newest surprises usually go on. A surprise is how far the real price came from the
   auction's. It counts for more when the auction expects the next hours to get dearer, and for
   less when it expects them to get cheaper.
2. How far off the price has been at this time of day over the last 60 days.
3. How much of a move usually still follows, and how much of a jump comes back.

After a move of 3% in an hour, the next hour brought 4.9% more of the same on the simple price,
and 0.1% on the fair one (luck explains 0.2%).

Each habit holds one contract at a time. The numbers are dollars a day, after costs, and +/- is
two standard errors: how far luck alone could move the average.

| Habit                   |   Simple price |     Fair price | Played on the Desk | Worst day |
| ----------------------- | -------------: | -------------: | -----------------: | --------: |
| Always buy              |   -143 +/- 149 |    -94 +/- 142 |        -39 +/- 208 |    -9,828 |
| Always short            |    +29 +/- 148 |    -19 +/- 141 |        -12 +/- 160 |   -10,609 |
| Follow every 15 minutes |   +309 +/- 122 | -2,061 +/- 160 |     -2,076 +/- 208 |    -9,331 |
| Fade every 15 minutes   | -1,698 +/- 134 | -2,630 +/- 145 |     -2,793 +/- 153 |   -11,151 |
| Follow every hour       |   +585 +/- 110 |   -672 +/- 111 |       -720 +/- 151 |   -12,107 |
| Fade every hour         | -1,096 +/- 112 |   -573 +/- 113 |       -628 +/- 132 |    -9,864 |
| Follow every 4 hours    |    +364 +/- 82 |    -138 +/- 88 |       -265 +/- 133 |   -11,466 |
| Fade every 4 hours      |    -561 +/- 82 |    -119 +/- 83 |        -93 +/- 122 |   -10,014 |

- To follow is to buy after the price rose and go short after it fell. To fade is the opposite.
- The first two columns average all 8 zones over the whole year (`desk_price.py`). The last two
  play each hidden day in its own zone, through the same order engine as the page
  (`tests/test_desk_fair.mjs`).
- Always buying and always shorting lose less than luck alone could move them. So the honest
  claim is that neither has an edge, and not that each is sure to lose. The fair price still ends
  lower on 58% of days, but the days it ends higher are bigger: $836 on average, against $665.
- `desk_search.py` is a trader who hunts for patterns. It tries about 9,000 rules, like "the price
  just jumped by 20% or more, and it's between 6 and 9 PM", picks the ones that beat luck on 2024,
  and trades those in the practice year. On the simple price, 1,348 of its 1,620 picks beat luck
  again. On the fair price, none of its 27 do, and together they lose 1.2% of the usual price a
  trade.
- A trade costs 0.9% of the day's usual price: 0.3% is half the gap between the best buyer and
  the best seller, and 0.6% is the fee. What you still hold at midnight pays the fee once more.
- Waiting with a limit order saves the gap. An early version paid too much for that patience, so
  now nobody trades further from the fair price than the fee. On 90 days, each contract caught
  by waiting was $12 to $18 better than the fair price, and cost $22 to $23 in fees.
- Without the third step, following each move of 3% in an hour with limit orders only would make
  $154 a day, more than luck's $141. With it, that loses $45, and luck explains $159.
- The "worst planned loss" on the ticket counts how far a price usually jumps past a stop-loss:
  3.2% of the usual price, measured on 2024. In 1,863 trades that were stopped out, it planned
  $397 on average and the real loss was $395. Three in ten still lost more than planned.
- A beginner who takes the ticket's first suggestion every day, one contract with its take-profit
  and stop-loss, loses $131 a day (+/- 37). Fees are $44 of that. Most of the rest goes at the
  end. A take-profit fills at its own price even when the market jumps past it, which gives up
  $110 each time. And a stop-loss trades right after a jump, when the gap is wider.
- The other traders, the order book and the volume are simulated, and the page says so. The same
  day, seed and moves always give the same game, to the cent.

Before the open, the briefing shows the auction's price for each hour, which was out since about
1:30 PM the day before. It also shows the temperature as forecast two days before, and the wind and
solar power that `power.py` expected from such forecasts by 7 AM the day before.

After a big move, one sentence gives the likely reason, and it only uses real-time prices that were
out by that minute. A reason counts from the size where at least 2 in 3 big moves went its way, and
otherwise the page says that nothing known so far explains it. Those sizes were picked on the same
363 days that they're used on, so "likely" is a rule of thumb and not a tested forecast.

The Playbook beside the chart tests five setups that traders talk about, on every earlier day in
all 8 zones. To be shown, a setup has to earn more than luck explains over at least 30 days
before the one you're playing. On the whole record up to December 23, 2025, none of them does
(`playbook.py`), and the page says that instead:

| Setup          | Days |         Average |  Won |   Worst |
| -------------- | ---: | --------------: | ---: | ------: |
| Calm wind      |   30 |     +68 +/- 759 |  43% |  -5,588 |
| Cold snap      |   28 |  -632 +/- 1,285 |  21% | -18,533 |
| Noon solar     |  524 |      -63 +/- 45 |  47% | -16,267 |
| Sunset squeeze |  566 |      -56 +/- 97 |  36% | -13,553 |
| Fading a jump  |  597 |      -40 +/- 19 |  49% | -18,141 |

That's what a fair price does: what a simple rule could collect is already in it.

### Make a Market

You and the rivals play by the same rules. A strategy is a function: what's known at that
moment goes in, and a price to buy at and a price to sell at come out. The same day and seed
always give the same game, and a test changes every later price to check that no earlier quote
moves.

No habit always wins. Each of these played 1,086 games against the usual three rivals: 362
hidden days, with 3 different crowds of visitors (`tests/test_balance.mjs`).

| How it plays                             | Came first | Made money |       Average game | Worst day |
| ---------------------------------------- | ---------: | ---------: | -----------------: | --------: |
| A 22% gap that narrows, leaning a little |        54% |        73% |   $15.72 +/- $7.41 |     -$734 |
| The same, but it never leans             |        45% |        59% |   -$3.68 +/- $9.56 |     -$758 |
| The same, with a 4% gap                  |        30% |        34% |  -$39.97 +/- $9.72 |     -$835 |
| The same, with an 80% gap                |         6% |        11% |   -$0.11 +/- $0.74 |     -$295 |
| Starting from yesterday's prices         |        30% |        44% | -$58.85 +/- $33.84 |   -$4,919 |
| Chasing the newest prices                |        39% |        55% | -$22.60 +/- $22.71 |   -$2,202 |

- Here +/- counts days, not games. The 3 games on one day share its prices, so they'd make the
  averages look surer than they are.
- To lean is to lower both prices when you own too many contracts, and raise them when you owe
  some. Against the same visitors, it's worth about $19 a game.
- This is a game. Real markets have far better-informed rivals, fees and no do-overs, so none
  of this says what would happen with real money.

### Does it work outside Texas?

`california.py` tries the same method on California's day-ahead prices without changing a
setting. Only the places are different: its 3 big load zones, 8 cities, 3 windy passes and 2
halves for the sunshine. They were picked from a map and committed before any score was seen.
California's auction closes at 10 AM the day before too, on Pacific time.

| Average miss in $/MWh | This method | Yesterday's price | Last week's price |
| --- | ---: | ---: | ---: |
| December 24, 2025 to December 23, 2026 | 5.39 | 6.86 | 11.79 |
| The year before | 5.34 | 6.76 | 10.05 |

- Each year is 26,271 prices, and both years are new to the method, because its settings were
  chosen on Texas.
- It beat yesterday's price by 21% in both years, and on more than two days out of three. In
  Texas it's 31%. Yesterday's price is a better guess in California to begin with.
- It didn't win every month. In July 2026 it missed by $4.95, and yesterday's price by $4.75.

The prices come from the California ISO's public service, OASIS. To run it yourself, start
with `download_california.py`, which takes about 15 minutes. Polaris never sees any of it, and
none of it is on the site.

## Every script

The live forecast needs only `requirements.txt`. To work on the model, download everything first.
It takes a while, and all of it is free:

```
.venv/bin/python download_prices.py         day-ahead prices since 2024
.venv/bin/python download_weather.py        weather forecasts, as they looked two days ahead
.venv/bin/python download_realtime.py       real-time prices
.venv/bin/python download_power.py          what Texas used, and what wind and sun gave
.venv/bin/python download_uri_prices.py     February 2021, for the map
.venv/bin/python download_texas_map.py      the map's lines
```

Then:

```
.venv/bin/python check_prices.py            look for gaps in the prices
.venv/bin/python simple_guess.py            the guess that Polaris has to beat
.venv/bin/python score_report.py            how that guess does
.venv/bin/python inputs.py                  everything the model sees, and when it was known
.venv/bin/python choose_settings.py         how the settings were chosen, on the year before the test
.venv/bin/python bot_report.py              the 12-month test
.venv/bin/python bot.py                     every past forecast, saved for the scripts below
.venv/bin/python ranges.py                  the likely ranges
.venv/bin/python spikes.py                  the chances of a price spike
.venv/bin/python gap.py                     West Texas against Houston
.venv/bin/python realtime.py                the auction and Polaris against real time
.venv/bin/python battery.py                 the simulated battery
.venv/bin/python desk_price.py              the Desk's fair price
.venv/bin/python desk_search.py             a hunt for patterns in it
.venv/bin/python playbook.py                the Playbook's setups
.venv/bin/python freeze.py                  save the results that the site shows
```

`freeze.py` keeps the test's results and the games' hidden days in `frozen/`, so the daily job doesn't
work them out again. Run it after changing the model, and git shows what changed.

## Not a safety tool

For real grid alerts, follow [ERCOT](https://www.ercot.com).
