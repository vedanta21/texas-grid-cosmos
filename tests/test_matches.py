"""Tests for the lines that join the zones whose prices match most often."""

import pandas as pd
import pytest

from matches import CLOSE, find_matches, match_shares, pick_lines
from places import CITIES
from prices import PRICES_FILE, load_prices

ZONES = list(CITIES)


def made_up_prices(columns, start="2026-03-01"):
    """One price for each zone and hour. columns maps a zone to its prices, and the rest are $1,000 or more apart."""
    hours = len(next(iter(columns.values())))
    times = pd.date_range(start, periods=hours, freq="h", tz="US/Central")
    rows = []
    for i, zone in enumerate(ZONES):
        prices = columns.get(zone, [10_000 + 1_000 * i] * hours)
        rows.append(pd.DataFrame({"Interval Start": times, "Location": zone, "SPP": prices}))
    return pd.concat(rows, ignore_index=True)


def test_a_match_is_at_most_a_dollar_apart_to_the_cent():
    one, other = ZONES[:2]
    # 16.10 - 15.10 comes out a hair above 1 on a computer, and it still has to count.
    prices = made_up_prices({one: [16.10, 16.11, 20.00, -5.00], other: [15.10, 15.10, 20.99, -6.01]})
    assert 16.10 - 15.10 > CLOSE
    assert match_shares(prices)[one, other] == 0.5


def test_hours_without_both_prices_are_left_out():
    one, other = ZONES[:2]
    prices = made_up_prices({one: [20.0, None, 20.0, 20.0], other: [20.5, 20.5, None, 90.0]})
    assert match_shares(prices)[one, other] == 0.5  # 1 of the 2 hours that have both


def test_lines_tie_every_zone_together_without_a_loop():
    # A and B match best, then B and C. A and C are already tied through B, so that pair is
    # skipped even though it beats every match D has.
    shares = {("A", "B"): 0.9, ("A", "C"): 0.7, ("B", "C"): 0.8, ("A", "D"): 0.1, ("B", "D"): 0.3, ("C", "D"): 0.2}
    assert pick_lines(shares) == [(("A", "B"), 0.9), (("B", "C"), 0.8), (("B", "D"), 0.3)]


def test_two_groups_can_be_joined_by_their_best_pair():
    shares = {("A", "B"): 0.9, ("C", "D"): 0.8, ("A", "C"): 0.1, ("A", "D"): 0.4, ("B", "C"): 0.2, ("B", "D"): 0.3}
    assert [pair for pair, _ in pick_lines(shares)] == [("A", "B"), ("C", "D"), ("A", "D")]


def test_only_the_past_year_counts():
    one, other = ZONES[:2]
    old = made_up_prices({one: [20.0] * 48, other: [20.0] * 48}, start="2025-03-01")  # always a match
    new = made_up_prices({one: [20.0] * 24, other: [50.0] * 24}, start="2026-03-02")  # never one
    found = find_matches(pd.concat([old, new], ignore_index=True))
    assert (found["first"], found["last"]) == ("2025-03-03", "2026-03-02")
    line = next(line for line in found["lines"] if set(line["zones"]) == {one, other})
    assert line["share"] == 0


def test_the_year_starts_at_midnight_across_a_clock_change():
    # From March 9, 2025, the day clocks sprang forward, to March 8, 2026, the day they did it again.
    prices = made_up_prices({ZONES[0]: [20.0] * 23}, start="2026-03-08")  # that day has 23 hours
    found = find_matches(prices)
    assert (found["first"], found["last"]) == ("2025-03-09", "2026-03-08")


@pytest.mark.skipif(not PRICES_FILE.exists(), reason="needs the downloaded prices")
def test_real_lines_tie_all_eight_zones_together():
    found = find_matches(load_prices())
    assert len(found["lines"]) == 7
    assert {zone for line in found["lines"] for zone in line["zones"]} == set(CITIES)
    shares = [line["share"] for line in found["lines"]]
    assert shares == sorted(shares, reverse=True) and 0 < shares[-1] < shares[0] < 1
    assert found["first"] >= "2024"  # never 2021
