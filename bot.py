"""The bot, called Polaris: forecast every hour's price with ridge regression.

Usage: .venv/bin/python bot.py

There is one small model for each zone and hour of the day, 192 in all. Each comes
in three versions, which remember half a year, one year and two years, and the
forecast is the average of the three. Every Monday they are all trained again on
the days before it, then used for that week. Stepping through time like this, and
only ever learning from the past, is called walk-forward testing. It shows how the
bot would really have done.
"""

import numpy as np
import pandas as pd

from inputs import build_inputs, check_no_late_inputs
from prices import DATA_DIR, load_prices, load_weather, save_table
from ridge import fit, predict

FORECASTS_FILE = DATA_DIR / "bot_forecasts.csv"

# choose_settings.py compared the settings on this year...
CHOOSING_START = "2024-12-24"
# ...and the bot is graded on the 12 months after it, which had no say in them.
TEST_START = "2025-12-24"
TEST_END = "2026-12-23"

# How many days each version of a model learns from. A short memory follows changes
# sooner, and a long one has seen more kinds of weather. Their average beats all three.
MEMORIES = [182, 365, 730]
FEWEST_DAYS = 150  # don't trust a model that learned from less than this
PENALTY = 3

# Every input the bot uses, in groups that are easy to explain.
INPUT_GROUPS = {
    "recent prices": [
        "price_1_days_ago",
        "price_2_days_ago",
        "price_7_days_ago",
        "latest_day_average_price",
        "latest_day_final_price",
    ],
    "temperature": [
        "city_temperature",
        "day_before_city_temperature",
        "city_cold_below_50",
        "city_cold_below_32",
        "city_heat_above_75",
        "city_heat_above_95",
        "texas_temperature",
        "day_before_texas_temperature",
        "texas_cold_below_50",
        "texas_cold_below_32",
        "texas_heat_above_75",
        "texas_heat_above_95",
    ],
    "sunshine": [
        "west_sunshine",
        "east_sunshine",
        "day_before_west_sunshine",
        "day_before_east_sunshine",
    ],
    "wind": [
        "city_wind",
        "sweetwater_wind",
        "mccamey_wind",
        "panhandle_wind",
        "day_before_city_wind",
        "day_before_sweetwater_wind",
        "day_before_mccamey_wind",
        "day_before_panhandle_wind",
    ],
    "day of the week": ["monday", "saturday", "sunday"],
    "time of year": ["year_wave_1", "year_wave_2"],
}
BOT_INPUTS = [name for group in INPUT_GROUPS.values() for name in group]


def squeeze(price):
    """Shrink big prices, so a few wild hours can't take over the training.

    This is arcsinh(price / 20). Near $0 it's almost a straight line. Far above
    $20, going up by the same step multiplies the price instead of adding to it.
    Unlike a logarithm, it also works for $0 and below.
    """
    return np.arcsinh(price / 20)


def unsqueeze(value):
    """Turn a squeezed price back into dollars."""
    return 20 * np.sinh(value)


def train(inputs, prices, names, penalty):
    """Learn one model from past hours. Return what forecast() needs.

    inputs has a row per hour and a column per name. Both it and prices are
    already squeezed where they should be.
    """
    # Put every input on the same scale: 0 is its average over the training
    # hours, and 1 is its typical distance from that average.
    middle = inputs.mean(axis=0)
    spread = inputs.std(axis=0)

    # Degrees of extreme cold and heat are 0 nearly all year, so their own spread
    # is tiny, and dividing by it would turn one freezing day into a huge number.
    # They are measured in degrees, so scale them like the temperature.
    for i, name in enumerate(names):
        whole = measured_from(name)
        if whole:
            spread[i] = spread[names.index(whole)]
    spread[spread == 0] = 1  # an input that never changed

    intercept, weights = fit((inputs - middle) / spread, prices, penalty)
    return middle, spread, intercept, weights


def measured_from(name):
    """For an input that counts from a mark, the input it was made from. Otherwise None."""
    for ending, whole in [("_cold_below_", "_temperature"), ("_heat_above_", "_temperature"), ("_above_", "")]:
        if ending in name:
            return name.split(ending)[0] + whole
    return None


