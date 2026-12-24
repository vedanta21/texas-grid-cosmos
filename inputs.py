"""Build one table of model inputs: a row for each load zone and hour.

Usage: .venv/bin/python inputs.py

Every input comes with the time it became known. The table isn't saved if any
input was still unknown at 10 AM Central the day before the price it predicts.
"""

import numpy as np
import pandas as pd

from places import CITIES, TEXAS
from prices import DATA_DIR, load_prices, load_weather, save_table
from simple_guess import load_zones_only, same_hour_earlier

INPUTS_FILE = DATA_DIR / "model_inputs.csv"

PRICE_DAYS = [1, 2, 7]

# Open-Meteo's previous_day2 comes from the newest forecast started at least 48
# hours before the hour it describes. That forecast then takes hours to publish:
# 5.5 to 6.4 when we checked on Dec 23, 2026, so 7 is on the safe side.
FORECAST_LEAD = pd.Timedelta(hours=48)
PUBLISHING_TIME = pd.Timedelta(hours=7)

# People use more power on cold days and on hot days, and prices climb fastest at
# the extremes. So count the degrees past each of these marks, in °F.
COLD_BELOW = [50, 32]
HEAT_ABOVE = [75, 95]

# The plants that burn fuel are used cheapest first, so the last gigawatts cost the most.
# Count how far the leftover demand is past each of these marks, in gigawatts.
LEFTOVER_ABOVE = [30, 40, 50, 60]

# These come from the calendar, so they are always known.
CALENDAR_INPUTS = [
    "hour", "weekday", "month", "monday", "saturday", "sunday", "year_wave_1", "year_wave_2",
]


def forecast_known_at(hours):
    """When the forecast we use for each hour was out: 48 hours before, plus publishing."""
    return hours - FORECAST_LEAD + PUBLISHING_TIME


def day_before_at(hours, clock):
    """For each hour, give a clock time (like "10:00") on the day before, in the same time zone."""
    day = hours.dt.tz_localize(None).dt.normalize()
    moment = day - pd.DateOffset(days=1) + pd.Timedelta(f"{clock}:00")
    return moment.dt.tz_localize(hours.dt.tz)


def deadline(hours):
    """The auction closes at 10 AM the day before. Nothing later may be used."""
    return day_before_at(hours, "10:00")


def degrees_past(place, temperature, cold_below=COLD_BELOW, heat_above=HEAT_ABOVE):
    """How far each temperature is past every mark, like 5 past the mark at 32 for 27 °F."""
    cold = {f"{place}_cold_below_{mark}": (mark - temperature).clip(lower=0) for mark in cold_below}
    hot = {f"{place}_heat_above_{mark}": (temperature - mark).clip(lower=0) for mark in heat_above}
    return cold | hot


