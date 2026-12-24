"""Tests for the games' clues, odds and questions, using made-up prices."""

import numpy as np
import pandas as pd
import pytest

from games import (
    KINDS, Clue, Days, chance_of, check_clues, clock, dollars, every_hour, friendly, highest, make_games, possibilities,
    question, round_dollars,
)
from inputs import build_inputs
from places import CITIES, WIND_AREAS

HIDDEN = {"real", "answer", "result"}  # the only things that may depend on the day itself


def make_history(seed=0):
    """Two months of prices, weather and forecasts around the start of the bot's test."""
    random = np.random.default_rng(seed)
    hours = pd.date_range("2025-11-20", "2026-01-12", freq="h", tz="US/Central", inclusive="left")
    prices = pd.concat(
        pd.DataFrame({
            "Interval Start": hours, "Location": zone, "Location Type": "Load Zone",
            "SPP": 30 + 15 * np.sin(hours.hour / 3) + random.normal(0, 8, len(hours)),
        })
        for zone in CITIES
    )
    places = [*(city for city, _, _ in CITIES.values()), *(area for area, _, _ in WIND_AREAS)]
    weather = pd.concat(
        pd.DataFrame({
            "Interval Start": hours, "Place": place,
            "Temperature": random.normal(50, 10, len(hours)), "Wind Speed": random.uniform(0, 30, len(hours)),
            "Sunshine": random.uniform(0, 900, len(hours)),
        })
        for place in places
    )
    forecasts = prices[["Interval Start", "Location"]].assign(
        Forecast=prices["SPP"] + random.normal(0, 5, len(prices))
    )
    return prices.reset_index(drop=True), weather.reset_index(drop=True), forecasts.reset_index(drop=True)


def games_from(prices, weather, forecasts):
    return make_games(*build_inputs(prices, weather), forecasts)


def test_nothing_a_player_sees_depends_on_the_day_itself_or_later():
    # Ruin every price from the hidden day on, and all weather and forecasts after
    # it. Only the answers may change. The clues, odds and questions must not.
    prices, weather, forecasts = make_history()
    honest = games_from(prices, weather, forecasts)
    assert len(honest[0]) == len(honest[1]) == 19

    for i in [0, 6, 7, 18]:
        day = pd.Timestamp(honest[0][i]["day"], tz="US/Central")
        spoiled, later_weather, later = prices.copy(), weather.copy(), forecasts.copy()
        spoiled.loc[spoiled["Interval Start"] >= day, "SPP"] = 9e5
        after = day + pd.DateOffset(days=1)
        later_weather.loc[later_weather["Interval Start"] >= after, ["Temperature", "Wind Speed"]] = -9e5
        later.loc[later["Interval Start"] >= after, "Forecast"] = 9e5

        for before, now in zip(honest, games_from(spoiled, later_weather, later)):
            seen = lambda entry: {name: value for name, value in entry.items() if name not in HIDDEN}
            assert seen(before[i]) == seen(now[i])
        assert now[i] is not before[i]


def test_a_late_clue_stops_the_run():
    day = pd.Timestamp("2026-01-10")
    limit = pd.Timestamp("2026-01-09 10:00", tz="US/Central")
    check_clues(day, [Clue("Just in time.", limit), Clue("Always known.", None)])
    with pytest.raises(ValueError, match="A minute late"):
        check_clues(day, [Clue("A minute late.", limit + pd.Timedelta(minutes=1))])
    with pytest.raises(ValueError, match="Who knows"):
        check_clues(day, [Clue("Who knows when.", pd.NaT)])


def test_chance_counts_the_days_and_is_never_certain():
    assert chance_of(pd.Series([True] * 3 + [False] * 5)) == 0.4  # (3 + 1) / (8 + 2)
    assert chance_of(pd.Series([True] * 90)) == 0.989  # 91 / 92
    assert chance_of(pd.Series([False] * 90)) == 0.011  # 1 / 92


