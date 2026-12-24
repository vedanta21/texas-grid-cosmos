"""Download how much power Texas really used, and how much wind and sun really gave.

Usage: .venv/bin/python download_power.py

These are ERCOT's own hourly readings, in megawatts. ERCOT reports them to the US Energy
Information Administration (EIA), which posts every grid's readings in one public file per
half year, and adds the day before each morning at about 9:45 Texas time. power.py learns
from them how weather turns into demand, wind power and solar power.

The files hold a "day-ahead" demand forecast too, and Polaris must never use it. On the
three days we compared with every forecast ERCOT put out, it was the one from 2:30 PM. The
auction closes at 10 AM, so nobody had it yet.
"""

import io
import os

import certifi
import pandas as pd
import requests

from prices import DATA_DIR, FIRST_YEAR, POWER_FILE, TEXAS_TIME, read_with_times, save_table

FILES = "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_{half}.csv"
TEXAS = "ERCO"  # what these files call ERCOT
READINGS = {
    "Demand": "Demand (MW)",
    "Wind Power": "Net Generation (MW) from Wind",
    "Solar Power": "Net Generation (MW) from Solar",
}
# Each reading has two more columns, for EIA's own numbers. The first is filled in only when
# ERCOT's number was missing, or EIA didn't believe it.
EIAS_OWN = ("(Imputed)", "(Adjusted)")

PARTS_DIR = DATA_DIR / "power_parts"
CORRECTIONS = pd.DateOffset(days=60)  # EIA can still correct a half year for a while after it ends
NEW_FILE_WAIT = pd.DateOffset(days=5)  # how long a new half year's file may take to show up


def half_years(now):
    """The name, first moment and end of every half year from 2024 through now."""
    starts = pd.date_range(f"{FIRST_YEAR}-01-01", now.tz_localize(None), freq="6MS", tz=TEXAS_TIME)
    names = {1: "Jan_Jun", 7: "Jul_Dec"}
    return [(f"{start.year}_{names[start.month]}", start, start + pd.DateOffset(months=6)) for start in starts]


def download_half(half):
    """One half year for every grid in the country, as text, or None if the file isn't there yet."""
    # The same step as in download_prices.py, which explains it.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    response = requests.get(FILES.format(half=half), timeout=120)
    if not response.ok:
        raise RuntimeError(f"EIA error {response.status_code} for {half}: {response.text[:300]}")
    # For a file that doesn't exist, EIA still answers "OK", but sends a web page.
    text = response.content.decode("utf-8-sig", errors="replace")
    return text if "Balancing Authority" in text[:100] else None


def tidy(text):
    """Keep Texas and ERCOT's three readings, with a row for each hour's start."""
    wanted = ("Balancing Authority", "UTC Time at End of Hour", *READINGS.values())
    raw = pd.read_csv(io.StringIO(text), usecols=lambda name: name.startswith(wanted), thousands=",", low_memory=False)
    raw = raw[raw["Balancing Authority"] == TEXAS]
    end = pd.to_datetime(raw["UTC Time at End of Hour"], utc=True).dt.tz_convert(TEXAS_TIME)
    table = pd.DataFrame({"Interval Start": end - pd.Timedelta(hours=1)})
    for reading, start in READINGS.items():
        columns = [name for name in raw if name.startswith(start)]
        # Since July 2024, wind and solar farms with batteries have a column of their own, so
        # add both up. A reading that isn't there stays blank, and never counts as 0.
        ercots = raw[[name for name in columns if not name.endswith(EIAS_OWN)]].astype(float).sum(axis=1, min_count=1)
        replaced = raw[[name for name in columns if name.endswith(EIAS_OWN[0])]].notna().any(axis=1)
        table[reading] = ercots.mask(replaced)
    return table.sort_values("Interval Start", ignore_index=True)


def check(table):
    """Stop if an hour is missing or doubled, and count the blank readings."""
    hours = table["Interval Start"]
    expected = pd.date_range(hours.iloc[0], hours.iloc[-1], freq="h")
    if len(hours) != len(expected) or not (hours.to_numpy() == expected.to_numpy()).all():
        raise ValueError(f"The power readings should have {len(expected):,} different hours in a row, but have {len(hours):,}.")
    blank = table[table[list(READINGS)].isna().any(axis=1)]["Interval Start"]
    print(f"Hours: {len(hours):,}, through {hours.iloc[-1]:%B %d, %Y}. Hours with a blank reading: {len(blank)}")
    for day, count in blank.groupby(blank.dt.strftime("%Y-%m-%d")).size().items():
        print(f"  {day}: {count}")


def main():
    now = pd.Timestamp.now(tz=TEXAS_TIME)
    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    parts = []
    for half, start, end in half_years(now):
        path = PARTS_DIR / f"{half}.csv"
        if path.exists():
            parts.append(read_with_times(path, ["Interval Start"]))
            continue
        text = download_half(half)
        if text is None:
            if now > start + NEW_FILE_WAIT:
                raise RuntimeError(f"EIA has no file for {half} yet, and it should by now.")
            print(f"{half} isn't posted yet")
            continue
        parts.append(tidy(text))
        if now > end + CORRECTIONS:  # it won't change anymore, so keep it
            save_table(parts[-1], path)
        print(f"{half} done", flush=True)

    power = pd.concat(parts, ignore_index=True)
    check(power)
    save_table(power, POWER_FILE)
    print(f"Saved {len(power):,} rows to {POWER_FILE}")


if __name__ == "__main__":
    main()
