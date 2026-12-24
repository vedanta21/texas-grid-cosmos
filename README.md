# Texas Grid Cosmos

Forecasts tomorrow's electricity price for each hour, in each region of the
Texas power market (ERCOT), and grades itself against the real prices.

Each forecast uses only what was known before 10:00 AM the day before, when
bids for the day-ahead auction close. It is scored against a simple guess: the
price at the same hour one week earlier.

The bot is called Polaris. It's ridge regression, a weighted sum of recent prices,
weather forecasts and the calendar, with one small model for each zone and hour.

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
.venv/bin/python inputs.py
.venv/bin/python choose_settings.py
.venv/bin/python bot_report.py
.venv/bin/python -m pytest
```

## Forecast tomorrow

Run this once a day, between 6 and 10 AM Texas time:

```
.venv/bin/python daily.py
```

It downloads what's new, forecasts the next day before its auction closes, and
grades the days that are over. Forecasts go in `live_forecasts.csv`, which only ever
grows: a late forecast, one with missing hours, or a second one for the same day is
refused. Running it again changes nothing.

## Open the site

A 3D night map of Texas where each load zone is a star that grows taller,
brighter and warmer as its power gets more expensive. Point at a star to see its
price, or click it for the whole day. Get the map's two extra downloads once, then
start it:

```
.venv/bin/python download_uri_prices.py
.venv/bin/python download_texas_map.py
.venv/bin/python start_site.py
```

`start_site.py` runs `export_site_data.py` by itself whenever the prices are
newer than the page. Add `--phone` to open the site on a phone on the same Wi-Fi.

The site is plain HTML, CSS and JavaScript in `site/`, with nothing to build. Each
section has its own folder, and its code loads only when you open it. Its tests need
[Node](https://nodejs.org):

```
node --test "tests/*.mjs"
```

## Data

Prices from 2024 through today come from ERCOT through [gridstatus](https://github.com/gridstatus/gridstatus)
and are saved in `data/`, which isn't committed. February 2021, the month of
Winter Storm Uri, has its own file that only the map uses. The model never sees it.

Weather forecasts come from [Open-Meteo](https://open-meteo.com) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), converted to Texas time.
They are the values forecast 48 hours ahead, so they were known before the deadline.

Map lines come from the US Census Bureau's 2025
[cartographic boundary files](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html).
The map is drawn with [Three.js](https://threejs.org) 0.187.0 (MIT) and set in
[Overpass](https://github.com/RedHatOfficial/Overpass) (OFL). Both are saved in `site/`.

## Results

Average miss in $/MWh from December 24, 2025 to December 23, 2026, on the same 70,056
hours for all three. Expensive hours are the top 5% in each zone.

|                 | Polaris | Yesterday's price | Last week's price |
| --------------- | ------: | ----------------: | ----------------: |
| All hours       |   11.86 |             15.42 |             22.02 |
| Normal hours    |    5.91 |              8.81 |             15.93 |
| Expensive hours |  125.02 |            140.90 |            137.67 |

- This is a replay: Polaris forecast these days later, retrained every Monday, using
  only what was known by 10 AM the day before.
- A year has 8,760 hours, and 8 zones make that 70,080. The other 24 have no forecast: on
  March 8 the clocks skipped 2 AM, so there was no 2 AM price to look back at 1, 2 and 7
  days later. Nothing was filled in.
- Its settings were chosen on the year before (`choose_settings.py`), and nothing was
  changed after seeing these results.
- Trained on shuffled prices, it misses by 17.49, and guessing their average misses by
  16.94. With nothing to learn it's no better than the average, as it should be.
- Expensive hours are still hard. Its worst was 7 AM on January 26, 2026, in a winter
  storm: it said $6,860 in the LCRA zone, and the price was $2,002.

## Not a safety tool

For real grid alerts, follow [ERCOT](https://www.ercot.com).
