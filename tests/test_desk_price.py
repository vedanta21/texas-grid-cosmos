"""Tests for the Desk's price. The small tables here are made up to check the arithmetic."""

import numpy as np
import pandas as pd
import pytest

import desk_price
from desk_price import (
    AT_OPEN, CLUES, FIRST_DAY, LAST_DAY, STOP_SLIP, add_fair_price, clock_results, dear_day, dearer_ahead, habit_results, load_rows, next_hour,
    quarter_rows, recent_miss, share_to_come, still_to_follow, stop_slip,
)
from desk_search import pick_and_trade, search
from prices import PRICES_FILE, QUARTERS_FILE, TEXAS_TIME

ZONES = ["LZ_HOUSTON", "LZ_WEST"]


def made_up(first="2025-01-01", last="2025-04-24", noise=8, seed=0):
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


def with_fair_price(prices, quarters):
    """Step 1 starts on March 3. Step 2 needs 20 days of that, and step 3 needs 20 days of step 2."""
    return add_fair_price(quarter_rows(prices, quarters), pd.Timestamp("2025-03-03"), pd.Timestamp("2025-04-22"))


def fair(prices, quarters):
    return with_fair_price(prices, quarters).set_index(["Interval Start", "Location"])["Fair"]


@pytest.mark.parametrize("moment", ["2025-04-17 00:00", "2025-04-17 06:15", "2025-04-17 17:45"])
def test_a_price_never_uses_a_quarter_that_isnt_over(moment):
    prices, quarters = made_up()
    now = pd.Timestamp(moment, tz=TEXAS_TIME)
    honest = fair(prices, quarters)
    # Ruin every real price from this moment on, and the auction's prices for later days.
    next_days = spoil(prices, "SPP", prices["Interval Start"] >= pd.Timestamp("2025-04-18", tz=TEXAS_TIME))
    ruined = fair(next_days, spoil(quarters, "Real Time", quarters["Interval Start"] >= now))
    known = honest.index.get_level_values(0) <= now
    assert honest[known].notna().sum() > 500
    pd.testing.assert_series_equal(ruined[known], honest[known])
    # And the quarter that just ended does count.
    earlier = fair(prices, spoil(quarters, "Real Time", quarters["Interval Start"] == now - pd.Timedelta(minutes=15)))
    assert (earlier.loc[now] > honest.loc[now]).all()


def test_without_surprises_the_fair_price_is_the_simple_one():
    rows = with_fair_price(*made_up(noise=0))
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


def test_how_much_dearer_the_next_4_hours_are_by_hand():
    prices, quarters = made_up("2025-06-01", "2025-06-02")
    prices["SPP"] = np.where(prices["Interval Start"].dt.hour.between(18, 21), 60.0, 20.0)  # $26.67 on average
    rows = quarter_rows(prices, quarters)
    ahead = dearer_ahead(rows).groupby(rows["Left"]).first() * 80 / 3  # back to dollars
    assert ahead[8 * 4] == pytest.approx(20)  # at 4 PM: 2 hours at $20 and 2 at $60, after $20
    assert ahead[6 * 4 - 1] == pytest.approx(-2.5)  # at 6:15 PM: 15 quarters at $60 and one at $20, after $60
    assert ahead[2 * 4] == pytest.approx(-80 / 3)  # at 10 PM it falls by $40, which counts as one usual price
    assert ahead[1] == 0  # at 11:45 PM, the 15 minutes left cost the same as the last


def test_how_dear_a_day_is_by_hand():
    prices, quarters = made_up("2025-06-01", "2025-07-02")
    last = prices["Interval Start"] >= pd.Timestamp("2025-07-01", tz=TEXAS_TIME)
    prices["SPP"] = np.where(last, 60.0, 30.0)
    dear = dear_day(rows := quarter_rows(prices, quarters)).groupby(rows["Day"]).first()
    assert dear.iloc[:20].isna().all() and (dear.iloc[20:30] == 0).all()  # it takes 20 days before to say anything
    assert dear.iloc[30] == pytest.approx(np.log(2))


