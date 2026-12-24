"""Tests for the chance of a price spike: the counting, and that a day never sees itself."""

import numpy as np
import pandas as pd
import pytest

import spikes
from prices import TEXAS_TIME
from spikes import MARK, add_chances, add_simple_chances, dearest_hours, how_they_came_true, in_the_test, judge


def make_days(said, real, first="2026-01-01", zone="LZ_WEST"):
    """One row per day in one zone, with these highest forecasts and highest real prices."""
    midnights = pd.date_range(first, periods=len(said), freq="D", tz=TEXAS_TIME)
    return pd.DataFrame({"Interval Start": midnights, "Location": zone, "Said": said, "Real": real})


@pytest.fixture
def small(monkeypatch):
    """Small enough to count by hand: the 3 most alike of the past 6 days, with at least 3 to pick from."""
    monkeypatch.setattr(spikes, "ALIKE", 3)
    monkeypatch.setattr(spikes, "DAYS_BACK", 6)
    monkeypatch.setattr(spikes, "FEWEST_PAST", 3)


def chance_on_the_last_day(said, real):
    return add_chances(make_days(said, real))["Chance"].iloc[-1]


def test_one_chance_by_hand(small):
    # Closest to $90 are $95, $85 and $80. Two of those three days topped $100, and
    # adding one yes and one no makes it 3 out of 5.
    assert chance_on_the_last_day([20, 95, 85, 300, 80, 90], [30, 120, 101, 400, 70, np.nan]) == pytest.approx(3 / 5)


def test_exactly_100_dollars_is_not_a_spike(small):
    assert chance_on_the_last_day([90, 90, 90, 90], [100, 100, 100.01, np.nan]) == pytest.approx(2 / 5)


def test_alike_is_measured_after_squeezing(small):
    # $40 is $20 away from $20, and $62 is $22 away from $84... but in squeezed units
    # $62 is far closer to $40 than $20 is.
    said = [20, 20, 20, 62, 62, 62, 40]
    real = [30, 30, 30, 150, 150, 150, np.nan]
    assert abs(40 - 20) < abs(40 - 62)
    assert chance_on_the_last_day(said, real) == pytest.approx(4 / 5)


def test_a_day_never_sees_itself_or_a_later_one(small):
    random = np.random.default_rng(3)
    days = make_days(random.uniform(60, 140, 30), random.uniform(60, 140, 30))
    before = add_chances(days)["Chance"]
    for today in (10, 20):
        changed = days.copy()
        changed.loc[today:, "Real"] = 9000.0
        changed.loc[today + 1 :, "Said"] = 9000.0
        assert add_chances(changed)["Chance"].iloc[: today + 1].equals(before.iloc[: today + 1])
        blank = days.iloc[: today + 1].copy()  # as it looks live, before the prices are out
        blank.loc[today, "Real"] = np.nan
        assert add_chances(blank)["Chance"].iloc[today] == before.iloc[today]


def test_days_from_too_long_ago_do_not_count(small):
    alike, others = ([90] * 3, [500] * 3), ([30] * 3, [30] * 3)
    # 4 to 6 days ago, the three alike days count. 7 to 9 days ago, they don't.
    assert chance_on_the_last_day([*alike[0], *others[0], 90], [*alike[1], *others[1], np.nan]) == pytest.approx(4 / 5)
    said, real = [*alike[0], *others[0], *others[0], 90], [*alike[1], *others[1], *others[1], np.nan]
    assert chance_on_the_last_day(said, real) == pytest.approx(1 / 5)


def test_too_short_a_past_gives_a_blank(small):
    chances = add_chances(make_days([90] * 5, [120] * 5))["Chance"]
    assert chances.isna().tolist() == [True, True, True, False, False]


def test_every_zone_learns_from_all_of_them_whatever_the_order_of_the_rows(small):
    west = make_days([90, 91, 92, 90], [500, 500, 500, np.nan])
    houston = make_days([20, 20, 20, 90], [30, 30, 30, np.nan], zone="LZ_HOUSTON")
    both = pd.concat([west, houston], ignore_index=True)
    chances = add_chances(both)
    assert chances.loc[[3, 7], "Chance"].tolist() == pytest.approx([4 / 5, 4 / 5])  # Houston never had a spike itself
    mixed = add_chances(both.sample(frac=1, random_state=1)).sort_index()
    pd.testing.assert_frame_equal(mixed, chances)


