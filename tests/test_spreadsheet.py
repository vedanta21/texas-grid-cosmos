"""Tests for the spreadsheet of every forecast, using made-up numbers."""

import pandas as pd

from export_bot_data import choose_shown
from spreadsheet import make_spreadsheet
from tests.test_bot_data import make_chances, make_forecasts, make_live, make_prices


def make_rows(first, last, live=None, prices=None):
    shown = choose_shown(make_forecasts(first, last), pd.DataFrame() if live is None else live)
    prices = make_prices("2025-12-01", last) if prices is None else prices
    return make_spreadsheet(shown, make_chances(first, last), prices)


def test_each_row_holds_its_own_hour_and_zone():
    rows = make_rows("2025-12-24", "2025-12-26")
    assert len(rows) == 3 * 24 * 8 and not rows.duplicated(["day", "hour", "utc_offset", "zone"]).any()
    row = rows[(rows["day"] == "2025-12-26") & (rows["hour"] == 5) & (rows["zone"] == "LZ_WEST")].iloc[0]
    # The made-up price is the day of the month, so 1 and 7 days earlier are easy to tell apart.
    assert (row["real_price"], row["day_before"], row["week_before"]) == (26, 25, 19)
    assert (row["forecast"], row["likely_low"], row["likely_high"], row["spike_chance"]) == (40, 31, 52, 0.25)
    assert (row["utc_offset"], row["kind"], row["written_at"]) == (-6, "replay", "")
    assert rows["day"].is_monotonic_increasing


def test_a_live_day_says_when_it_was_written_and_waits_for_its_price():
    prices = make_prices("2025-12-01", "2025-12-24")  # Christmas isn't posted yet
    live = make_live("2025-12-24 06:03", "2025-12-24 06:11")
    rows = make_rows("2025-12-24", "2025-12-24", live, prices)
    christmas = rows[rows["day"] == "2025-12-25"]
    assert len(christmas) == 24 * 8 and set(christmas["kind"]) == {"live"}
    assert set(christmas["written_at"]) == {"2025-12-24T06:03:00-06:00"}
    assert christmas["real_price"].isna().all() and (christmas["day_before"] == 24).all()
    assert christmas["spike_chance"].isna().all()  # none was written down for it


def test_the_offset_keeps_the_two_1_ams_apart():
    prices = make_prices("2026-10-20", "2026-11-01")
    rows = make_rows("2026-11-01", "2026-11-01", prices=prices)
    one_am = rows[(rows["hour"] == 1) & (rows["zone"] == "LZ_WEST")]
    assert one_am["utc_offset"].tolist() == [-5, -6]
    assert rows["hour"].nunique() == 24 and len(rows) == 25 * 8


def test_chances_come_from_the_day_they_are_for():
    chances = pd.concat([make_chances("2025-12-24", "2025-12-24", 0.1), make_chances("2025-12-25", "2025-12-25", 0.7)])
    shown = choose_shown(make_forecasts("2025-12-24", "2025-12-25"), pd.DataFrame())
    rows = make_spreadsheet(shown, chances, make_prices("2025-12-01", "2025-12-25"))
    assert rows.groupby("day")["spike_chance"].unique().map(list).to_dict() == {"2025-12-24": [0.1], "2025-12-25": [0.7]}
