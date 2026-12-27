"""The steps of the daily job on GitHub (.github/workflows/daily.yml).

Usage: python on_github.py forecast   the next day's forecast, between 6 and 10 AM in Texas
       python on_github.py grade      missed days, real prices and grades
       python on_github.py grid       ERCOT's own forecasts, which it takes down after a week
       python on_github.py site       the website's files, made and checked

Each step starts from what's on GitHub, works out what's due and puts it there. Running one
twice changes nothing the second time. If something goes wrong, the step fails with the exact
error, and the clock (clock.py) starts the job again half an hour later, on another computer.
"""

import os
import sys
import traceback

import pandas as pd

import check_site
import daily
import download_grid
import download_prices
import download_weather
import export_site_data
import history
import live_log
import publish
from live_record import deadline_for, has_forecast, load_chances, load_live, load_ranges, load_real, next_open_day
from prices import load_prices, texas_now

LAST_PUSH = pd.Timedelta(minutes=2)  # before the deadline, so that even a slow push is done in time
PRICES_OUT = pd.Timedelta(hours=2.5)  # ERCOT posts a day's prices no sooner than this after its auction closes
TRIES = 3


def name_of(day):
    return f"{day:%A, %B} {day.day}"


def tell(text):
    """Say something in the job's log, and on the run's own page."""
    print(text, flush=True)
    if page := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(page, "a") as file:
            file.write(f"{text}\n\n")


def mark(kind, title, text):
    """Say it, and put a mark on the run that people see in the list of runs."""
    print(f"::{kind} title={title}::{text}", flush=True)
    tell(text)


def put_online(message, before=None):
    """Push the new lines, if there are any, and tell the job's next steps about it."""
    if publish.push(message, before) and (answers := os.environ.get("GITHUB_OUTPUT")):
        with open(answers, "a") as file:
            file.write("published=true\n")


def is_written(day):
    return all(has_forecast(record, day) for record in (load_live(), load_ranges(), load_chances()))


def forecast():
    day = next_open_day(texas_now())
    if is_written(day):
        tell(f"{name_of(day)} already has its forecast, so nothing was added.")
        return
    ready = daily.weather_ready_at(day)
    if texas_now() < ready:
        tell(f"It's too early to forecast {name_of(day)}. The last weather forecast it needs is out at {ready.hour} AM on {name_of(ready)}.")
        return
    history.unpack()
    if daily.missing_price_days(load_prices(), day):
        download_prices.add_new_days()  # yesterday's run usually saved them, and then ERCOT isn't needed at all
    download_weather.add_new_days()
    problem = None
    try:
        daily.make_live_forecast(texas_now())
    except Exception as error:  # the forecast can be good without its ranges or its chances
        traceback.print_exc()
        problem = error
    if not has_forecast(load_live(), day):
        raise problem or SystemExit(f"There's no forecast for {name_of(day)} yet, because something it needs isn't out. See above.")
    put_online(f"Forecast for {day:%B} {day.day}, {day.year}", before=deadline_for(day) - LAST_PUSH)
    written = load_live()
    average = written.loc[written["Interval Start"].dt.normalize() == day, "Forecast"].mean()
    tell(f"Published the forecast for {name_of(day)}. The average price is ${average:.2f}.")
    if problem:
        raise problem


def grade():
    now = texas_now()
    history.unpack()
    problem = None
    # The newest day whose prices should be out. Its auction closed 2.5 hours ago or more.
    due = next_open_day(now - PRICES_OUT) - pd.DateOffset(days=1)
    if download_prices.days_to_get(load_prices(), due):
        try:
            download_prices.add_new_days()
        except Exception as error:  # a missed day has to be written down even when ERCOT can't be reached
            traceback.print_exc()
            problem = error
    missed = daily.grade_finished_days(now)
    days = live_log.day_by_day(now)
    graded = [day for day in days if day["status"] == "graded"]
    put_online(describe(missed, load_real()))
    for day in days:
        if day["status"] == "pending":
            mark("warning", "Pending", f"ERCOT's prices for {day['day']} aren't here yet. The next run tries again.")
    if graded:
        newest = graded[-1]
        tell(
            f"Newest graded day: {newest['day']}. Polaris missed by ${newest['bot']:.2f} on average, yesterday's price by "
            f"${newest['yesterday']:.2f} and last week's by ${newest['last_week']:.2f}."
        )
    if problem:
        raise problem
    if missed:
        mark("error", "Missed", f"No forecast was published in time for {' or '.join(name_of(day) for day in missed)}.")
        raise SystemExit(1)


def describe(missed, real):
    """What the commit says."""
    words = [f"{day:%B} {day.day} was missed" for day in missed]
    if len(real):
        newest = real["Interval Start"].max()
        words.append(f"Real prices and grades through {newest:%B} {newest.day}, {newest.year}")
    return ". ".join(words)


def grid():
    problem = None
    try:
        download_grid.main()
    except Exception as error:  # it saves every day it can, and ERCOT takes those down after a week
        problem = error
    saved = download_grid.load_grid()["Interval Start"].max()
    put_online(f"ERCOT's own forecasts through {saved:%B} {saved.day}, {saved.year}")
    if problem:
        raise problem


def site():
    export_site_data.main()
    check_site.main()


def main(step):
    """Run a step, and start it over if another run added to the record at the same moment."""
    for attempt in range(TRIES):
        publish.get_newest()  # also takes back what a failed step left behind
        try:
            return step()
        except publish.NotPublished as error:
            print(error, flush=True)
            problem = error
    raise problem


if __name__ == "__main__":
    main({"forecast": forecast, "grade": grade, "grid": grid, "site": site}[sys.argv[1]])
