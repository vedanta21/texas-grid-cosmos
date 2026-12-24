"""Download California's day-ahead prices and past weather forecasts, for california.py.

Usage: .venv/bin/python download_california.py

The prices come from the California ISO, which runs the grid there as ERCOT does here,
through its public service, OASIS. The forecasts come from Open-Meteo, exactly as for
Texas. If a download fails, the script stops with the real error. Finished months and
quarters are kept, so running it again picks up where it stopped.
"""

import logging
import os

import certifi
import pandas as pd
from gridstatus import CAISO

from california import CALIFORNIA, CALIFORNIA_TIME, PRICES_FILE, WEATHER_FILE
from download_weather import download_places, save_weather
from prices import DATA_DIR, FIRST_YEAR, read_with_times, save_table

PARTS_DIR = DATA_DIR / "california_parts"


def connect():
    # The same two steps as in download_prices.py, which explains them.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    logging.getLogger("gridstatus").setLevel(logging.WARNING)
    return CAISO()


def tidy_month(raw, first, end):
    """Turn the service's table into ours, or stop if an hour is missing or doubled."""
    # Each price comes as a total and the parts it's made of. Keep only the total. The
    # column is called MW, but it holds dollars per megawatt-hour.
    total = raw[raw["LMP_TYPE"] == "LMP"]
    month = pd.DataFrame({
        "Interval Start": total["Interval Start"],
        "Location": total["NODE"],
        "Location Type": "Load Zone",
        "SPP": total["MW"],
    }).sort_values(["Interval Start", "Location"], ignore_index=True)

    hours = pd.date_range(first, end, freq="h", inclusive="left")
    wanted = pd.MultiIndex.from_product([hours, sorted(CALIFORNIA.zones)])
    if not pd.MultiIndex.from_frame(month[["Interval Start", "Location"]]).equals(wanted) or month["SPP"].isna().any():
        raise RuntimeError(f"California's prices from {first:%Y-%m-%d} have missing or extra hours: {len(month)} instead of {len(wanted)}.")
    return month


def download_prices():
    service = connect()
    today = pd.Timestamp.now(tz=CALIFORNIA_TIME).normalize()
    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    parts = []
    # The service gives at most 31 days at a time.
    for first in pd.date_range(pd.Timestamp(f"{FIRST_YEAR}-01-01", tz=CALIFORNIA_TIME), today, freq="MS"):
        path = PARTS_DIR / f"prices_{first:%Y-%m}.csv"
        if path.exists():
            parts.append(read_with_times(path, ["Interval Start"]))
            continue
        end = min(first + pd.DateOffset(months=1), today + pd.DateOffset(days=1))
        raw = service.get_oasis_dataset(
            "lmp_day_ahead_hourly", date=first, end=end, raw_data=False, params={"node": ",".join(CALIFORNIA.zones)}
        )
        if raw is None or raw.empty:
            raise RuntimeError(f"The service sent no prices for {first:%B %Y}. Its own message is above.")
        month = tidy_month(raw, first, end)
        if end <= today:  # this month is still growing, so don't keep it
            month.to_csv(path, index=False)
        parts.append(month)
        print(f"Prices for {first:%B %Y}: {len(month):,}", flush=True)

    prices = pd.concat([part.assign(**{"Interval Start": part["Interval Start"].dt.tz_convert(CALIFORNIA_TIME)}) for part in parts])
    save_table(prices, PRICES_FILE)
    print(f"Saved {len(prices):,} rows to {PRICES_FILE}")


def main():
    download_prices()
    weather, expected = download_places([*CALIFORNIA.cities, *CALIFORNIA.wind_areas], CALIFORNIA_TIME, PARTS_DIR)
    save_weather(weather, expected, WEATHER_FILE)


if __name__ == "__main__":
    main()
