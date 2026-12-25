"""Tests for the Desk's price. The small tables here are made up to check the arithmetic."""

import numpy as np
import pandas as pd
import pytest

import desk_price
from desk_price import AT_OPEN, FIRST_DAY, LAST_DAY, add_fair_price, clock_results, habit_results, load_rows, quarter_rows, recent_miss, share_to_come
from prices import PRICES_FILE, QUARTERS_FILE, TEXAS_TIME

ZONES = ["LZ_HOUSTON", "LZ_WEST"]


def made_up(first="2025-01-01", last="2025-04-10", noise=8, seed=0):
    """The auction's hourly prices and the real ones every 15 minutes, for two zones."""
    random = np.random.default_rng(seed)
    hours = pd.date_range(first, last, freq="h", tz=TEXAS_TIME, inclusive="left")
    prices = pd.concat([pd.DataFrame({"Interval Start": hours, "Location": zone}) for zone in ZONES], ignore_index=True)
    prices = prices.assign(**{"Location Type": "Load Zone", "SPP": 30 + 15 * np.sin(prices["Interval Start"].dt.hour / 4)})
    quarters = prices.loc[prices.index.repeat(4)].reset_index(drop=True)
    quarters["Interval Start"] += pd.to_timedelta(quarters.groupby(["Interval Start", "Location"]).cumcount() * 15, unit="min")
    quarters["Real Time"] = quarters["SPP"] + (random.normal(0, noise, len(quarters)) if noise else 0)
    return prices, quarters[["Interval Start", "Location", "Real Time"]]


def spoil(table, column, rows, value=9e5):
    table = table.copy()
    table.loc[rows, column] = value
    return table


def fair(prices, quarters, first="2025-03-03"):
    rows = add_fair_price(quarter_rows(prices, quarters), pd.Timestamp(first), pd.Timestamp("2025-04-08"))
    return rows.set_index(["Interval Start", "Location"])["Fair"]


@pytest.mark.parametrize("moment", ["2025-04-03 00:00", "2025-04-03 06:15", "2025-04-03 17:45"])
def test_a_price_never_uses_a_quarter_that_isnt_over(moment):
    prices, quarters = made_up()
    now = pd.Timestamp(moment, tz=TEXAS_TIME)
    honest = fair(prices, quarters)
    # Ruin every real price from this moment on, and the auction's prices for later days.
    next_days = spoil(prices, "SPP", prices["Interval Start"] >= pd.Timestamp("2025-04-04", tz=TEXAS_TIME))
    ruined = fair(next_days, spoil(quarters, "Real Time", quarters["Interval Start"] >= now))
    known = honest.index.get_level_values(0) <= now
    assert honest[known].notna().sum() > 1000
    pd.testing.assert_series_equal(ruined[known], honest[known])
    # And the quarter that just ended does count.
    earlier = fair(prices, spoil(quarters, "Real Time", quarters["Interval Start"] == now - pd.Timedelta(minutes=15)))
    assert (earlier.loc[now] > honest.loc[now]).all()


def test_without_surprises_the_fair_price_is_the_simple_one():
    prices, quarters = made_up(noise=0)
    rows = add_fair_price(quarter_rows(prices, quarters), pd.Timestamp("2025-03-10"), pd.Timestamp("2025-04-08"))
    rows = rows[rows["Fair"].notna()]
    assert len(rows) and np.allclose(rows["Fair"], rows["Settle"]) and np.allclose(rows["Simple"], rows["Settle"])


def test_the_simple_price_by_hand():
    prices, quarters = made_up("2025-06-01", "2025-06-02")
    prices["SPP"], quarters["Real Time"] = 20.0, 30.0
    rows = quarter_rows(prices, quarters).set_index("Left")["Simple"].groupby("Left").first()
    # At 6 AM, 24 quarters cost $30 and the auction says $20 for the other 72.
    assert rows[AT_OPEN] == pytest.approx((24 * 30 + 72 * 20) / 96)
    assert rows[96] == 20


