"""Tests for the search for patterns. Every price here is made up, so that the right answer is known."""

import numpy as np
import pandas as pd
import pytest

from desk_price import AT_OPEN, quarter_rows
from desk_search import CUTS, in_words, per_trade, pick_and_trade, search, what_you_see
from test_desk_price import made_up


def priced(moves, first="2025-06-01", last="2025-11-01"):
    """Rows for two zones whose price makes these moves, in shares of the usual price. It starts each day at 100%."""
    rows = quarter_rows(*made_up(first, last, noise=0)).assign(Size=30.0)
    by_day = [rows["Location"], rows["Day"]]
    level = 1 + pd.Series(moves(rows, np.random.default_rng(3)), index=rows.index).groupby(by_day).cumsum()
    return rows.assign(Price=level * 30, Settle=(level * 30).groupby(by_day).transform("last"))


def test_what_a_rule_earns_by_hand():
    # Every day at 2 PM the price jumps by 25%, and an hour later it's back.
    rows = priced(lambda rows, _: np.select([rows["Left"] == 40, rows["Left"] == 36], [0.25, -0.25], 0.0), last="2025-06-21")
    profits, trades = search(rows, "Price")
    fade = ("short", "1 hour", "the last 15 minutes' move", 5, "the hour", 2)
    result = per_trade(profits, trades).loc[fade]
    # 25% of $30, less the gap, the rounding and the fee twice: 2 x 29.5 cents, or 1.97%. It trades in 2 zones on 20 days.
    assert trades.loc[fade].tolist() == [2] * 20 and result["Average"] == pytest.approx(25 - 59 / 30)
    assert result["Luck"] == pytest.approx(result["Average"] * 2 / np.sqrt(20))
    assert in_words(*fade) == "short for 1 hour when the last 15 minutes' move is 20 or more and the hour is 12 to 15"
    # The other side loses the same 25%, and pays the same costs.
    assert per_trade(profits, trades).loc[("buy", *fade[1:]), "Average"] == pytest.approx(-25 - 59 / 30)
    # Held to midnight, there's no gap at the end: only one more fee, of 18 cents.
    assert per_trade(profits, trades).loc[("short", "midnight", *fade[2:]), "Average"] == pytest.approx(25 - 47.5 / 30)


def halves(rows):
    early = rows["Day"] < pd.Timestamp("2025-08-16")
    return pick_and_trade(search(rows[early], "Price"), search(rows[~early], "Price"))


def test_a_mistake_in_the_price_is_found_and_keeps_paying():
    # A fifth of the quarters move by 8%, and all of that comes back over the next hour.
    def moves(rows, random):
        push = pd.Series(random.choice([-0.08, 0.08], len(rows)) * (random.random(len(rows)) < 0.2))
        return push - push.groupby([rows["Location"], rows["Day"]]).transform(lambda day: day.shift(1).rolling(4, min_periods=1).sum()).fillna(0) / 4

    tried, picked, together = halves(priced(moves))
    assert tried > 1000 and len(picked) > 50 and together["Average"] > 3 * together["Luck"]
    assert (picked["Average Later"] > picked["Luck Later"]).mean() > 0.8


def test_rules_that_were_only_lucky_lose_their_costs_later():
    tried, picked, together = halves(priced(lambda rows, random: random.normal(0, 0.03, len(rows))))
    assert tried > 1000 and 0 < len(picked) < 0.03 * tried
    assert together["Average"] < 0 and (picked["Average Later"] > picked["Luck Later"]).mean() < 0.05


def test_a_rule_only_sees_what_is_out_by_then():
    rows = priced(lambda rows, random: random.normal(0, 0.03, len(rows)), last="2025-07-10")
    last_day = rows["Day"] == rows["Day"].max()
    later = last_day & (rows["Left"] < 30)
    # The price at the start of a quarter is out, but the real price of that quarter isn't.
    spoiled = rows.assign(**{"Price": rows["Price"].mask(later, 9e5), "Real Time": rows["Real Time"].mask(last_day & (rows["Left"] <= 30), 9e5)})
    honest, ruined = (what_you_see(table, "Price")[~later] for table in (rows, spoiled))
    assert list(honest) == list(CUTS) and (honest["the hour"][rows["Left"] == AT_OPEN] == 6).all()
    pd.testing.assert_frame_equal(ruined, honest)