def test_a_spike_counts_from_2_usual_prices_and_every_surprise_counts_three_times():
    prices, quarters = made_up("2025-06-01", "2025-07-01", noise=0)
    prices["SPP"] = 20.0 + prices["Interval Start"].dt.hour
    noon = pd.Timestamp("2025-06-30 12:00", tz=TEXAS_TIME)
    for minutes, usual_prices in {0: 5.5, 15: 1.5, 30: -4}.items():
        now = quarters["Interval Start"] == noon + pd.Timedelta(minutes=minutes)
        quarters.loc[now, "Real Time"] = 32 + usual_prices * 31.5
    rows = quarter_rows(prices, quarters)
    after = rows[rows["Location"] == "LZ_WEST"].set_index("Interval Start")["Spike"]
    assert [after[noon + pd.Timedelta(minutes=late)] for late in (15, 30, 45)] == pytest.approx([3.5 / 4, 0, -2 / 4])  # known when their 15 minutes end
    assert len(CLUES) == 12
    for known, times in {"Ahead": dearer_ahead(rows), "Dear": dear_day(rows)}.items():
        for name in ["Newest", "Half Hour", "Six Hours", "Spike"]:
            pd.testing.assert_series_equal(rows[f"{name} x {known}"], rows[name] * times, check_names=False)


@pytest.mark.parametrize("first, last, days", [("2025-02-15", "2025-03-20", 33), ("2025-10-10", "2025-11-10", 31)])
def test_the_recent_miss_comes_from_the_same_time_of_day(first, last, days):
    rows = quarter_rows(*made_up(first, last))  # the clocks change in both
    time = rows["Left"].clip(upper=96) / 100
    miss = recent_miss(rows, rows["Settle"] - time * share_to_come(rows))  # so step 1 missed by `time` every day
    ready = rows["Day"] >= pd.Timestamp(first) + pd.Timedelta(days=20)
    assert rows["Day"].nunique() == days and np.allclose(miss[ready], time[ready]) and miss[~ready].isna().all()


def test_the_third_step_finds_what_usually_still_follows():
    # Every move is half the one before, plus chance. So after a move, 1/2 + 1/4 + 1/8 + 1/16 of it still comes within the hour.
    rows = quarter_rows(*made_up("2025-06-01", "2025-08-01"))
    random = np.random.default_rng(1)
    level = pd.Series(random.normal(0, 0.03, len(rows)), index=rows.index).groupby([rows["Location"], rows["Day"]])
    level = level.transform(lambda chance: chance.ewm(alpha=0.5, adjust=False).mean().cumsum())
    rows["Settle"] = (level * rows["Size"]).groupby([rows["Location"], rows["Day"]]).transform("last")
    price = level * rows["Size"]
    more = still_to_follow(rows, price) / rows["Size"]
    assert rows.loc[more.notna(), "Day"].min() == pd.Timestamp("2025-06-23")  # the first Monday with 20 days before it
    ready = more.notna() & rows["Left"].between(8, AT_OPEN)
    moved = level.groupby([rows["Location"], rows["Day"]]).diff()[ready]
    assert np.polyfit(moved, more[ready], 1)[0] == pytest.approx(15 / 16, abs=0.1)
    # Add it, and a move no longer says anything about the next hour.
    rows["Price"], rows["Better"] = price, price + more * rows["Size"]
    (before, luck), (after, luck_after) = (next_hour(rows[more.notna()], column) for column in ["Price", "Better"])
    assert before > 3 * luck and abs(after) < luck_after


