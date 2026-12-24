"""Checks the battery's plans, mostly against answers worked out by hand."""

from itertools import product

import numpy as np
import pandas as pd
import pytest

from battery import (
    BUY,
    HOURS_OF_STORAGE,
    KEPT,
    PLANNERS,
    REST,
    SELL,
    earnings,
    keep_whole_days,
    plan_day,
    run_batteries,
)
from export_bot_data import battery_money
from live_record import hours_in
from prices import TEXAS_TIME


def stored_after_each_hour(plan):
    return np.cumsum(plan).tolist()


def test_buys_low_and_sells_high():
    plan = plan_day([10, 50])
    assert plan == [BUY, SELL]
    assert earnings(plan, [10, 50]) == pytest.approx(50 - 10 / KEPT)  # $38.24


def test_fills_up_before_two_expensive_hours():
    assert plan_day([20, 10, 12, 60, 70, 30]) == [REST, BUY, BUY, SELL, SELL, REST]


def test_goes_twice_when_there_are_two_peaks():
    assert plan_day([10, 50, 10, 50]) == [BUY, SELL, BUY, SELL]


def test_rests_when_the_gap_would_not_cover_what_is_lost():
    # Selling 1 MWh at $11 means buying 1.18 MWh at $10, which costs $11.76.
    assert plan_day([10, 11]) == [REST, REST]
    assert plan_day([30] * 24) == [REST] * 24


def test_is_paid_to_fill_up_when_the_price_is_below_zero():
    plan = plan_day([-10, 0])
    assert plan == [BUY, SELL]
    assert earnings(plan, [-10, 0]) == pytest.approx(10 / KEPT)


def test_no_other_plan_earns_more():
    random = np.random.default_rng(1)
    for _ in range(40):
        prices = random.normal(30, 40, size=7).round(2).tolist()
        allowed = [
            plan
            for plan in product((BUY, REST, SELL), repeat=len(prices))
            if min(stored_after_each_hour(plan)) >= 0
            and max(stored_after_each_hour(plan)) <= HOURS_OF_STORAGE
            and sum(plan) == 0
        ]
        most = max(earnings(plan, prices) for plan in allowed)
        assert earnings(plan_day(prices), prices) == pytest.approx(most)


@pytest.mark.parametrize("hours", [23, 24, 25])  # clock changes make short and long days
def test_never_sells_power_it_does_not_have_and_ends_empty(hours):
    random = np.random.default_rng(hours)
    for _ in range(50):
        prices = random.normal(30, 60, size=hours).tolist()
        plan = plan_day(prices)
        stored = stored_after_each_hour(plan)
        assert len(plan) == hours
        assert min(stored) >= 0
        assert max(stored) <= HOURS_OF_STORAGE
        assert stored[-1] == 0
        assert earnings(plan, prices) >= 0  # with the right prices, resting is always possible


def test_a_plan_made_from_a_bad_forecast_can_lose_money():
    plan = plan_day([10, 50])
    assert earnings(plan, [50, 10]) == pytest.approx(10 - 50 / KEPT)


def test_a_plan_needs_a_price_for_every_hour():
    with pytest.raises(ValueError):
        earnings([BUY, SELL], [10])


# --- Whole days ---


def two_days(**columns):
    """A zone's table for two days of two hours each. Every planner sees the real prices unless told otherwise."""
    real = [10.0, 50.0, 20.0, 80.0]
    table = pd.DataFrame({column: columns.get(column, real) for column in PLANNERS})
    day = pd.to_datetime(["2026-07-01", "2026-07-01", "2026-07-02", "2026-07-02"])
    hours = pd.to_timedelta([0, 1, 0, 1], unit="h")
    return table.assign(**{"Interval Start": day + hours, "Location": "LZ_WEST", "Day": day})


def test_every_battery_is_paid_the_real_prices_whatever_it_went_by():
    table = two_days(Forecast=[50.0, 10.0, 20.0, 80.0], Yesterday=[90.0, 10.0, 90.0, 10.0])
    made = run_batteries(table.sample(frac=1, random_state=3))  # the order of the rows doesn't matter
    assert made["SPP"].tolist() == pytest.approx([50 - 10 / KEPT, 80 - 20 / KEPT])
    assert made["Forecast"].tolist() == pytest.approx([0, 80 - 20 / KEPT])  # it saw no gain on day 1
    assert made["Yesterday"].tolist() == [0, 0]


def full_days(*names):
    """One zone's table for these days, with every hour the clocks really have."""
    days = [hours_in(pd.Timestamp(name, tz=TEXAS_TIME)) for name in names]
    hours = pd.Series(days[0].append(days[1:]))
    table = pd.DataFrame({"Interval Start": hours, "Location": "LZ_WEST", "Day": hours.dt.tz_localize(None).dt.normalize()})
    return table.assign(**dict.fromkeys(PLANNERS, 30.0))


def test_days_with_23_and_25_hours_are_whole():
    table = full_days("2026-03-08", "2026-07-01", "2026-11-01")
    assert keep_whole_days(table).groupby("Day").size().tolist() == [23, 24, 25]


@pytest.mark.parametrize("planner", PLANNERS)
def test_one_blank_hour_drops_that_day_for_everyone(planner):
    table = full_days("2026-07-01", "2026-07-02")
    table.loc[5, planner] = None
    assert keep_whole_days(table)["Day"].dt.day.unique().tolist() == [2]


def test_one_missing_row_drops_that_day_too():
    table = full_days("2026-07-01", "2026-07-02").drop(index=5)
    assert keep_whole_days(table)["Day"].dt.day.unique().tolist() == [2]


def test_the_site_gets_whole_dollars_and_counts_only_whole_days():
    table = full_days("2026-07-01", "2026-07-02").drop(index=5)  # the first day is missing an hour
    late = table["Interval Start"].dt.hour >= 18
    table.loc[late, ["SPP", "Forecast"]] = 100.0  # only the real prices and the bot see the evening peak
    result = battery_money(table)
    assert result["days"] == 1
    assert result["made"] == {"perfect": 129, "bot": 129, "yesterday": 0, "last_week": 0, "typical": 0}  # 2 x (100 - 30 / 0.85)
    assert result["zones"] == {"LZ_WEST": result["made"]}  # one zone is its own average
