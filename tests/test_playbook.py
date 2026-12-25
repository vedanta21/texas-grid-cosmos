"""Tests for the Playbook. The prices and forecasts here are made up to check the arithmetic."""

import numpy as np
import pandas as pd
import pytest

from desk_price import AT_OPEN, add_fair_price, quarter_rows
from places import CITIES, WIND_AREAS
from playbook import FEWEST_DAYS, find_trades, grade, setups_for
from prices import TEXAS_TIME
from test_desk_price import made_up, spoil


def forecasts(first="2025-01-01", last="2025-04-10", wind=20.0, low=50.0, sun=500.0):
    """The same weather everywhere, every day, unless a test says otherwise."""
    hours = pd.date_range(first, last, freq="h", tz=TEXAS_TIME, inclusive="left")
    places = [name for name, *_ in [*CITIES.values(), *WIND_AREAS]]
    table = pd.MultiIndex.from_product([hours, places], names=["Interval Start", "Place"]).to_frame(index=False)
    light = table["Interval Start"].dt.hour.between(8, 19)
    return table.assign(**{"Temperature": low, "Wind Speed": wind, "Sunshine": np.where(light, sun, 0.0)})


def priced_rows(prices, quarters):
    return add_fair_price(quarter_rows(prices, quarters), pd.Timestamp("2025-03-03"), pd.Timestamp("2025-04-08"))


def test_a_calm_day_is_bought_at_6_am_and_held_to_midnight():
    weather = forecasts()
    calm = weather["Interval Start"].dt.strftime("%Y-%m-%d") == "2025-04-03"
    rows = priced_rows(*made_up())
    trades = find_trades(rows, spoil(weather, "Wind Speed", calm, 11.0))  # 11 is under 60% of 20
    trades = trades[trades["Setup"] == "calm"]
    assert trades["Day"].unique().tolist() == [pd.Timestamp("2025-04-03")] and (trades["Left"] == AT_OPEN).all()

    bought = rows[(rows["Day"] == "2025-04-03") & (rows["Left"] == AT_OPEN)].set_index("Location")
    paid = 0.015 * bought["Size"] + 0.025  # half the gap, half a step and the fee, and the fee again at midnight
    expected = 100 * (bought["Settle"] - bought["Fair"] - paid)
    assert trades.set_index("Location")["Result"].to_dict() == pytest.approx(expected.to_dict())


def test_whether_a_rule_fits_never_depends_on_later_prices():
    prices, quarters = made_up(noise=120)  # so noisy that prices often jump
    now = pd.Timestamp("2025-04-03 14:00", tz=TEXAS_TIME)
    weather = forecasts()
    honest = find_trades(priced_rows(prices, quarters), weather)
    ruined = find_trades(priced_rows(prices, spoil(quarters, "Real Time", quarters["Interval Start"] >= now)), weather)

    def found_by_now(trades):
        started = trades["Day"].dt.tz_localize(TEXAS_TIME) + pd.to_timedelta((96 - trades["Left"]) * 15, unit="min")
        return trades[started <= now][["Day", "Location", "Left", "Setup"]].reset_index(drop=True)

    assert (found_by_now(honest)["Setup"] == "jump").sum() > 50
    pd.testing.assert_frame_equal(found_by_now(ruined), found_by_now(honest))


def results(days, value):
    return pd.DataFrame({"Day": pd.date_range("2025-01-01", periods=days), "Location": "LZ_WEST", "Left": 40, "Setup": "jump", "Result": value})


def test_a_setup_passes_only_when_it_beats_luck_on_enough_days():
    steady = 100 + 50 * np.sin(np.arange(FEWEST_DAYS))
    assert grade(results(FEWEST_DAYS, steady))["passed"]
    assert not grade(results(FEWEST_DAYS - 1, steady[:-1]))["passed"]
    assert not grade(results(FEWEST_DAYS, steady - 100))["passed"]  # right about half the time, so it earns nothing
    # Zones that move together are one day's luck, not eight.
    copies = pd.concat([results(10, steady[:10]).assign(Location=zone) for zone in CITIES])
    assert grade(copies)["days"] == 10


def test_a_replayed_day_only_sees_what_earlier_days_showed():
    trades = results(FEWEST_DAYS + 5, 100 + 50 * np.sin(np.arange(FEWEST_DAYS + 5)))
    day = trades["Day"].iloc[FEWEST_DAYS + 1]
    honest = setups_for(day, "LZ_WEST", trades)
    assert len(honest) == 1 and honest[0]["days"] == FEWEST_DAYS + 1 and honest[0]["left"] == 40
    # Ruin the day itself and every later one.
    assert setups_for(day, "LZ_WEST", spoil(trades, "Result", trades["Day"] >= day, -9e5)) == honest
    # Too few days before it, or a zone where the rule doesn't fit: nothing to show.
    assert setups_for(trades["Day"].iloc[FEWEST_DAYS - 1], "LZ_WEST", trades) == []
    assert setups_for(day, "LZ_HOUSTON", trades) == []
