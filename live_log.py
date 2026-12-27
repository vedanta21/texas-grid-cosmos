"""The live record's log: one line for everything that was added to it, in order.

Usage: .venv/bin/python live_log.py               check the whole record
       .venv/bin/python live_log.py origin/main   and that it only grew since that version

There are seven kinds of lines, always about one day:

  forecast   its forecast was written down (live_forecasts.csv), with the model's version and
             when the newest price and the newest weather forecast behind it came out
  ranges     its likely ranges were (live_ranges.csv)
  chances    its chances of a price spike were (live_chances.csv)
  weather    the weather forecasts for it were saved (live_weather.csv)
  missed     its auction closed with no forecast written down. It never gets one later
  prices     ERCOT posted its real prices, and they were saved (live_prices.csv)
  graded     how far off Polaris was, next to the two simple guesses, in $/MWh

Nobody can quietly change an old line, because every line ends with a fingerprint: a SHA-256
hash, which is a long number worked out from a text that comes out completely different if one
letter changes. It's made from the line itself and the fingerprint of the line before it. So a
change to an old line breaks every fingerprint after it. "Lines" is the same kind of
fingerprint, of the lines that were added to the other file. Anyone can check all of this with
the command above, and anyone who kept an old fingerprint can check that it's still there.

The log began on December 26, 2026. The day before that was written down without one, so its
first lines carry a note, and nobody wrote down its model's version or when its inputs came out.
"""

import csv
import fcntl
import hashlib
import io
import os
import subprocess
import sys
from pathlib import Path

import pandas as pd

import history
import live_record
from bot_report import RIVALS, add_simple_guesses, grade, keep_shared_hours
from live_record import deadline_for, has_forecast, load_live, load_ranges, load_real, load_used_weather, missed_days, write_whole
from places import CITIES
from prices import TEXAS_TIME
from ranges import held

LOG_FILE = Path(__file__).parent / "live_log.csv"
COLUMNS = [
    "Written At", "Day", "What", "Note", "Model", "Prices Known At", "Weather Known At", "Downloaded At",
    "Prices", "Polaris", "Yesterday", "Last Week", "In Range", "Run", "Lines", "Fingerprint",
]
# The kinds of lines that come with new lines in another file, and which file.
FILE_OF = {
    "forecast": "LIVE_FILE", "ranges": "RANGES_FILE", "chances": "CHANCES_FILE",
    "weather": "USED_WEATHER_FILE", "prices": "REAL_FILE",
}

# The code that decides what a forecast is. Its version changes when any of it does.
MODEL_FILES = ["bot.py", "inputs.py", "places.py", "ranges.py", "ridge.py", "simple_guess.py", "spikes.py"]

PRICES_DUE = pd.Timedelta(hours=3.5)  # ERCOT posts a day's prices by about 1:30 PM, that long after its deadline


def model_version():
    """A fingerprint of the model's code, short enough to read."""
    code = b"".join((Path(__file__).parent / name).read_bytes() for name in MODEL_FILES)
    return hashlib.sha256(code).hexdigest()[:12]


RUNNING_MODEL = model_version()  # read right at the start, because the daily job gets the newest files later


# --- Writing ---


def add_event(what, day, written_at, **details):
    """Add one line to the log. Each kind of line can only come once for each day."""
    with open(LOG_FILE, "ab", buffering=0) as file:
        fcntl.flock(file, fcntl.LOCK_EX)  # one run at a time, as in live_record.py
        log = load_log()
        line = {
            "Written At": written_at.tz_convert(TEXAS_TIME).floor("s"), "Day": f"{day:%Y-%m-%d}", "What": what,
            "Run": os.environ.get("GITHUB_RUN_ID", ""), **details,
        }
        if what in FILE_OF:
            line["Lines"] = fingerprint(lines_of(getattr(live_record, FILE_OF[what]), day))
        before = log[(log["What"] == what) & (log["Day"] == line["Day"])]
        if len(before):
            if "Lines" in line and line["Lines"] == before["Lines"].iloc[0]:
                return  # the same lines as before, so there's nothing new to say
            raise ValueError(f'{line["Day"]} already has a "{what}" line, and those never change.')
        text = as_csv([line.get(name, "") for name in COLUMNS[:-1]])
        previous = log["Fingerprint"].iloc[-1] if len(log) else ""
        header = "" if len(log) else as_csv(COLUMNS) + "\n"
        write_whole(file, f"{header}{text},{chain(previous, text)}\n".encode())


def as_csv(values):
    text = io.StringIO()
    csv.writer(text, lineterminator="").writerow(values)
    return text.getvalue()