def test_it_is_never_completely_certain():
    days = make_days([30.0] * 900 + [9000.0] * 900, [30.0] * 900 + [9000.0] * 900, first="2023-01-01")
    chances = add_chances(days)["Chance"].dropna()
    assert len(chances) == 0  # one zone never has 800 days within a year
    zones = pd.concat([days.assign(Location=f"zone {i}") for i in range(4)], ignore_index=True)
    chances = add_chances(zones)["Chance"].dropna()
    assert chances.min() == pytest.approx(1 / 102) and chances.max() == pytest.approx(101 / 102)


def test_its_chances_come_true_when_spikes_really_are_random():
    # Here the true chance is known, because this test picks it: 0% at a forecast of $60,
    # 100% at $140, and a straight line in between.
    random = np.random.default_rng(7)
    said = random.uniform(60, 140, (900, 4))
    spiked = random.uniform(size=said.shape) < (said - 60) / 80
    days = pd.concat(
        [make_days(said[:, i], np.where(spiked[:, i], 200, 50), "2024-01-01", f"zone {i}") for i in range(4)], ignore_index=True
    )
    days = add_chances(days).dropna()
    assert len(days) == 4 * 700  # the first 200 days have too little to look back at
    assert (days["Chance"] - (days["Said"] - 60) / 80).abs().mean() < 0.05
    groups = how_they_came_true(days)
    assert (groups["Said"] - groups["Happened"]).abs().max() < 0.05
    assert groups["Days"].sum() == len(days)


@pytest.mark.parametrize("day, hours", [("2026-03-08", 23), ("2026-11-01", 25), ("2026-07-04", 24)])
def test_a_day_is_its_dearest_hour_on_the_texas_clock(day, hours):
    start = pd.Timestamp(day, tz=TEXAS_TIME)
    times = pd.date_range(start, start + pd.DateOffset(days=1), freq="h", inclusive="left")
    assert len(times) == hours
    table = pd.DataFrame({"Interval Start": times, "Location": "LZ_WEST", "Forecast": range(hours), "SPP": 50.0})
    table.loc[hours - 1, "SPP"] = 120.0  # 11 PM, which is the next day in UTC
    before = table.assign(**{"Interval Start": times - pd.DateOffset(days=1), "SPP": np.nan})
    days = dearest_hours(pd.concat([before, table], ignore_index=True))
    assert days["Interval Start"].tolist() == [start - pd.DateOffset(days=1), start]
    assert days["Said"].tolist() == [hours - 1, hours - 1]
    assert pd.isna(days["Real"].iloc[0]) and days["Real"].iloc[1] == 120


def test_the_rivals_by_hand(monkeypatch):
    monkeypatch.setattr(spikes, "DAYS_BACK", 6)
    # Spikes on days 1, 2 and 5 of 8. The clocks change along the way.
    highs = [120, 130, 40, 40, 150, 40, 40, 40]
    midnights = pd.date_range("2026-03-05", periods=8, freq="D", tz=TEXAS_TIME)
    prices = pd.DataFrame({"Interval Start": midnights, "Location": "LZ_WEST", "Location Type": "Load Zone", "SPP": highs})
    days = add_simple_chances(make_days([50.0] * 8, highs, "2026-03-05"), prices).set_index(midnights.day)
    # Before day 7 (March 11), the past 6 days had 3 spikes: 4 out of 8.
    assert days.loc[11, "How Often"] == pytest.approx(4 / 8)
    # Day 6 was calm. Days 1, 4 and 5 also came after a calm day (day 1 had none before it),
    # and two of those three had a spike: 3 out of 5.
    assert days.loc[11, "Like Yesterday"] == pytest.approx(3 / 5)
    # Nothing about a day itself, or a later one, is in its chance.
    changed = add_simple_chances(make_days([50.0] * 8, highs, "2026-03-05"), prices.assign(SPP=[*highs[:6], 999, 999]))
    assert changed.set_index(midnights.day).loc[11, ["How Often", "Like Yesterday"]].tolist() == pytest.approx([4 / 8, 3 / 5])


def test_the_brier_score_by_hand():
    days = pd.DataFrame({"Chance": [0.9, 0.2, 0.5], "Real": [150.0, 30.0, 100.0]})
    assert judge(days) == pytest.approx((0.1**2 + 0.2**2 + 0.5**2) / 3)
    assert judge(days.assign(Chance=(days["Real"] > MARK).astype(float))) == 0


def test_the_test_year_is_the_bots():
    days = make_days([1.0] * 800, [1.0] * 800, "2025-01-01")
    inside = in_the_test(days)["Interval Start"].dt.strftime("%Y-%m-%d")
    assert (inside.min(), inside.max(), len(inside)) == ("2025-12-24", "2026-12-23", 365)
