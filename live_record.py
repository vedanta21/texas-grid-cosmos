"""The bot's live record: forecasts written down before the auction closed.

A replay can always be run again, but a live forecast can't, so this record is
kept in live_forecasts.csv next to the code. It can only grow. Once a line is
written, nothing here changes or removes it.
"""

from pathlib import Path

import pandas as pd

from bot import INPUT_GROUPS
from inputs import deadline
from prices import TEXAS_TIME, read_with_times

LIVE_FILE = Path(__file__).parent / "live_forecasts.csv"
COLUMNS = ["Issued At", "Interval Start", "Location", "Forecast", "Typical", *INPUT_GROUPS]


def deadline_for(day):
    """The moment a day's auction closes: 10 AM in Texas on the day before."""
    return deadline(pd.Series([day])).iloc[0]


def next_open_day(now):
    """The first day whose auction hasn't closed yet."""
    tomorrow = now.tz_convert(TEXAS_TIME).normalize() + pd.DateOffset(days=1)
    return tomorrow if now < deadline_for(tomorrow) else tomorrow + pd.DateOffset(days=1)


def load_live(path=LIVE_FILE):
    if not path.exists():
        return pd.DataFrame(columns=COLUMNS)
    return read_with_times(path, ["Issued At", "Interval Start"])


def has_forecast(record, day):
    return len(record) > 0 and (record["Interval Start"].dt.normalize() == day).any()


def add_forecast(forecast, issued_at, path=LIVE_FILE):
    """Add one day's forecast to the end of the record, or refuse with a reason."""
    days = forecast["Interval Start"].dt.normalize().unique()
    if len(days) != 1:
        raise ValueError(f"Expected one day's forecast, not {len(days)}.")
    day = days[0]
    if issued_at >= deadline_for(day):
        raise ValueError(f"Too late: the auction for {day:%Y-%m-%d} closed at {deadline_for(day)}.")
    if has_forecast(load_live(path), day):
        raise ValueError(f"{day:%Y-%m-%d} already has a live forecast, and those never change.")

    rows = forecast.assign(**{"Issued At": issued_at.floor("s")})[COLUMNS]
    # "a" means append: it writes after what's already there.
    rows.to_csv(path, mode="a", header=not path.exists(), index=False)