def fingerprint(text):
    return hashlib.sha256(text.encode()).hexdigest()


def chain(previous, text):
    """The fingerprint of a line, which depends on the one before it."""
    return fingerprint(f"{previous}\n{text}")


def lines_of(path, day):
    """A day's lines in one of the record's files, exactly as they were written."""
    with open(path, newline="") as file:
        return "".join(line for line in file if line.split(",", 2)[1].startswith(f"{day:%Y-%m-%d}"))


# --- Reading ---


def load_log(path=None):
    path = path or LOG_FILE
    if not path.exists() or path.stat().st_size == 0:
        return pd.DataFrame(columns=COLUMNS)
    log = pd.read_csv(path, dtype={"Note": str, "Model": str, "Run": str, "Lines": str})
    for column in ["Written At", "Prices Known At", "Weather Known At", "Downloaded At"]:
        log[column] = pd.to_datetime(log[column], utc=True).dt.tz_convert(TEXAS_TIME)
    return log


def has_event(log, what, day):
    return bool(((log["What"] == what) & (log["Day"] == f"{day:%Y-%m-%d}")).any())


# --- Weather, misses, real prices and grades ---


def days_since_the_first(last):
    """Every day from the first live one through this one."""
    live = load_live()
    return pd.date_range(live["Interval Start"].min().normalize(), last, freq="D") if len(live) else []


def save_weather(weather, now):
    """Save the weather forecasts of each day since the first live one, once they're all out."""
    saved, newest = load_used_weather(), weather["Interval Start"].max()
    last = newest.normalize() if newest.hour == 23 else newest.normalize() - pd.DateOffset(days=1)
    for day in days_since_the_first(last):
        if not has_forecast(saved, day):
            live_record.add_weather(weather, day, now)
            add_event("weather", day, now)


def log_misses(now):
    """Write down every day whose auction closed with no forecast. Return the new ones."""
    log = load_log()
    new = [day for day in missed_days(load_live(), now) if not has_event(log, "missed", day)]
    for day in new:
        add_event("missed", day, now)
    return new


def save_real_prices(prices, now):
    """Save the real prices of each day since the first live one, once ERCOT has posted them all."""
    zones, saved = prices[prices["Location"].isin(CITIES)], load_real()
    days = days_since_the_first(zones["Interval Start"].max().normalize())
    # A day that ERCOT never posted isn't in the table at all. It stays pending, and doesn't hold back the others.
    new = [day for day in days if not has_forecast(saved, day) and has_forecast(zones, day)]
    for day in new:
        live_record.add_real_prices(zones, day, now)
        add_event("prices", day, now, Prices=len(live_record.hours_in(day)) * len(CITIES))
    return new


def grade_days(prices, now):
    """Grade each live day whose real prices are in, once. prices has the days before it too, for the simple guesses."""
    log, real, live, graded = load_log(), load_real(), load_live(), []
    for day in live["Interval Start"].dt.normalize().unique() if len(live) else []:
        if has_forecast(real, day) and not has_event(log, "graded", day):
            add_event("graded", day, now, **grade_day(day, with_real_prices(live, prices)))
            graded.append(day)
    return graded


def with_real_prices(live, prices):
    """The live forecasts with their likely ranges, the real prices we saved, and the two simple guesses."""
    hour, real = ["Interval Start", "Location"], load_real()
    if len(real):
        posted = real.drop(columns="Saved At").melt("Interval Start", var_name="Location", value_name="SPP")
        rows = live.merge(posted, on=hour, how="left")
    else:
        rows = live.assign(SPP=float("nan"))
    ranges = load_ranges()
    rows = rows.merge(ranges, on=hour, how="left") if len(ranges) else rows.assign(Low=float("nan"), High=float("nan"))
    return add_simple_guesses(rows, prices)


def grade_day(day, rows):
    """One day's average misses, in $/MWh, and how many of its prices landed in the likely ranges."""
    rows = keep_shared_hours(rows[rows["Interval Start"].dt.normalize() == day])
    misses = grade(rows).loc["All hours", RIVALS].round(2)
    return {
        "Prices": len(rows), "Polaris": misses["Forecast"], "Yesterday": misses["Yesterday"], "Last Week": misses["Last Week"],
        "In Range": "" if rows["Low"].isna().any() else int(held(rows).sum()),
    }


