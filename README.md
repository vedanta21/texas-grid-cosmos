# Texas Grid Cosmos

Forecasts tomorrow's electricity price for each hour, in each region of the
Texas power market (ERCOT), and grades itself against the real prices.

Each forecast uses only what was known before 10:00 AM the day before, when
bids for the day-ahead auction close. It is scored against a simple guess: the
price at the same hour one week earlier.

This is an early work in progress. The site shows real prices next to the simple
guess. The model's own forecast isn't ready yet.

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
.venv/bin/python -m pytest
```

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

_None yet._

## Not a safety tool

For real grid alerts, follow [ERCOT](https://www.ercot.com).