def make_days(real, forecast):
    """A stand-in for Days, with the same price in every hour of each day."""
    days = Days.__new__(Days)
    index = pd.date_range("2026-01-01", periods=len(real))
    wide = lambda prices: {"LZ_WEST": pd.DataFrame({hour: prices for hour in range(24)}, index=index)}
    days.real, days.forecast = wide(real), wide(forecast)
    return days


def test_possibilities_replay_past_misses_on_top_of_the_forecast():
    # On day 1 the bot said $20 and the price was $40. On day 2 it was exactly right.
    days = make_days(real=[40.0, 30.0, 999.0, 999.0], forecast=[20.0, 30.0, 20.0, 40.0])
    same = possibilities(days, "LZ_WEST", pd.Timestamp("2026-01-03"), every_hour)
    assert same[12].tolist() == pytest.approx([40, 20])
    # Every hour of these days costs the same, so their highest prices give the same two answers.
    assert possibilities(days, "LZ_WEST", pd.Timestamp("2026-01-03"), highest).tolist() == pytest.approx([40, 20])
    # A forecast twice as high gets a bigger miss. By hand, arcsinh(2) = 1.44364 and
    # arcsinh(1) = 0.88137, so 20 x sinh(1.44364 + 1.44364 - 0.88137) = 72.98.
    bigger = possibilities(days, "LZ_WEST", pd.Timestamp("2026-01-04"), every_hour)
    assert bigger[12].iloc[0] == pytest.approx(72.98, abs=0.01)


def test_a_peak_at_another_hour_is_not_a_higher_peak():
    # The day's highest price is always $98. The bot gets that right, but says 5 PM when
    # it's really 6 PM. On the hidden day it says 6 PM. That doesn't make $100 any likelier.
    prices, weather, forecasts = make_history()
    day = pd.Timestamp("2026-01-08")
    clock = prices["Interval Start"].dt.tz_localize(None)
    prices["SPP"] = np.where(clock.dt.hour == 18, 98.0, 30.0)
    peak = np.where(clock.dt.normalize() == day, 18, 17)
    forecasts["Forecast"] = np.where(clock.dt.hour == peak, 98.0, 30.0)
    days = Days(*build_inputs(prices, weather), forecasts)

    made = question(days, "LZ_WEST", day, "high", np.random.default_rng(0))
    assert made["question"] == "Will any hour in the West zone cost more than $100?"
    assert made["chance"] < 0.05


def test_prices_below_zero_get_a_real_minus_sign():
    assert [dollars(price) for price in (-6.74, 0, 1234.5)] == ["\u2212$6.74", "$0.00", "$1,234.50"]
    assert [round_dollars(price) for price in (-1, 0, 1250)] == ["\u2212$1", "$0", "$1,250"]


def test_a_time_never_splits_over_two_lines():
    # "\u00a0" is a space that lines can't break at.
    assert [clock(hour) for hour in (0, 7, 12, 19)] == ["midnight", "7\u00a0AM", "noon", "7\u00a0PM"]


def test_marks_are_easy_to_say():
    assert [friendly(price) for price in (47.3, 48, 20, 12.6, -2.4)] == [45, 50, 20, 13, -2]


@pytest.mark.parametrize("kind", KINDS)
def test_every_kind_of_question_is_settled_by_the_real_prices(kind):
    # Day 60 costs $10 all day after two months at $30, except for $90 at 7 PM.
    prices, weather, forecasts = make_history()
    day = pd.Timestamp("2026-01-08")
    clock = prices["Interval Start"].dt.tz_localize(None)
    prices["SPP"] = 30.0
    prices.loc[clock.dt.normalize() == day, "SPP"] = 10.0
    prices.loc[clock == day + pd.Timedelta(hours=19), "SPP"] = 90.0
    days = Days(*build_inputs(prices, weather), forecasts)

    made = question(days, "LZ_WEST", day, kind, np.random.default_rng(0))
    # Hours tested by "hour" are never 7 PM, so that one is a no. The average is
    # (23 x 10 + 90) / 24 = $13.33, below the day before's $30.
    assert made["answer"] == {"high": True, "low": True, "average": False, "hour": False, "evening": True}[kind]
    assert len(made["clues"]) == 3
    assert "West zone" in made["question"]