def build_inputs(prices, weather, market=TEXAS, power=None):
    """Return two tables with matching rows: the inputs, and when each was known.

    power is what power.py expects of demand, wind power and solar power. Only trial.py
    gives it. Without it, the inputs made from it are left out.
    """
    zones = load_zones_only(prices)
    hours = zones["Interval Start"]
    # ERCOT posts a day's prices by about 1:30 PM the day before.
    zones["Posted"] = day_before_at(hours, "13:30")

    inputs = zones[["Interval Start", "Location", "SPP"]].copy()
    known_at = zones[["Interval Start", "Location"]].copy()

    # Prices for the same hour on earlier days. Each price brings along the time
    # it was posted, so a wrong number of days would show up as a late input.
    for days in PRICE_DAYS:
        name = f"price_{days}_days_ago"
        earlier = same_hour_earlier(zones, days, ["SPP", "Posted"])
        inputs[name] = earlier["SPP"]
        known_at[name] = earlier["Posted"]

    # The latest day whose prices are out by the deadline is the day before.
    # Its prices were posted the afternoon before that.
    day = hours.dt.tz_localize(None).dt.normalize()
    daily = zones.groupby(["Location", day]).agg(
        average=("SPP", "mean"), final=("SPP", "last"), posted=("Posted", "max")
    )
    latest_day = pd.MultiIndex.from_arrays([zones["Location"], day - pd.DateOffset(days=1)])
    latest = daily.reindex(latest_day).set_axis(zones.index)
    inputs["latest_day_average_price"] = latest["average"]
    known_at["latest_day_average_price"] = latest["posted"]
    # The price at 11 PM, the last one before the target day begins.
    inputs["latest_day_final_price"] = latest["final"]
    known_at["latest_day_final_price"] = latest["posted"]

    inputs["hour"] = hours.dt.hour
    inputs["weekday"] = hours.dt.weekday  # Monday is 0
    inputs["month"] = hours.dt.month
    for number, name in [(0, "monday"), (5, "saturday"), (6, "sunday")]:
        inputs[name] = (hours.dt.weekday == number).astype(float)
    # Two waves that repeat every year. Together they mark the time of year without
    # a jump from December 31 to January 1.
    turn = 2 * np.pi * hours.dt.dayofyear / 365.25
    inputs["year_wave_1"] = np.sin(turn)
    inputs["year_wave_2"] = np.cos(turn)

    # Weather is matched on the exact moment, offset included, so the clock
    # changes can't mix up two hours.
    forecast_known = forecast_known_at(hours)
    city = zones["Location"].map({zone: place[0] for zone, place in market.zones.items()})
    by_place = weather.set_index(["Place", "Interval Start"])[["Temperature", "Wind Speed"]]

    def add_weather(place, column, name):
        wanted = pd.MultiIndex.from_arrays([place, hours])
        inputs[name] = by_place[column].reindex(wanted).to_numpy()
        known_at[name] = forecast_known.where(inputs[name].notna())

    add_weather(city, "Temperature", "city_temperature")
    add_weather(city, "Wind Speed", "city_wind")
    for area, _, _ in market.wind_areas:
        everywhere = pd.Series(area, index=zones.index)
        add_weather(everywhere, "Wind Speed", f"{area.lower()}_wind")

    # All of Texas shares one grid, so a cold night in Dallas also raises prices in
    # Midland. This is the average temperature over the 8 cities.
    statewide = f"{market.name}_temperature"
    cities = [city for city, _, _ in market.cities]
    temperatures = weather.pivot(index="Interval Start", columns="Place", values="Temperature")[cities]
    inputs[statewide] = temperatures.mean(axis=1, skipna=False).reindex(hours).to_numpy()
    known_at[statewide] = forecast_known.where(inputs[statewide].notna())

    # How much sunshine the whole day should bring, in kilowatt-hours per square meter.
    # That takes every hour of the day, so it's known when the last one is.
    sunshine = weather.pivot(index="Interval Start", columns="Place", values="Sunshine")
    whole_day_known = forecast_known.groupby(day).transform("max")
    for side, places in market.sun_places.items():
        watts = sunshine[places].mean(axis=1, skipna=False).reindex(hours.unique())
        total = watts.groupby(watts.index.tz_localize(None).normalize()).agg(lambda hourly: hourly.sum(skipna=False))
        inputs[f"{side}_sunshine"] = total.reindex(day).to_numpy() / 1000
        known_at[f"{side}_sunshine"] = whole_day_known.where(inputs[f"{side}_sunshine"].notna())

    # What Polaris expects of demand, wind power and solar power, for all of Texas (power.py).
    # Plants that burn fuel make most of what's left of demand after wind and sun.
    power_names = []
    if power is not None:
        expected = power.set_index("Interval Start").reindex(hours).set_axis(zones.index)
        inputs["demand"] = expected["Demand"]
        inputs["wind_power"] = expected["Wind Power"]
        inputs["solar_power"] = expected["Solar Power"]
        inputs["leftover_demand"] = expected["Demand"] - expected["Wind Power"] - expected["Solar Power"]
        power_names = ["demand", "wind_power", "solar_power", "leftover_demand"]
        for name in power_names:
            known_at[name] = expected["Known At"].where(inputs[name].notna())

    # The same forecasts for the day before, known a day sooner. They tell the bot
    # whether it's getting warmer, windier or sunnier than when yesterday's prices were set.
    names = [
        "city_temperature", "city_wind", *(f"{area.lower()}_wind" for area, _, _ in market.wind_areas),
        statewide, *(f"{side}_sunshine" for side in market.sun_places), *power_names,
    ]
    clock = zones[["Interval Start", "Location"]]
    values = same_hour_earlier(clock.join(inputs[names]), 1, names)
    times = same_hour_earlier(clock.join(known_at[names]), 1, names)
    for name in names:
        inputs[f"day_before_{name}"] = values[name]
        known_at[f"day_before_{name}"] = times[name]

    # Known as soon as the temperature forecast is.
    for place in ("city", market.name):
        for name, degrees in degrees_past(place, inputs[f"{place}_temperature"]).items():
            inputs[name] = degrees
            known_at[name] = known_at[f"{place}_temperature"]
    if power is not None:
        for name in ("leftover_demand", "day_before_leftover_demand"):
            for mark in LEFTOVER_ABOVE:
                inputs[f"{name}_above_{mark}"] = (inputs[name] - mark).clip(lower=0)
                known_at[f"{name}_above_{mark}"] = known_at[name]

    return inputs, known_at


