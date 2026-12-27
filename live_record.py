"""The bot's live record: forecasts written down before the auction closed.

A replay can always be run again, but a live forecast can't, so this record is
kept next to the code: the forecasts in live_forecasts.csv, their likely ranges in
live_ranges.csv, and each day's chance of a price spike in live_chances.csv. The weather
forecasts they were made from go in live_weather.csv, and the real prices they're graded on
in live_prices.csv, as ERCOT first posted them. The files can only grow. Once a line is
written, nothing here changes or removes it.

live_log.py keeps a list of everything that was added, and when.
"""

import fcntl
import os
from pathlib import Path

import numpy as np
import pandas as pd

from bot import INPUT_GROUPS
from inputs import PRICE_DAYS, deadline
from places import CITIES, WIND_AREAS
from prices import TEXAS_TIME, read_with_times

LIVE_FILE = Path(__file__).parent / "live_forecasts.csv"
# After the typical price comes a number for each group of inputs. A new group goes at the
# end, so the lines already written keep their place.
COLUMNS = [
    "Issued At", "Interval Start", "Location", "Forecast", "Typical",
    "recent prices", "temperature", "wind", "day of the week", "time of year", "sunshine",
]
RANGES_FILE = Path(__file__).parent / "live_ranges.csv"
RANGE_COLUMNS = ["Range Issued At", "Interval Start", "Location", "Low", "High"]
CHANCES_FILE = Path(__file__).parent / "live_chances.csv"
CHANCE_COLUMNS = ["Chance Issued At", "Interval Start", "Location", "Chance"]  # a line per zone and day, not per hour
REAL_FILE = Path(__file__).parent / "live_prices.csv"
REAL_COLUMNS = ["Saved At", "Interval Start", *CITIES]  # a line per hour, with a price for each zone
USED_WEATHER_FILE = Path(__file__).parent / "live_weather.csv"
WEATHER_COLUMNS = ["Saved At", "Interval Start", "Place", "Temperature", "Wind Speed", "Sunshine", "Wind Direction"]


def deadline_for(day):
    """The moment a day's auction closes: 10 AM in Texas on the day before."""
    return deadline(pd.Series([day])).iloc[0]


def next_open_day(now):
    """The first day whose auction hasn't closed yet."""
    tomorrow = now.tz_convert(TEXAS_TIME).normalize() + pd.DateOffset(days=1)
    return tomorrow if now < deadline_for(tomorrow) else tomorrow + pd.DateOffset(days=1)


# The file names are looked up when a function runs, so the tests can swap in others.
def load_live(path=None):
    live = load_record(path or LIVE_FILE, COLUMNS)
    # The first day was written before the bot looked at sunshine, so its lines end one
    # number sooner. An input the bot didn't have moved its forecast by exactly $0.
    return live.fillna({group: 0.0 for group in INPUT_GROUPS})


def load_ranges(path=None):
    return load_record(path or RANGES_FILE, RANGE_COLUMNS)


def load_chances(path=None):
    return load_record(path or CHANCES_FILE, CHANCE_COLUMNS)


def load_real(path=None):
    """The real prices of every day since the first live one, with a column for each zone."""
    return load_record(path or REAL_FILE, REAL_COLUMNS)


def load_used_weather(path=None):
    return load_record(path or USED_WEATHER_FILE, WEATHER_COLUMNS)


def load_record(path, columns):
    if not path.exists() or path.stat().st_size == 0:
        return pd.DataFrame(columns=columns)
    return read_with_times(path, columns[:2])  # every file starts with two times


def has_forecast(record, day):
    return len(record) > 0 and (record["Interval Start"].dt.normalize() == day).any()


def missed_days(live, now):
    """The days since the first live one whose auction closed with no forecast written down."""
    if len(live) == 0:
        return []
    written = set(live["Interval Start"].dt.normalize())
    last_closed = next_open_day(now) - pd.DateOffset(days=1)
    return [day for day in pd.date_range(min(written), last_closed, freq="D") if day not in written]


def hours_in(day):
    """The day's hours: 24, or 23 and 25 when the clocks change."""
    return pd.date_range(day, day + pd.DateOffset(days=1), freq="h", inclusive="left")


def hours_to_forecast(day):
    """The hours a day's forecast must cover.

    That's all of them, except after the spring clock change. The bot looks up the
    same hour 1, 2 and 7 days earlier, and there's no 2 AM on the day that skips it.
    """
    hours = hours_in(day)
    clock = hours.tz_localize(None)
    for days in PRICE_DAYS:
        earlier = (clock - pd.DateOffset(days=days)).tz_localize(
            TEXAS_TIME, nonexistent="NaT", ambiguous=np.ones(len(clock), dtype=bool)
        )
        hours, clock = hours[earlier.notna()], clock[earlier.notna()]
    return hours


def check_complete(forecast, day, numbers=("Forecast", "Typical", *INPUT_GROUPS), hourly=True):
    """Stop with an error unless every zone and hour has exactly one real number.

    A day is locked once it's written, so a forecast with holes must not get in. Without
    hourly, there's one line for the whole day, at its first hour.
    """
    needed = pd.MultiIndex.from_product([hours_to_forecast(day) if hourly else [day], CITIES])
    allowed = pd.MultiIndex.from_product([hours_in(day) if hourly else [day], CITIES])
    found = pd.MultiIndex.from_frame(forecast[["Interval Start", "Location"]])
    if found.has_duplicates:
        raise ValueError(f"{day:%Y-%m-%d} has two forecasts for the same zone and hour.")
    missing, unknown = needed.difference(found), found.difference(allowed)
    if len(missing) or len(unknown):
        raise ValueError(
            f"{day:%Y-%m-%d} needs a forecast for every zone and hour: "
            f"{len(missing)} are missing and {len(unknown)} don't belong."
        )
    if not np.isfinite(forecast[list(numbers)].to_numpy(dtype=float)).all():
        raise ValueError(f"{day:%Y-%m-%d} has a blank or endless number in its forecast.")