def forecast(model, inputs):
    """Return the forecast for each row, and how far each input pushed it."""
    middle, spread, intercept, weights = model
    scaled = (inputs - middle) / spread
    return predict(scaled, intercept, weights), scaled * weights


def walk_forward(
    table, first_day, last_day, names=BOT_INPUTS, squeezed=True,
    penalty=PENALTY, memories=MEMORIES,
):
    """Forecast every hour from first_day to last_day, learning only from before.

    table comes from build_inputs. The result has a row for each forecast, with
    the typical price it started from and the dollars each group of inputs added.
    An hour with a blank input gets no row, because nothing is ever filled in.
    """
    first_day, last_day = pd.Timestamp(first_day), pd.Timestamp(last_day)
    day = table["Interval Start"].dt.tz_localize(None).dt.normalize()
    monday = day - pd.to_timedelta(day.dt.weekday, unit="D")

    to_model = squeeze if squeezed else (lambda price: price)
    to_dollars = unsqueeze if squeezed else (lambda price: price)
    inputs = table[names].to_numpy(dtype=float, copy=True)
    for i, name in enumerate(names):
        if name in INPUT_GROUPS["recent prices"]:
            inputs[:, i] = to_model(inputs[:, i])
    prices = to_model(table["SPP"].to_numpy(dtype=float))

    complete = ~np.isnan(inputs).any(axis=1)
    can_teach = complete & ~np.isnan(prices)
    wanted = complete & (day >= first_day).to_numpy() & (day <= last_day).to_numpy()
    day, monday = day.to_numpy(), monday.to_numpy()

    parts = []
    for rows in table.groupby(["Location", "hour"]).indices.values():
        for week in np.unique(monday[rows[wanted[rows]]]):
            now = rows[wanted[rows] & (monday[rows] == week)]
            answers = []
            for days in memories:
                # Sunday's prices are posted on Saturday afternoon, so they're out
                # well before Monday's deadline, which is 10 AM on Sunday.
                is_past = (day[rows] < week) & (day[rows] >= week - np.timedelta64(days, "D"))
                past = rows[is_past & can_teach[rows]]
                if len(past) < FEWEST_DAYS:
                    raise ValueError(f"Only {len(past)} past hours to learn from before {week}")
                model = train(inputs[past], prices[past], names, penalty)
                answers.append((model[2], *forecast(model, inputs[now])))

            # Average the starting points, the forecasts and every push the same way, so
            # the start plus the pushes is still exactly the forecast.
            start, predicted, pushes = (np.mean(part, axis=0) for part in zip(*answers))
            parts.append(explain(now, start, predicted, pushes, names, to_dollars))

    forecasts = pd.concat(parts).sort_index()
    return table[["Interval Start", "Location", "SPP"]].join(forecasts, how="right")


def explain(rows, start, predicted, pushes, names, to_dollars):
    """Share out the dollars between the typical price and the forecast.

    A ridge model adds up one push per input. The pushes are in squeezed units, so
    turn them into dollars at one exchange rate per hour. That way the typical
    price plus every group's effect is exactly the forecast.
    """
    typical = to_dollars(start)
    dollars = to_dollars(predicted)
    total = pushes.sum(axis=1)
    small_step = 1e-6
    rate_at_start = (to_dollars(start + small_step) - typical) / small_step
    moved = np.abs(total) > small_step
    rate = np.where(moved, (dollars - typical) / np.where(moved, total, 1), rate_at_start)

    columns = {"Forecast": dollars, "Typical": np.full(len(rows), typical)}
    for group, members in INPUT_GROUPS.items():
        used = [i for i, name in enumerate(names) if name in members]
        columns[group] = pushes[:, used].sum(axis=1) * rate
    return pd.DataFrame(columns, index=rows)


def main():
    inputs, known_at = build_inputs(load_prices(), load_weather())
    check_no_late_inputs(inputs, known_at)
    last_day = inputs["Interval Start"].max().strftime("%Y-%m-%d")
    forecasts = walk_forward(inputs, CHOOSING_START, last_day)
    save_table(forecasts, FORECASTS_FILE)
    print(f"Saved {len(forecasts):,} forecasts to {FORECASTS_FILE}")


if __name__ == "__main__":
    main()
