"""Tests for grading the bot, using small made-up tables."""

import pandas as pd
import pytest

import inputs as inputs_module
from bot_report import add_simple_guesses, grade, keep_shared_hours, shuffled_check, worst_days
from tests.test_bot import make_history

BLANK = float("nan")


def make_table(**columns):
    hours = pd.date_range("2026-01-05", periods=len(columns["SPP"]), freq="h", tz="US/Central")
    return pd.DataFrame({"Interval Start": hours, "Location": "LZ_WEST", **columns})


def test_every_forecast_is_graded_on_the_same_hours():
    # Hours 3 to 5 are each blank somewhere, and would have been terrible misses.
    table = make_table(
        SPP=[30.0, 40.0, 50.0, 60.0, BLANK],
        Forecast=[32.0, 36.0, 999.0, BLANK, 999.0],
        **{"Last Week": [20.0, 46.0, BLANK, 999.0, 999.0], "Yesterday": [31.0, 41.0, 999.0, 999.0, 999.0]},
    )
    scores = grade(keep_shared_hours(table)).loc["All hours"]
    assert scores["Hours"] == 2
    assert scores["Forecast"] == pytest.approx(3)  # misses of 2 and 4
    assert scores["Last Week"] == pytest.approx(8)  # misses of 10 and 6
    assert scores["Yesterday"] == pytest.approx(1)


def test_normal_and_expensive_hours_are_graded_apart():
    # 100 hours priced $1 to $100. The top 5% are $96 to $100, missed by 50 each.
    real = [float(price) for price in range(1, 101)]
    bot = [price + 1 if price <= 95 else price - 50 for price in real]
    scores = grade(make_table(SPP=real, Forecast=bot, **{"Last Week": real, "Yesterday": real}))
    assert scores["Hours"].tolist() == [100, 95, 5]
    assert scores.loc["Normal hours", "Forecast"] == pytest.approx(1)
    assert scores.loc["Expensive hours", "Forecast"] == pytest.approx(50)


def test_simple_guesses_come_from_1_and_7_days_earlier():
    prices, _ = make_history("2025-08-20", days=20)
    hour = pd.Timestamp("2025-08-20 17:00", tz="US/Central")
    prices["SPP"] = prices["Interval Start"].dt.day.astype(float)
    forecasts = prices[prices["Interval Start"] == hour][["Interval Start", "Location", "SPP"]]
    table = add_simple_guesses(forecasts, prices)
    assert table["Yesterday"].tolist() == [19, 19]
    assert table["Last Week"].tolist() == [13, 13]


def test_a_day_without_prices_already_has_its_simple_guesses():
    prices, _ = make_history("2025-08-20", days=20)
    prices["SPP"] = prices["Interval Start"].dt.day.astype(float)
    hour = pd.Timestamp("2025-08-20 17:00", tz="US/Central")
    tomorrow = prices[prices["Interval Start"] == hour][["Interval Start", "Location"]].assign(Forecast=30.0)
    posted = prices[prices["Interval Start"] < pd.Timestamp("2025-08-20", tz="US/Central")]
    table = add_simple_guesses(tomorrow, posted)
    assert table["Yesterday"].tolist() == [19, 19]
    assert table["Last Week"].tolist() == [13, 13]
    assert len(table) == 2 and "SPP" not in table  # its own price stays unknown


def test_worst_days_finds_the_day_and_its_worst_hour():
    # Day 1 misses by 1 everywhere. Day 2 misses by 10, and by 90 at 5 AM.
    real = [50.0] * 48
    bot = [51.0] * 24 + [60.0] * 24
    bot[24 + 5] = 140.0
    worst = worst_days(make_table(SPP=real, Forecast=bot), count=1).iloc[0]
    assert worst["Interval Start"] == pd.Timestamp("2026-01-06 05:00", tz="US/Central")
    assert worst["Average Miss"] == pytest.approx((23 * 10 + 90) / 24)


def test_with_shuffled_prices_the_bot_does_no_better_than_the_average():
    bot, average = shuffled_check(*make_history("2025-08-24"), "2025-08-11", "2025-08-24")
    assert bot >= average


def test_the_shuffled_check_catches_a_leak(monkeypatch):
    # Prove the alarm works: sneak the answer in as "the price 1 day ago".
    real = inputs_module.same_hour_earlier
    monkeypatch.setattr(inputs_module, "same_hour_earlier", lambda z, days, c: real(z, 0 if days == 1 else days, c))
    bot, average = shuffled_check(*make_history("2025-08-24"), "2025-08-11", "2025-08-24")
    assert bot < 0.5 * average
