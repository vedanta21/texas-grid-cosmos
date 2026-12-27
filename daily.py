"""Forecast the next day before its auction closes, and grade the days that are over.
Each forecast gets a likely range (see ranges.py), and each day the chance of a price
spike (see spikes.py). It also saves ERCOT's own forecasts of demand, wind and solar
power, before they're taken down.

Usage: .venv/bin/python daily.py

GitHub does this every day by itself (see on_github.py), so there's no need to. If you do run it
by hand, it gets GitHub's newest lines first. The next day can be forecast between 6 and 10 AM
Texas time. By 6, the last weather forecast the bot needs is out. (It's 7 once a year, for the
day the clocks go back.) At 10, the auction for the next day closes, and a forecast made after
that wouldn't count. Running it again is harmless: a day that already has its forecast is left
alone.
"""

import traceback

import pandas as pd

import download_grid
import download_prices
import download_weather
import export_site_data
import history
import live_log
import publish
import spikes
from bot import BOT_INPUTS, INPUT_GROUPS, walk_forward
from bot_report import add_simple_guesses, grade, keep_shared_hours
from inputs import PRICE_DAYS, add_blank_day, build_inputs, check_no_late_inputs, forecast_known_at
from live_record import (
    add_chances_to_record,
    add_forecast,
    add_ranges_to_record,
    deadline_for,
    has_forecast,
    hours_in,
    hours_to_forecast,
    load_chances,
    load_live,
    load_ranges,
    missed_days,
    next_open_day,
)
from places import ZONE_NAMES
from prices import load_prices, load_weather, texas_now
from ranges import add_ranges


def weather_ready_at(day):
    """When the last weather forecast for a day is out: 6 AM the day before, or 7 AM if the clocks go back that day."""
    return forecast_known_at(pd.Series(hours_in(day))).max()


def missing_price_days(prices, day):
    """The days whose prices the bot looks back at for this day's forecast, but that aren't saved. Saved days are whole."""
    saved = set(prices["Interval Start"].dt.normalize().unique())
    return [earlier for days in PRICE_DAYS if (earlier := day - pd.DateOffset(days=days)) not in saved]


def still_missing(prices, weather, day):
    """Say what the bot needs that isn't out yet, or None if it has everything."""
    if days := missing_price_days(prices, day):
        return f"ERCOT's prices for {' and '.join(f'{earlier:%B} {earlier.day}' for earlier in days)}"
    # What's left is the weather. Only a blank that the bot would look at counts, so ask its own inputs.
    inputs, _ = inputs_for(prices, weather, day)
    rows = inputs[inputs["Interval Start"].isin(hours_to_forecast(day))]
    if rows[BOT_INPUTS].isna().any(axis=None):
        return "some of the weather forecasts it needs"
    return None


def inputs_for(prices, weather, day):
    """The inputs up to a day whose prices aren't out yet, and when each one was known."""
    earlier = prices[prices["Interval Start"] < day]
    inputs, known_at = build_inputs(add_blank_day(earlier, day), weather)
    check_no_late_inputs(inputs, known_at)
    return inputs, known_at


def forecast_day(prices, weather, day):
    """Forecast one day whose prices aren't out yet, using exactly the replay's code."""
    inputs, _ = inputs_for(prices, weather, day)
    return walk_forward(inputs, day.tz_localize(None), day.tz_localize(None))


def newest_inputs(prices, weather, day):
    """When the newest price and the newest weather forecast behind a day's forecast came out."""
    _, known_at = inputs_for(prices, weather, day)
    rows = known_at[known_at["Interval Start"].dt.normalize() == day]
    weather_inputs = [name for group in ("temperature", "sunshine", "wind") for name in INPUT_GROUPS[group]]
    return {
        "Prices Known At": rows[INPUT_GROUPS["recent prices"]].max().max(),
        "Weather Known At": rows[weather_inputs].max().max(),
    }


def replay_year_before(prices, weather, day):
    """What the bot would have said on each day of the year before this one."""
    inputs, known_at = build_inputs(prices[prices["Interval Start"] < day], weather)
    check_no_late_inputs(inputs, known_at)
    first, last = (day - pd.DateOffset(days=days) for days in (spikes.DAYS_BACK, 1))
    return walk_forward(inputs, first.tz_localize(None), last.tz_localize(None))