def add_forecast(forecast, issued_at, path=None):
    """Add one day's forecast to the end of the record, or refuse with a reason."""
    add_day(forecast, issued_at, path or LIVE_FILE, COLUMNS)


def add_ranges_to_record(ranges, issued_at, path=None):
    """Add one day's likely ranges, under the same rules as its forecast."""
    if (ranges["Low"] > ranges["High"]).any():
        raise ValueError("A range has its low end above its high end.")
    add_day(ranges, issued_at, path or RANGES_FILE, RANGE_COLUMNS)


def add_chances_to_record(chances, issued_at, path=None):
    """Add one day's chance of a price spike in each zone, under the same rules as its forecast."""
    if not chances["Chance"].between(0, 1, inclusive="neither").all():
        raise ValueError("A chance has to be between 0 and 1.")
    add_day(chances, issued_at, path or CHANCES_FILE, CHANCE_COLUMNS, hourly=False)


def add_day(forecast, issued_at, path, columns, hourly=True):
    """Add one day's lines to the end of a file, once, before the day's deadline."""
    # Days begin at midnight in Texas, whatever time zone the table came in.
    hours = forecast["Interval Start"].dt.tz_convert(TEXAS_TIME)
    days = hours.dt.normalize().unique()
    if len(days) != 1:
        raise ValueError(f"Expected one day's forecast, not {len(days)}.")
    day = days[0]
    if issued_at >= deadline_for(day):
        raise ValueError(f"Too late: the auction for {day:%Y-%m-%d} closed at {deadline_for(day)}.")
    rows = forecast.assign(**{"Interval Start": hours, columns[0]: issued_at.floor("s")})[columns]
    check_complete(rows, day, columns[3:], hourly)
    append_day(rows, day, path, columns, "a live forecast")


def add_real_prices(prices, day, saved_at, path=None):
    """Add one finished day's real prices, once. prices is the usual table, with a row for each zone and hour."""
    path = path or REAL_FILE
    rows = prices[prices["Location"].isin(CITIES) & prices["Interval Start"].isin(hours_in(day))]
    wide = rows.pivot(index="Interval Start", columns="Location", values="SPP").reindex(hours_in(day), columns=[*CITIES])
    if not np.isfinite(wide.to_numpy(dtype=float)).all():
        raise ValueError(f"{day:%Y-%m-%d} doesn't have a real price for every zone and hour yet.")
    wide = wide.rename_axis("Interval Start").reset_index().assign(**{"Saved At": saved_at.floor("s")})
    append_day(wide[REAL_COLUMNS], day, path, REAL_COLUMNS, "its real prices")


def add_weather(weather, day, saved_at, path=None):
    """Add one day's weather forecasts, once: every hour at every place, as the bot got them."""
    rows = weather[weather["Interval Start"].isin(hours_in(day))].sort_values(["Interval Start", "Place"])
    if len(rows) != len(hours_in(day)) * (len(CITIES) + len(WIND_AREAS)):
        raise ValueError(f"{day:%Y-%m-%d} doesn't have a weather forecast for every place and hour yet.")
    # Only the map shows the wind's direction, so a blank there can wait for nobody.
    if saved_at < deadline_for(day) and rows[["Temperature", "Wind Speed", "Sunshine"]].isna().any(axis=None):
        raise ValueError(f"The weather forecasts for {day:%Y-%m-%d} have blanks, and they could still be filled in time.")
    rows = rows.assign(**{"Saved At": saved_at.floor("s")}).reindex(columns=WEATHER_COLUMNS)
    append_day(rows, day, path or USED_WEATHER_FILE, WEATHER_COLUMNS, "its weather forecasts")


def append_day(rows, day, path, columns, what):
    """Add a day's lines to the end of a file, unless it already has that day."""
    # "a" means append: it writes after what's already there. "b" is for bytes, and without
    # buffering every write goes straight to the file.
    with open(path, "ab", buffering=0) as file:
        # If another run is writing right now, wait for it to finish. Otherwise both
        # could see an empty day and both write to it.
        fcntl.flock(file, fcntl.LOCK_EX)
        if has_forecast(load_record(path, columns), day):
            raise ValueError(f"{day:%Y-%m-%d} already has {what}, and those never change.")
        is_new = path.stat().st_size == 0
        if not is_new and list(pd.read_csv(path, nrows=0)) != columns:
            raise ValueError(f"{path.name} has other columns, so these lines wouldn't fit under them.")
        lines = rows.to_csv(header=is_new, index=False).encode()
        if not is_new and not path.read_bytes().endswith(b"\n"):
            lines = b"\n" + lines  # something took off the last line's ending
        write_whole(file, lines)


def write_whole(file, lines):
    """Add lines to the end of a file: all of them, or none if the disk is full.

    Half a day would be worse than none. The day would count as written, and never be finished.
    """
    size = os.fstat(file.fileno()).st_size
    try:
        if file.write(lines) != len(lines):
            raise OSError("Only part of the day fit on the disk, so none of it was kept.")
        os.fsync(file.fileno())  # wait until it's really on the disk
    except BaseException:
        os.ftruncate(file.fileno(), size)
        raise
