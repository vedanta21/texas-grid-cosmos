# Texas Grid Cosmos

A small model called Polaris forecasts the next day's wholesale electricity prices in Texas:
every hour, in 8 zones, before the market sets them. Then it's graded in public, bad days
included.

**[Open the live site](https://vedanta21.github.io/texas-grid-cosmos/)**

[![Daily forecast](https://github.com/vedanta21/texas-grid-cosmos/actions/workflows/daily.yml/badge.svg)](https://github.com/vedanta21/texas-grid-cosmos/actions/workflows/daily.yml)
[![Tests](https://github.com/vedanta21/texas-grid-cosmos/actions/workflows/tests.yml/badge.svg)](https://github.com/vedanta21/texas-grid-cosmos/actions/workflows/tests.yml)

## The problem

ERCOT runs the power market for most of Texas. Each morning at 10:00 AM Central, bids close for an
auction that sets the price of every hour of the next day. Over the test year, half of those prices
were between $20 and $38 per megawatt-hour, and in one winter storm they passed $2,000. Anyone who
can choose when to use or store power would like to know them early.

Two free guesses are hard to beat: tomorrow will cost what the day before it cost, or what the same
day last week cost. A forecast is only worth something if it beats both, on the same hours, without
peeking.

## How Polaris works

- **The model** is ridge regression: a weighted sum of its inputs, with a penalty that keeps the
  weights small. There's one for each zone and hour, 192 in all. Each comes in three versions that
  remember half a year, one year and two years, and the forecast is their average.
- **The inputs** are day-ahead prices from earlier days, weather forecasts and the calendar.
- **The deadline** is 10:00 AM Central on the day before. The newest prices it uses were posted on the
  afternoon before that deadline. The weather is what was forecast 48 hours ahead, never what
  happened. Nothing from after the deadline is used, in training or in testing.
- **The check:** scrambling every price and weather value from after the deadline left all 365
  forecasts exactly the same. That took one long run. `tests/` repeats it on made-up prices.

## Results

The 12-month replay covers December 24, 2025 to December 23, 2026: 70,056 hourly prices. Polaris was
retrained every Monday on earlier days only. Its settings were chosen on the year before. The numbers
are the average miss in $/MWh, so lower is better.

|                                      |   Polaris | Yesterday's price | Last week's price |
| ------------------------------------ | --------: | ----------------: | ----------------: |
| **All hours**                        | **10.62** |             15.42 |             22.02 |
| Calm days (no hour above $100)       |      5.62 |              9.04 |             16.56 |
| Extreme days (some hour above $100)  |     50.40 |             66.10 |             65.42 |

"Yesterday" is the day before the one being forecast. A day counts as calm or extreme in each zone
separately: 2,594 were calm and 326 extreme.

| Zone         | Polaris | Yesterday's price | Last week's price |
| ------------ | ------: | ----------------: | ----------------: |
| South        |    8.42 |             12.48 |             17.81 |
| Houston      |    8.72 |             12.31 |             17.86 |
| North        |   10.69 |             15.18 |             21.61 |
| Rayburn      |   10.79 |             15.02 |             21.52 |
| San Antonio  |   11.47 |             16.23 |             23.30 |
| LCRA         |   11.51 |             15.13 |             21.96 |
| Austin       |   11.56 |             15.70 |             22.56 |
| West         |   11.82 |             21.29 |             29.54 |

**Where it loses**

- Yesterday's price was closer on 93 of the 365 days, 41 of them in May, July and August. Last
  week's price was closer on 21.
- It's bad at storms, like the guesses. Nine days in January 2026 make up 40% of its total miss. On
  January 26 it missed by $653 on average. Without those nine days, the three averages are 6.53, 9.97
  and 17.37.
- On January 27, last week's price missed by $103 and Polaris by $195, because it expected the storm's
  prices to go on.

## The live record

The replay was worked out after the fact, so the real test is the live record. It began with December 25,
2026, a forecast made by hand with an earlier version of Polaris. December 26 and 27 were missed, because
nothing ran by itself yet. [The site](https://vedanta21.github.io/texas-grid-cosmos/#bot) shows how many
days it has, next to its score, and never mixes them with the replay.

- A job on GitHub's servers is set to make each forecast after 6:00 AM Central and publish it here
  before the 10:00 AM deadline. It grades the forecast after ERCOT posts the prices, usually by 1:30 PM.
- Each forecast is saved with the time it was made, the model's version, and when its newest inputs were
  due out.
- A day without a forecast by the deadline is marked as missed, for good. If ERCOT is late, the day
  is pending.
- Old lines can't be changed quietly. Each line of [`live_log.csv`](live_log.csv) carries a fingerprint
  that depends on every line before it, and each day's files are signed and entered in a public list.

Check it yourself with `.venv/bin/python live_log.py`. [DETAILS.md](DETAILS.md#the-live-record) explains how.

## Limits

- One year of testing is one winter. The next storm will be different.
- At least three other versions of the model were scored on the same year. Two did worse, at 11.86 and
  12.13. One did better, at 9.55, but it was adjusted after seeing this year. So only new days can test it,
  and `trial.py` does that until March 31, 2027.
- It's assumed that a weather forecast is out 7 hours after it's started. The source only shows the real
  time for its newest ones. On December 26, 2026, those took 5.4 and 6.5 hours.
- Beating two simple guesses doesn't mean it makes money. Professional forecasts see far more. Trades and
  batteries on the site are simulations, with no real orders.
- For real grid alerts, follow [ERCOT](https://www.ercot.com).

## Run it

You need Python 3.13. Everything the site needs comes with the code.

```
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python start_site.py
```

The tests need [Node](https://nodejs.org) too:

```
.venv/bin/python -m pytest
node --test "tests/*.mjs"
```

To make a forecast by hand, between 6 and 10 AM Central:

```
.venv/bin/python daily.py
```

It stays on your computer, so it doesn't count. The owner of this repo can start the real one at any
time, under Actions, Daily, Run workflow. A day that already has its forecast never gets a second one.

## What's where

| Files | What they do |
| --- | --- |
| `bot.py`, `inputs.py`, `ridge.py`, `score.py` | the model, what it sees, and how it's scored |
| `daily.py`, `live_record.py`, `live_log.py` | today's forecast, its grade, and the record |
| `on_github.py`, `clock.py`, `.github/workflows/` | the daily job and what starts it |
| `site/` | the website: plain HTML, CSS and JavaScript |
| `frozen/` | the test's results and the prices and weather from before the live record |
| [DETAILS.md](DETAILS.md) | the data, every result, how the games were made fair, and every script |

Prices are from [ERCOT](https://www.ercot.com), through
[gridstatus](https://github.com/gridstatus/gridstatus). ERCOT isn't involved in this project and doesn't
guarantee the numbers. Weather data by [Open-Meteo.com](https://open-meteo.com/), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), converted to Texas time.