def test_the_third_step_expects_part_of_a_jump_to_come_back():
    # Small moves are followed by half as much again. But now and then the price jumps by 30%, and half of that is gone 15 minutes later.
    rows = quarter_rows(*made_up("2025-06-01", "2025-08-01"))
    random = np.random.default_rng(2)
    by_day = [rows["Location"], rows["Day"]]
    small, jump = (pd.Series(chance, index=rows.index) for chance in (random.normal(0, 0.01, len(rows)), random.choice([-0.3, 0.3], len(rows))))
    jump = jump.where((random.random(len(rows)) < 0.2) & (rows["Left"] % 8 == 0), 0)
    after = (small - jump).groupby(by_day).shift(1).fillna(0) / 2
    level = (small + jump + after).groupby(by_day).cumsum()
    rows["Settle"] = (level * rows["Size"]).groupby(by_day).transform("last")
    more = still_to_follow(rows, level * rows["Size"]) / rows["Size"]
    ready = more.notna() & rows["Left"].between(8, AT_OPEN)
    jumped = ready & (jump != 0)
    # Not exactly half, because the way back is a big move too, and nothing follows that one.
    assert jumped.sum() > 50 and (more / jump)[jumped].mean() == pytest.approx(-0.5, abs=0.1)
    quiet = ready & (jump.groupby(by_day).transform(lambda day: day.rolling(5, min_periods=1).apply(np.count_nonzero)) == 0)
    assert np.polyfit(small[quiet], more[quiet], 1)[0] == pytest.approx(0.5, abs=0.15)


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


def test_how_far_past_its_price_a_stop_trades_by_hand():
    rows = quarter_rows(*made_up("2025-06-01", "2025-06-02")).assign(Size=30.0, Fair=30.0)
    rows.loc[rows["Left"].between(20, 40), "Fair"] = 27.0  # down 10%, or 4% past a stop 6% below
    rows.loc[rows["Left"] < 20, "Fair"] = 33.0  # and then up 10%, 4% past the one above
    # The gap is 0.6% wide then. Only the first time counts, and a day without a stop doesn't.
    assert stop_slip(rows) == pytest.approx(0.04 + 0.006)
    assert stop_slip(rows.assign(Fair=rows["Fair"].where(rows["Location"] == "LZ_WEST", 30.0))) == pytest.approx(0.046)


@pytest.mark.skipif(not (PRICES_FILE.exists() and QUARTERS_FILE.exists()), reason="needs the downloaded prices")
def test_no_simple_habit_earns_money_on_the_fair_price():
    rows = add_fair_price(load_rows())
    assert rows["Day"].max() == LAST_DAY  # the year after it never comes near the Desk
    practice = rows[rows["Day"] >= FIRST_DAY]
    assert practice["Day"].nunique() > 350 and practice["Fair"].notna().all()

    # The two problems of the simple price: following it pays, and so does always selling.
    simple = habit_results(practice, "Simple")["after costs"]
    assert simple["follow every hour"] > 300 and simple["always short"] > 0
    more, luck = next_hour(practice, "Simple")
    assert more > 4 * luck
    # On the fair price every one of them loses, and no hour of the day is worth more than luck.
    assert (habit_results(practice, "Fair")["after costs"] < 0).all()
    clock = clock_results(practice, "Fair")
    assert (clock["after costs"] <= clock["luck"]).all()
    more, luck = next_hour(practice, "Fair")
    assert abs(more) < luck
    # A trader searches thousands of rules, and trades the ones that beat luck on 2024. On the simple price
    # they go on paying. On the fair price no more of them beat luck again than chance explains.
    known = rows[rows["Fair"].notna()]
    for column, holes in {"Simple": True, "Fair": False}.items():
        tried, picked, together = pick_and_trade(*(search(known[period], column) for period in (known["Day"] < FIRST_DAY, known["Day"] >= FIRST_DAY)))
        again = (picked["Average Later"] > picked["Luck Later"]).mean()
        assert tried > 7000 and (again > 0.5 if holes else again < 0.05)
        assert (together["Average"] > together["Luck"]) == holes
    # The ticket's planned loss counts how far past its price a stop traded on the days before.
    assert stop_slip(rows[rows["Fair"].notna() & (rows["Day"] < FIRST_DAY)]) == pytest.approx(STOP_SLIP, abs=0.005)
