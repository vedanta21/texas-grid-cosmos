"""Forecast how much power Texas will use, and how much wind and sun will give.

Usage: .venv/bin/python power.py   (run download_power.py and download_weather.py first)

Wind and sun cost nothing to run, so their power gets used first. Plants that burn fuel
make most of the rest, and the more they have to make, the higher the price. So Polaris
looks at the leftover demand: what's left after wind and sun have done their part.

ERCOT forecasts all three, but Polaris can't have its old forecasts from before 10 AM (see
download_power.py). So it makes its own, from the weather forecasts it already gets. There's
a ridge model for each of the three and each hour of the day. Every Monday they're trained
again on the real readings up to five days before, then used for that week.
"""

import numpy as np
import pandas as pd

from bot import CHOOSING_START, TEST_START, forecast, train
from inputs import degrees_past, forecast_known_at
from places import CITIES
from prices import POWER_FORECASTS_FILE, TEXAS_TIME, load_power, load_weather, save_table
from score import mean_absolute_error

# How many days each one learns from, chosen on the year before the test. Texas is building
# solar farms so fast that a reading from a year ago says little about today.
MEMORY = {"Demand": 730, "Wind Power": 730, "Solar Power": 182}
FEWEST_DAYS = 90  # don't trust a model that learned from less than this
PENALTY = 10

# The newest reading a model learns from is five days older than the Monday it starts on.
# EIA posts each day's readings the next morning, so it can even be a few days late.
NEWEST_READING = pd.Timedelta(days=5)
POSTED_AFTER = pd.Timedelta(days=1, hours=12)  # by noon on the next day

# Wind turbines start at about 7 mph, and from about 27 they make all they can. In between,
# their power grows with the cube of the wind's speed.
WIND_STARTS, WIND_FULL = 7, 27

# Heaters come on long before it's cold enough to move prices, so demand gets its own marks
# to count degrees from, in °F.
COLD_BELOW = [60, 40]
HEAT_ABOVE = [75, 90]


def turbine_power(speed):
    """The share of its full power a turbine makes at each wind speed, from 0 to 1."""
    working = speed.clip(WIND_STARTS, WIND_FULL)
    return (working**3 - WIND_STARTS**3) / (WIND_FULL**3 - WIND_STARTS**3)


def weather_signs(weather):
    """What each of the three models looks at: a table for each, with a row per hour."""
    temperature, wind, sunshine = (
        weather.pivot(index="Interval Start", columns="Place", values=name)
        for name in ("Temperature", "Wind Speed", "Sunshine")
    )
    hours = temperature.index
    last_hour = is_last_hour(hours)
    turn = 2 * np.pi * hours.dayofyear / 365.25
    calendar = pd.DataFrame({
        "year_wave_1": np.sin(turn),
        "year_wave_2": np.cos(turn),
        "years": (hours - hours[0]).days / 365.25,  # because Texas keeps growing
    }, index=hours)

    demand = calendar.copy()
    for city, _, _ in CITIES.values():
        demand[f"{city}_temperature"] = temperature[city]
        demand = demand.assign(**degrees_past(city, temperature[city], COLD_BELOW, HEAT_ABOVE))
    # Panels on people's roofs cut what the grid has to deliver.
    demand["sunshine"] = sunshine[[city for city, _, _ in CITIES.values()]].mean(axis=1, skipna=False)
    for number, name in [(0, "monday"), (4, "friday"), (5, "saturday"), (6, "sunday")]:
        demand[name] = (hours.weekday == number).astype(float)

    # The wind can arrive an hour early or late, so average each hour with its neighbors. At
    # 11 PM, the hour after belongs to a day we don't have yet, so 11 PM counts twice.
    turbines = turbine_power(wind)
    after = turbines.shift(-1)
    after[last_hour] = turbines[last_hour]
    blowing = (turbines.shift(1) + turbines + after) / 3

    # A sunshine reading covers the hour before its time stamp. At 11 PM there's no sun.
    shining = sunshine.shift(-1)
    shining[last_hour] = 0.0
    return {"Demand": demand, "Wind Power": calendar.join(blowing), "Solar Power": calendar.join(shining)}


def is_last_hour(hours):
    """True for 11 PM, the last hour of each day."""
    return hours.hour == 23


def forecast_power(weather, power):
    """Forecast all three in gigawatts for every hour, learning only from the days before.

    An hour is blank when it lacks a weather forecast, or there's too little to learn from.
    """
    tables = weather_signs(weather)
    hours = tables["Demand"].index
    day = hours.tz_localize(None).normalize()
    monday = day - pd.to_timedelta(day.weekday, unit="D")
    real = power.set_index("Interval Start")[list(MEMORY)].reindex(hours) / 1000

    newest, needed = day[real.notna().all(axis=1)].max(), monday.max() - NEWEST_READING
    if newest < needed:
        raise ValueError(f"The newest power readings are from {newest:%B %d, %Y}. This week's models need them through {needed:%B %d}.")

    result = pd.DataFrame({"Interval Start": hours})
    for reading, memory in MEMORY.items():
        names = list(tables[reading])
        inputs, answers = tables[reading].to_numpy(dtype=float), real[reading].to_numpy()
        usable = ~np.isnan(inputs).any(axis=1)
        can_teach = usable & ~np.isnan(answers)
        expected = np.full(len(hours), np.nan)
        for rows in result.groupby(hours.hour).indices.values():
            for week in np.unique(monday[rows]):
                newest = week - NEWEST_READING
                is_past = (day[rows] <= newest) & (day[rows] > newest - pd.Timedelta(days=memory))
                past, now = rows[is_past & can_teach[rows]], rows[(monday[rows] == week) & usable[rows]]
                if len(past) >= FEWEST_DAYS and len(now):
                    model = train(inputs[past], answers[past], names, PENALTY)
                    expected[now] = forecast(model, inputs[now])[0].clip(min=0)
        result[reading] = expected

    # Known once the last weather forecast it looked at was out, and the last reading.
    last_looked_at = hours + pd.to_timedelta(np.where(is_last_hour(hours), 0, 1), unit="h")
    readings_out = (monday - NEWEST_READING + POSTED_AFTER).tz_localize(TEXAS_TIME)
    result["Known At"] = np.maximum(forecast_known_at(last_looked_at), readings_out)
    return result


def update():
    """Make the forecasts again from the newest weather and readings, and save them."""
    expected = forecast_power(load_weather(), load_power())
    save_table(expected, POWER_FORECASTS_FILE)
    return expected


def main():
    expected = update()
    print(f"Saved {len(expected):,} rows to {POWER_FORECASTS_FILE}")

    print(f"\nAverage miss in gigawatts, from {CHOOSING_START} to the day before {TEST_START}")
    both = expected.merge(load_power(), on="Interval Start", suffixes=("", " Real")).dropna()
    both = both[both["Interval Start"].dt.strftime("%Y-%m-%d").between(CHOOSING_START, TEST_START, inclusive="left")]
    for reading in MEMORY:
        real = both[f"{reading} Real"] / 1000
        print(f"  {reading:11} {mean_absolute_error(real, both[reading]):.2f} of {real.mean():.1f} on average")


if __name__ == "__main__":
    main()
