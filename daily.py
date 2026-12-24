"""Forecast the next day before its auction closes, and grade the days that are over.

Usage: .venv/bin/python daily.py

Run it once a day between 6 and 10 AM Texas time. By 6, the last weather forecast
the bot needs is out. At 10, the auction for the next day closes, and a forecast
made after that wouldn't count. Running it again is harmless: a day that already has
its forecast is left alone.
"""

import pandas as pd

import download_prices
import download_weather
import export_site_data
from bot import walk_forward
from bot_report import add_simple_guesses, grade, keep_shared_hours
from inputs import add_blank_day, build_inputs, check_no_late_inputs
from live_record import add_forecast, deadline_for, has_forecast, load_live, next_open_day
from places import CITIES, WIND_AREAS
from prices import TEXAS_TIME, load_prices, load_weather


def texas_now():
    return pd.Timestamp.now(tz=TEXAS_TIME)


def still_missing(prices, weather, day):
    """Say what the bot needs that isn't out yet, or None if it has everything."""
    end = day + pd.DateOffset(days=1)
    if prices["Interval Start"].max() < day - pd.Timedelta(hours=1):
        return "the prices for the day before it"
    hours = len(pd.date_range(day, end, freq="h", inclusive="left"))
    ready = weather[(weather["Interval Start"] >= day) & (weather["Interval Start"] < end)].dropna()
    if len(ready) < hours * (len(CITIES) + len(WIND_AREAS)):
        return "some of the weather forecasts it needs"
    return None


def forecast_day(prices, weather, day):
    """Forecast one day whose prices aren't out yet, using exactly the replay's code."""
    earlier = prices[prices["Interval Start"] < day]
    inputs, known_at = build_inputs(add_blank_day(earlier, day), weather)
    check_no_late_inputs(inputs, known_at)
    return walk_forward(inputs, day.tz_localize(None), day.tz_localize(None))


def make_live_forecast(now):
    day = next_open_day(now)
    name = f"{day:%A, %B} {day.day}"
    if has_forecast(load_live(), day):
        print(f"{name} already has its forecast, so there's nothing to add.")
        return
    prices, weather = load_prices(), load_weather()
    missing = still_missing(prices, weather, day)
    if missing:
        print(f"Too early to forecast {name}: {missing} aren't out yet.")
        print(f"Run this again on {deadline_for(day):%A} between 6 and 10 AM, Texas time.")
        return
    forecast = forecast_day(prices, weather, day)
    add_forecast(forecast, texas_now())  # checks the clock again, and refuses if it's too late
    print(f"Wrote down {len(forecast)} forecasts for {name}. The average is ${forecast['Forecast'].mean():.2f}.")


def show_record():
    live = load_live()
    zones = load_prices()[["Interval Start", "Location", "SPP"]]
    finished = live.merge(zones, on=["Interval Start", "Location"], how="left")
    finished = keep_shared_hours(add_simple_guesses(finished, load_prices())) if len(live) else live
    if len(finished) == 0:
        print("The live record has no finished days to grade yet.")
        return
    print("\nLive record, average miss in $/MWh")
    print(grade(finished).loc[["All hours"]].to_string(float_format="%.2f"))


def main():
    download_prices.add_new_days()
    download_weather.main()
    print()
    make_live_forecast(texas_now())
    show_record()
    export_site_data.main()


if __name__ == "__main__":
    main()
