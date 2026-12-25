# Texas Grid Cosmos

Forecasts tomorrow's electricity price for each hour, in each region of the
Texas power market (ERCOT), and grades itself against the real prices.

Each forecast uses only what was known before 10:00 AM the day before, when
bids for the day-ahead auction close. It is scored against a simple guess: the
price at the same hour one week earlier.

The bot is called Polaris. It's ridge regression, a weighted sum of recent prices,
weather forecasts and the calendar, with one small model for each zone and hour. Each
model comes in three versions, which remember half a year, one year and two years, and the
forecast is their average.

## Run it

```
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python download_prices.py
.venv/bin/python check_prices.py
.venv/bin/python plot_week.py 2025-08-04
.venv/bin/python simple_guess.py
.venv/bin/python score_report.py
.venv/bin/python download_weather.py
.venv/bin/python download_grid.py
.venv/bin/python download_realtime.py
.venv/bin/python inputs.py
.venv/bin/python choose_settings.py
.venv/bin/python bot_report.py
.venv/bin/python battery.py
.venv/bin/python ranges.py
.venv/bin/python spikes.py
.venv/bin/python gap.py
.venv/bin/python realtime.py
.venv/bin/python paper_trader.py
.venv/bin/python games.py
.venv/bin/python -m pytest
```

## Forecast tomorrow

Run this once a day, between 6 and 10 AM Texas time:

```
.venv/bin/python daily.py
```

It downloads what's new, forecasts the next day before its auction closes, and
grades the days that are over. Forecasts go in `live_forecasts.csv`, their likely ranges in
`live_ranges.csv`, and each day's chance of a price spike in `live_chances.csv`. The files
only ever grow: a late forecast, one with missing hours, or a second one for the same day is
refused. Running it again changes nothing. A day without a forecast by 10 AM stays missed, and
the Bot tab says so.
The first day, December 25, 2026, was written before Polaris looked at sunshine, so its
lines end one number sooner than the rest.
It also saves ERCOT's own forecasts of demand, wind and solar power for the next day.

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
- **Play** holds the games. They use real past days and play money.
  - **Trade** gives you a hidden day in one zone. A contract pays that day's average real-time
    price. Before every 3 hours you post a price to buy at and a price to sell at, and so do up
    to three rivals. **Daily** is the same day for everyone, once a day, and **Spread** trades
    the gap between West Texas and Houston.
  - **Lab** turns a way of trading into one sentence and plays it on a whole year at once. The
    newest 12 months stay sealed until you ask for a grade, and only the first look is clean.
  - **Paper Trader**, inside the Lab, sells at the auction and buys back in real time every day,
    with and without one storm.
  - **Predict** asks how sure you are about five hidden days, and then says how sure Polaris was.
- **Planner** finds the cheapest hours of a day to run something, and the hours when wind and
  sun can cover the most of what the grid needs.
- **About** covers how the market works, the sources and the limits.

Behind every tab is one sky. It's emerald when power is cheap and turns crimson as the
statewide average price climbs. Get the map's two extra downloads once, then start it:

```
.venv/bin/python download_uri_prices.py
.venv/bin/python download_texas_map.py
.venv/bin/python start_site.py
```

`start_site.py` runs `export_site_data.py` by itself whenever the prices are
newer than the page. Add `--phone` to open the site on a phone on the same Wi-Fi.

