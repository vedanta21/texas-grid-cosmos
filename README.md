# Texas Grid Cosmos

Forecasts tomorrow's electricity price for each hour, in each region of the
Texas power market (ERCOT), and grades itself against the real prices.

Each forecast uses only what was known before 10:00 AM the day before, when
bids for the day-ahead auction close. It is scored against a simple guess: the
price at the same hour one week earlier.

This is an early work in progress. The planned end result is a live 3D map
where each region glows brighter as its power gets more expensive.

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

Prices from 2024 through today come from ERCOT through [gridstatus](https://github.com/gridstatus/gridstatus)
and are saved in `data/`, which isn't committed.

Weather forecasts come from [Open-Meteo](https://open-meteo.com) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), converted to Texas time.
They are the values forecast 48 hours ahead, so they were known before the deadline.

## Results

_None yet._

## Not a safety tool

For real grid alerts, follow [ERCOT](https://www.ercot.com).