@pytest.mark.parametrize("day, length", [("2025-03-09", 92), ("2025-06-01", 96), ("2025-11-02", 100)])
def test_18_hours_are_left_at_6_am_even_when_the_clocks_change(day, length):
    after = pd.Timestamp(day) + pd.Timedelta(days=1)
    rows = quarter_rows(*made_up(day, f"{after:%Y-%m-%d}"))
    assert (rows["Quarters"] == length).all() and len(rows) == length * len(ZONES)
    opening = rows[rows["Left"] == AT_OPEN]["Interval Start"].dt.strftime("%H:%M")
    assert opening.tolist() == ["06:00"] * len(ZONES)


def test_a_day_that_lacks_a_price_is_left_out_for_that_zone():
    prices, quarters = made_up("2025-06-01", "2025-06-03")
    missing = (quarters["Location"] == "LZ_WEST") & (quarters["Interval Start"] == pd.Timestamp("2025-06-02 10:15", tz=TEXAS_TIME))
    rows = quarter_rows(prices, quarters[~missing])
    assert rows.groupby("Location")["Day"].nunique().to_dict() == {"LZ_HOUSTON": 2, "LZ_WEST": 1}


@pytest.mark.parametrize("first, last, days", [("2025-02-15", "2025-03-20", 33), ("2025-10-10", "2025-11-10", 31)])
def test_the_recent_miss_comes_from_the_same_time_of_day(first, last, days):
    rows = quarter_rows(*made_up(first, last))  # the clocks change in both
    time = rows["Left"].clip(upper=96) / 100
    miss = recent_miss(rows, rows["Settle"] - time * share_to_come(rows))  # so step 1 missed by `time` every day
    ready = rows["Day"] >= pd.Timestamp(first) + pd.Timedelta(days=20)
    assert rows["Day"].nunique() == days and np.allclose(miss[ready], time[ready]) and miss[~ready].isna().all()


def test_what_always_buying_earns_by_hand():
    prices, quarters = made_up("2025-06-01", "2025-06-02")
    rows = quarter_rows(prices, quarters).assign(Price=25.0, Settle=27.0, Size=30.0)
    results = habit_results(rows, "Price")
    # Half the gap is 9 cents, rounding costs 2.5 and the fee is 18, and 18 more at midnight. A contract is 100 MWh.
    assert results.loc["always buy", "before costs"] == pytest.approx(200)
    assert results.loc["always buy", "after costs"] == pytest.approx(200 - 47.5)
    assert results.loc["always short", "after costs"] == pytest.approx(-200 - 47.5)
    assert results.loc["follow every hour", "after costs"] == 0  # the price never moved, so it never traded
    clock = clock_results(rows, "Price")["after costs"]
    assert len(clock) == 342 and clock["buy from 9:00 to 24:00"] == pytest.approx(200 - 47.5)
    assert clock["short from 9:00 to 10:00"] == pytest.approx(-2 * 29.5)  # the gap, the rounding and the fee, twice


@pytest.mark.skipif(not (PRICES_FILE.exists() and QUARTERS_FILE.exists()), reason="needs the downloaded prices")
def test_no_simple_habit_earns_money_on_the_fair_price():
    rows = add_fair_price(load_rows())
    assert rows["Day"].max() == LAST_DAY  # the sealed year never comes near the Desk
    practice = rows[rows["Day"] >= FIRST_DAY]
    assert practice["Day"].nunique() > 350 and practice["Fair"].notna().all()

    # The two problems of the simple price: following it pays, and so does always selling.
    simple = habit_results(practice, "Simple")["after costs"]
    assert simple["follow every hour"] > 300 and simple["always short"] > 0
    # On the fair price every one of them loses, and no hour of the day is worth more than luck.
    assert (habit_results(practice, "Fair")["after costs"] < 0).all()
    clock = clock_results(practice, "Fair")
    assert (clock["after costs"] <= clock["luck"]).all()