The site is plain HTML, CSS and JavaScript in `site/`, with nothing to build. Each tab
has its own folder, and its code loads only when you open it. `site/sky/` draws the sky,
`site/texas/` draws the 3D Texas that Home and Cosmos share, `site/market/` holds the rules
that every trading game shares, and `site/tokens.css` holds every color, size and sky setting.
Its tests need [Node](https://nodejs.org):

```
node --test "tests/*.mjs"
```

## Data

Prices from 2024 through today come from ERCOT through [gridstatus](https://github.com/gridstatus/gridstatus)
and are saved in `data/`, which isn't committed. February 2021, the month of
Winter Storm Uri, has its own file that only the map uses. The model never sees it.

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
archive that needs an account, so don't delete `data/grid_forecasts.csv`.

What Texas really used, and what wind and sun really gave, are ERCOT's own hourly readings,
from the [U.S. Energy Information Administration](https://www.eia.gov/electricity/gridmonitor/)
(December 2026). Only `trial.py` uses them, and only when they're at least five days old. The
same files hold a "day-ahead" demand forecast, and nothing here uses it: on the three days
checked, it was the one ERCOT put out at 2:30 PM, after the auction had closed.

Map lines come from the US Census Bureau's 2025
[cartographic boundary files](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html).
The site is drawn with [Three.js](https://threejs.org) 0.187.0 (MIT) and set in
[Overpass](https://github.com/RedHatOfficial/Overpass) and
[Libre Caslon Display](https://github.com/impallari/Libre-Caslon-Display) (both OFL). All
three are saved in `site/` with their licenses.

### Take the numbers

The Bot tab links to `polaris.csv`, a spreadsheet of every forecast next to its real price.
Average the distance between `forecast` and `real_price`, and you get the scores below.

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
  it helped on the year before, where the miss went from 8.30 to 7.94. A third was graded too,
  and turned down (see "A new version" below).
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
  at $13.66 against $12.69. A model trained on real-time prices did about the same there,
  $13.46, so there's only one Polaris (`realtime.py`).
- The auction charged $2.57 more than real time on average, almost all of it from January 23 to
  31. On January 26 it averaged $718, and real time came in at $161. Without those nine days,
  the two averages are 3 cents apart.
- Its odds in Predict hold up too. Asked every kind of question about every zone and day, 14,360
  in all, Polaris was 80% sure on average and right 80% of the time. The game only asks the
  ones it was less than 85% sure about, because the rest are no contest (`games.py`).
- In dollars, a simulated 1 MW battery that goes by Polaris would have made $31,163 in the
  year in the average zone, or 84% of what a perfect forecast could make. The best simple
  guess, last week's price, would have made $25,459. West Texas paid the most (`battery.py`).
- Trained on shuffled prices, it misses by 17.57, and guessing their average misses by
  16.97. With nothing to learn it's no better than the average, as it should be.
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
  9.28 for Polaris. But that penalty was picked after seeing both years, so this isn't a test.
- Only new days can be one. So the new version was fixed on December 24, 2026, and `trial.py`
  grades both on every day from December 26 to March 31, 2027. If it misses by less, it
  replaces Polaris.

```
.venv/bin/python download_power.py
.venv/bin/python power.py
.venv/bin/python trial.py
```

### Selling at the auction, buying back in real time

`paper_trader.py` tests one simple idea on every day from January 1, 2024 to December 19, 2026:
sell 1 megawatt-hour in every hour's auction, spread evenly over the 8 zones, and buy it back at
the real-time price. It's play money, and it leaves out fees and the cash a real trader has to
set aside.

|                                |   Total |             A day |  Days |
| ------------------------------ | ------: | ----------------: | ----: |
| Every day                      | $40,647 | $37.50 +/- $39.58 | 1,084 |
| Without January 23 to 31, 2026 | $18,664 | $17.36 +/- $25.48 | 1,075 |

- +/- is two standard errors: how far luck alone could move the average. Both are bigger than
  the averages, so this may be no edge at all.
- Nine days of one storm made 54% of the money. On January 26 the auction averaged $718, real
  time came in at $161, and that one day made $13,357.
- Its worst drop was $12,815, from August 18, 2024 to February 19, 2025, with or without the storm.

### The games

The games, the rivals and the Lab all run on the same rules. A strategy is a function: what's
known at that moment goes in, and a price to buy at and a price to sell at come out. The same
day and seed always give the same game, and a test changes every later price to check that no
earlier quote moves.

No habit always wins. Each of these played 1,086 games of Live Day against the usual three
rivals: 362 practice days, with 3 different crowds of visitors (`tests/test_balance.mjs`).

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
- In Predict, always saying 50% beats Polaris in 31% of games, guessing like the day before in
  39%, and reading the wind as well in 44%. Wild guesses win 14% and lose the most.
- The Lab's own warning: of 200 random rules, the best one in each month averaged $28.48 a game
  in that month and $1.61 on the rest of the year. In 11 months out of 12, it did worse.
- These are games. Real markets have far better-informed rivals, fees and no do-overs, so none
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

## Not a safety tool

For real grid alerts, follow [ERCOT](https://www.ercot.com).