def add_blank_day(prices, day):
    """Add a row for each zone and hour of a day whose prices aren't posted yet.

    The price is left blank. This is how the bot gets its inputs for tomorrow.
    """
    hours = pd.date_range(day, day + pd.DateOffset(days=1), freq="h", inclusive="left")
    blank = pd.DataFrame(
        [(hour, zone, "Load Zone") for hour in hours for zone in CITIES],
        columns=["Interval Start", "Location", "Location Type"],
    )
    return pd.concat([prices, blank], ignore_index=True)


def input_names(inputs):
    """The columns a model may use. SPP is the real price, which is the answer."""
    return [name for name in inputs if name not in ("Interval Start", "Location", "SPP")]


def hours_to_spare(known_at):
    """For each input, the fewest hours between being known and the deadline.

    A negative number means the input was used before anyone could have known it.
    """
    limit = deadline(known_at["Interval Start"])
    names = [name for name in known_at if name not in ("Interval Start", "Location")]
    return pd.Series(
        {name: (limit - known_at[name]).min() / pd.Timedelta(hours=1) for name in names}
    )


def check_no_late_inputs(inputs, known_at):
    """Stop with an error if any input is late, or never says when it was known."""
    unexplained = set(input_names(inputs)) - set(CALENDAR_INPUTS) - set(known_at)
    if unexplained:
        raise ValueError(f"No known time for: {sorted(unexplained)}")

    spare = hours_to_spare(known_at)
    late = spare[spare < 0]
    if len(late):
        raise ValueError(f"Known only after the 10 AM deadline: {sorted(late.index)}")


def main():
    inputs, known_at = build_inputs(load_prices(), load_weather())
    check_no_late_inputs(inputs, known_at)
    save_table(inputs, INPUTS_FILE)
    print(f"Saved {len(inputs):,} rows to {INPUTS_FILE}")

    names = input_names(inputs)
    print("\nFewest hours between an input being known and the 10 AM deadline")
    spare = hours_to_spare(known_at)
    for name in names:
        print(f"  {name:29} {f'{spare[name]:.1f}' if name in spare else 'always known'}")

    print("\nBlank inputs")
    print(inputs[names].isna().sum().to_string())
    print(f"\nRows with every input filled in: {inputs[names].notna().all(axis=1).sum():,}")


if __name__ == "__main__":
    main()