def ranges_for(past, forecast):
    """The likely ranges around a day's forecast, from the bot's newest misses."""
    return add_ranges(pd.concat([past, forecast], ignore_index=True)).tail(len(forecast))


def chances_for(past, forecast):
    """Each zone's chance of a price spike, from the past forecasts most like this one."""
    days = spikes.dearest_hours(pd.concat([past, forecast], ignore_index=True))
    return spikes.add_chances(days).tail(forecast["Location"].nunique())


def make_live_forecast(now):
    """Write down the next day's forecast, its ranges and its chances, if they're not there yet. The downloads are done by now."""
    day = next_open_day(now)
    name = f"{day:%A, %B} {day.day}"
    has_ranges, has_chances = (has_forecast(record, day) for record in (load_ranges(), load_chances()))
    if has_forecast(load_live(), day) and has_ranges and has_chances:
        print(f"{name} already has its forecast, so there's nothing to add.")
        return
    prices, weather = load_prices(), load_weather()
    missing = still_missing(prices, weather, day)
    if missing:
        print(f"Too early to forecast {name}: {missing} aren't out yet.")
        print(f"Run this again on {deadline_for(day):%A} between {weather_ready_at(day).hour} and 10 AM, Texas time.")
        return
    # Writing something down checks the clock again, and refuses if it's too late.
    if not has_forecast(load_live(), day):
        forecast = forecast_day(prices, weather, day)
        about = {"Model": live_log.RUNNING_MODEL, **newest_inputs(prices, weather, day), "Downloaded At": now.floor("s")}
        add_forecast(forecast, texas_now())
        live_log.add_event("forecast", day, texas_now(), **about)
        live_log.save_weather(weather, texas_now())
        print(f"Wrote down {len(forecast)} forecasts for {name}. The average is ${forecast['Forecast'].mean():.2f}.")
    live = load_live()
    forecast = live[live["Interval Start"].dt.normalize() == day]
    past = replay_year_before(prices, weather, day)
    if not has_ranges:
        ranges = ranges_for(past, forecast)
        add_ranges_to_record(ranges, texas_now())
        live_log.add_event("ranges", day, texas_now())
        print(f"Wrote down their likely ranges. Half are narrower than ${(ranges['High'] - ranges['Low']).median():.2f}.")
    if not has_chances:
        chances = chances_for(past, forecast)
        add_chances_to_record(chances, texas_now())
        live_log.add_event("chances", day, texas_now())
        top = chances.loc[chances["Chance"].idxmax()]
        print(f"Wrote down each zone's chance of a price above ${spikes.MARK}. The highest is {top['Chance']:.0%}, in {ZONE_NAMES[top['Location']]}.")


def grade_finished_days(now):
    """Write down the days that were missed, and grade the ones whose real prices are out. Return the missed ones."""
    missed = live_log.log_misses(now)
    live_log.save_real_prices(load_prices(), now)
    live_log.grade_days(history.saved_prices(), now)
    return missed


def show_record():
    live = load_live()
    missed = missed_days(live, texas_now())
    if missed:
        print(f"No forecast was written down in time for {', '.join(f'{day:%B} {day.day}' for day in missed)}.")
    zones = load_prices()[["Interval Start", "Location", "SPP"]]
    finished = live.merge(zones, on=["Interval Start", "Location"], how="left")
    finished = keep_shared_hours(add_simple_guesses(finished, load_prices())) if len(live) else live
    if len(finished) == 0:
        print("The live record has no finished days to grade yet.")
        return
    print("\nLive record, average miss in $/MWh")
    print(grade(finished).loc[["All hours"]].to_string(float_format="%.2f"))


def save_grid_forecasts():
    """Save ERCOT's own forecasts. The bot doesn't use them, so a problem here is shown but stops nothing."""
    try:
        download_grid.main()
    except Exception:
        traceback.print_exc()
        print("ERCOT's own forecasts weren't all saved. They stay up for a week, so the next run will try again.")


def main():
    history.unpack()
    try:
        download_prices.add_new_days()
        download_weather.main()
        print()
        make_live_forecast(texas_now())
        grade_finished_days(texas_now())
        show_record()
    finally:
        save_grid_forecasts()  # ERCOT takes these down, so save them even if something above failed
    export_site_data.main()


if __name__ == "__main__":
    publish.pull()
    main()
