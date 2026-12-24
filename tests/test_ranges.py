"""Tests for the likely ranges: the sorting, and that a range never sees its own day."""

import numpy as np
import pandas as pd
import pytest

from bot import squeeze, unsqueeze
from live_record import hours_in
from prices import TEXAS_TIME
from ranges import DAYS_BACK, FEWEST_MISSES, add_ranges, held, middle_misses


def make_table(first, days, zones=("LZ_WEST",), seed=1):
    """Forecasts of $30 that miss by random amounts, on every hour the clocks have."""
    random = np.random.default_rng(seed)
    start = pd.Timestamp(first, tz=TEXAS_TIME)
    hours = [hour for i in range(days) for hour in hours_in(start + pd.DateOffset(days=i))]
    table = pd.DataFrame([(hour, zone) for hour in hours for zone in zones], columns=["Interval Start", "Location"])
    return table.assign(Forecast=30.0, SPP=unsqueeze(squeeze(30.0) + random.normal(0, 0.3, len(table))))


def on(table, day):
    return table["Interval Start"].dt.strftime("%Y-%m-%d") == day


def ends(table, rows):
    return add_ranges(table).loc[rows, ["Low", "High"]].to_numpy()


def test_42_misses_lose_3_at_each_end():
    lowest, highest = middle_misses(np.random.default_rng(0).permutation(42))  # 0 to 41, mixed up
    assert (lowest, highest) == (3, 38)
    # The next number can land in 43 places, and 35 of them are between these two.
    assert (highest - lowest) / 43 == pytest.approx(0.81, abs=0.005)


@pytest.mark.parametrize("count", range(FEWEST_MISSES, 60))
def test_a_range_never_covers_less_than_it_promises(count):
    lowest, highest = middle_misses(np.arange(count))
    assert 0.8 <= (highest - lowest) / (count + 1) < 0.88
    assert lowest == count - 1 - highest  # the same number dropped at each end


def test_one_range_by_hand():
    # 14 days of misses at 11 AM, noon and 1 PM. In squeezed units they are 0.01 to 0.42.
    table = make_table("2026-07-01", 15)
    hour, past = table["Interval Start"].dt.hour, ~on(table, "2026-07-15")
    near = past & hour.between(11, 13)
    table["SPP"] = 9999.0
    table.loc[near, "SPP"] = unsqueeze(squeeze(30.0) + np.arange(1, 43) / 100)
    [[low, high]] = ends(table, on(table, "2026-07-15") & (hour == 12))
    assert high == pytest.approx(unsqueeze(squeeze(30.0) + 0.39))  # the 4th highest of 0.42, 0.41, 0.40, 0.39
    assert low == pytest.approx(30)  # the 4th lowest is above the forecast, so it stretches down to it


def test_a_range_never_sees_its_own_day_or_a_later_one():
    table = make_table("2026-10-15", 25)  # Nov 1 has two 1 AMs, and the first must not help the second
    changed = table.copy()
    changed.loc[changed["Interval Start"] >= pd.Timestamp("2026-11-01", tz=TEXAS_TIME), "SPP"] = 5000.0
    day = on(table, "2026-11-01")
    assert day.sum() == 25
    np.testing.assert_array_equal(ends(table, day), ends(changed, day))
    blank = table.assign(SPP=table["SPP"].where(changed["SPP"] != 5000.0))  # as it is before the deadline
    np.testing.assert_array_equal(ends(table, day), ends(blank, day))


@pytest.mark.parametrize(
    "days_before, hour, matters",
    [(1, 12, True), (DAYS_BACK, 12, True), (DAYS_BACK + 1, 12, False), (1, 11, True), (1, 13, True), (1, 10, False), (1, 14, False)],
)
def test_it_uses_two_weeks_and_the_hours_on_either_side(days_before, hour, matters):
    table = make_table("2026-07-01", 20)
    noon = on(table, "2026-07-20") & (table["Interval Start"].dt.hour == 12)
    then = pd.Timestamp(f"2026-07-{20 - days_before} {hour}:00", tz=TEXAS_TIME)
    # Move one miss from far below to far above. That shifts which misses get dropped.
    very_low, very_high = (table.assign(SPP=table["SPP"].where(table["Interval Start"] != then, price)) for price in (-500.0, 5000.0))
    assert (ends(very_low, noon) != ends(very_high, noon)).any() == matters


def test_midnight_looks_at_11_pm_and_1_am():
    table = make_table("2026-07-01", 15)
    midnight = on(table, "2026-07-15") & (table["Interval Start"].dt.hour == 0)
    late = table["Interval Start"].dt.hour == 23
    assert (ends(table, midnight) != ends(table.assign(SPP=table["SPP"].where(~late, 5000.0)), midnight)).any()


def test_zones_do_not_mix_and_the_order_of_rows_does_not_matter():
    table = make_table("2026-07-01", 20, zones=("LZ_WEST", "LZ_HOUSTON"))
    west = table["Location"] == "LZ_WEST"
    alone = add_ranges(table[west].reset_index(drop=True))
    together = add_ranges(table)[west].reset_index(drop=True)
    pd.testing.assert_frame_equal(alone, together)
    mixed = table.sample(frac=1, random_state=3)
    pd.testing.assert_frame_equal(add_ranges(mixed).sort_index(), add_ranges(table))


def test_too_few_misses_give_a_blank_range():
    table = make_table("2026-07-01", 12)
    blank = add_ranges(table)["Low"].isna().groupby(table["Interval Start"].dt.day).all()
    assert blank[blank].index.tolist() == list(range(1, 11))  # 10 days make 30 misses, on the 11th
    # A blank real price is skipped. It must not count as a miss of any size.
    holes = table.assign(SPP=table["SPP"].where(table["Interval Start"].dt.day > 1))
    assert add_ranges(holes)["Low"].isna()[on(table, "2026-07-11")].all()


def test_a_range_always_includes_its_forecast():
    table = make_table("2026-07-01", 20).assign(SPP=80.0)  # two weeks of forecasts that were far too low
    ranged = add_ranges(table).dropna()
    assert len(ranged) == 240
    np.testing.assert_allclose(ranged[["Low", "High"]], [[30, 80]] * 240)


def test_ranges_are_judged_in_whole_cents_like_the_site_shows_them():
    # The site shows this range as $22.90 to $31.90, so $22.90 has to count as inside.
    table = pd.DataFrame({"SPP": [22.90, 22.89, 31.90, 31.91, 25.0], "Low": 22.901238, "High": 31.8951})
    assert held(table).tolist() == [True, False, True, False, True]
    assert not held(table.assign(Low=np.nan)).any()  # a blank range holds nothing


def test_it_keeps_its_promise_when_misses_are_random():
    ranged = add_ranges(make_table("2025-01-01", 400, zones=("LZ_WEST", "LZ_HOUSTON"))).dropna()
    assert len(ranged) > 18_000
    assert held(ranged).mean() == pytest.approx(35 / 43, abs=0.01)