def day_by_day(now):
    """How each day since the first live one went, oldest first. The site shows these."""
    live, log = load_live(), load_log()
    if len(live) == 0:
        return []
    by_day = live.groupby(live["Interval Start"].dt.normalize())
    written = by_day.agg(issued=("Issued At", "first"), average=("Forecast", "mean"))
    days = []
    for day in sorted([*written.index, *missed_days(live, now)]):
        entry = {"day": f"{day:%Y-%m-%d}"}
        if day not in written.index:
            days.append(entry | {"status": "missed"})
            continue
        entry |= {"status": "waiting" if now < deadline_for(day) + PRICES_DUE else "pending"}
        entry |= {"issued_at": written.loc[day, "issued"].isoformat(), "average": round(float(written.loc[day, "average"]), 2)}
        line = log[(log["What"] == "graded") & (log["Day"] == entry["day"])]
        if len(line):
            line = line.iloc[0]
            entry |= {"status": "graded", "hours": int(line["Prices"]), "bot": float(line["Polaris"]), "yesterday": float(line["Yesterday"])}
            entry |= {"last_week": float(line["Last Week"]), "inside": None if pd.isna(line["In Range"]) else int(line["In Range"])}
        days.append(entry)
    return days


# --- Checking ---


def check(prices):
    """Stop with an error if anything in the record was changed or removed, or doesn't add up. Return the log.

    prices is history.saved_prices(). Each grade is worked out again from it and the forecasts.
    """
    log, live = load_log(), load_live()
    check_chain()
    if log.duplicated(["What", "Day"]).any():
        raise ValueError("The log has the same line twice for one day.")
    for what, name in FILE_OF.items():
        check_lines(log[log["What"] == what], getattr(live_record, name))

    forecasts, missed = (set(log.loc[log["What"] == what, "Day"]) for what in ("forecast", "missed"))
    if forecasts & missed:
        raise ValueError(f"These days are both missed and forecast: {sorted(forecasts & missed)}")
    for day, rows in live.groupby(live["Interval Start"].dt.normalize()) if len(live) else []:
        live_record.check_complete(rows, day)
        if (rows["Issued At"] >= deadline_for(day)).any():
            raise ValueError(f"The forecast for {day:%Y-%m-%d} was made after its deadline.")
    rows = with_real_prices(live, prices) if len(live) else live
    for _, line in log[log["What"] == "graded"].iterrows():
        again = grade_day(pd.Timestamp(line["Day"], tz=TEXAS_TIME), rows)
        if any(line[name] != value for name, value in again.items() if value != ""):
            raise ValueError(f"The grade for {line['Day']} doesn't match its forecasts and prices: {again}")
    return log


def check_chain():
    """Work out every fingerprint again. Each one depends on all the lines before it."""
    with open(LOG_FILE, newline="") as file:
        header, *lines = file.read().splitlines()
    if header != as_csv(COLUMNS):
        raise ValueError("The log has other columns than it should.")
    previous = ""
    for line in lines:
        text, _, mark = line.rpartition(",")
        if mark != chain(previous, text):
            raise ValueError(f"The log was changed. This line doesn't fit its fingerprint, or the line before it: {line}")
        previous = mark


def check_lines(logged, path):
    """Compare one of the record's files with what the log says about it."""
    days = set()
    if path.exists():
        with open(path, newline="") as file:
            days = {line.split(",", 2)[1][:10] for line in list(file)[1:]}
    if days != set(logged["Day"]):
        raise ValueError(f"{path.name} and the log don't have the same days. The difference: {sorted(days ^ set(logged['Day']))}")
    for day, mark in zip(logged["Day"], logged["Lines"]):
        if fingerprint(lines_of(path, pd.Timestamp(day))) != mark:
            raise ValueError(f"The lines for {day} in {path.name} were changed after they were written.")


def check_only_grew(version):
    """Stop with an error unless each file still starts with exactly what it held in an earlier version in git."""
    for path in [LOG_FILE, *(getattr(live_record, name) for name in FILE_OF.values())]:
        before = subprocess.run(["git", "show", f"{version}:./{path.name}"], cwd=path.parent, capture_output=True)
        if before.returncode:
            continue  # it didn't exist yet
        if not path.exists() or not path.read_bytes().startswith(before.stdout):
            raise ValueError(f"{path.name} isn't what it was in {version} with more lines after it.")


def main():
    log = check(history.saved_prices())
    for version in sys.argv[1:]:
        check_only_grew(version)
        print(f"Every file still starts with what it held in {version}.")
    print(f"The record is whole: {len(log)} lines, and every fingerprint fits.")
    counts = log["What"].value_counts()
    print(f"{counts.get('forecast', 0)} days with a forecast, {counts.get('graded', 0)} graded and {counts.get('missed', 0)} missed")
    print(f"Newest fingerprint: {log['Fingerprint'].iloc[-1]}")


if __name__ == "__main__":
    main()
