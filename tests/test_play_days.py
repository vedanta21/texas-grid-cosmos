"""Tests for the hidden days behind Live Day, the spread game and the Strategy Lab."""

import copy
import csv
import json

import numpy as np
import pandas as pd
import pytest

import play_days
from places import CITIES
from play_days import HOURS_EACH, PRICES, SPREAD, TURNS, check_days, likely_ranges, make_days, spread_hours, zone_hours
from prices import PRICES_FILE, REALTIME_FILE
from site_files import SITE_DATA

ZONES = ["LZ_HOUSTON", "LZ_WEST"]


def made_up(first="2025-01-01", last="2025-04-10", seed=0):
    """Prices, real-time prices and forecasts for two zones, with both kinds of noise."""
    random = np.random.default_rng(seed)
    hours = pd.date_range(first, last, freq="h", tz="US/Central", inclusive="left")
    table = pd.concat([pd.DataFrame({"Interval Start": hours, "Location": zone}) for zone in ZONES], ignore_index=True)
    usual = 30 + 15 * np.sin(table["Interval Start"].dt.hour / 4)
    prices = table.assign(**{"Location Type": "Load Zone", "SPP": usual + random.normal(0, 4, len(table))})
    real = table.assign(**{"Real Time": usual + random.normal(0, 12, len(table))})
    said = table.assign(Forecast=usual + random.normal(0, 6, len(table)))
    return prices, real, said


def spoil(table, column, rows, value=9e5):
    table = table.copy()
    table.loc[rows, column] = value
    return table


def test_a_likely_range_never_uses_an_hour_that_isnt_over():
    prices, real, said = made_up()
    honest = likely_ranges(zone_hours(prices, real, said))
    day = pd.Timestamp("2025-04-03")
    assert honest.loc[day].notna().all(axis=None)
    for turn in range(TURNS):
        now = day.tz_localize("US/Central") + pd.Timedelta(hours=turn * HOURS_EACH)
        # Ruin every real price from this moment on, and the auction's prices for later days.
        later = spoil(real, "Real Time", real["Interval Start"] >= now)
        next_days = spoil(prices, "SPP", prices["Interval Start"] >= (day + pd.Timedelta(days=1)).tz_localize("US/Central"))
        ruined = likely_ranges(zone_hours(next_days, later, said))
        for end in ["Low", "High"]:
            for known in range(turn + 1):
                assert ruined.loc[day, (end, known)].tolist() == honest.loc[day, (end, known)].tolist()
        # And the hours that are over do count.
        if turn > 0:
            earlier = spoil(real, "Real Time", (real["Interval Start"] >= now - pd.Timedelta(hours=1)) & (real["Interval Start"] < now))
            assert (likely_ranges(zone_hours(prices, earlier, said)).loc[day, ("Low", turn)] > honest.loc[day, ("Low", turn)]).all()


def test_a_likely_range_by_hand(monkeypatch):
    # The auction always says $20, and squeezing is switched off, so misses are plain dollars.
    # Every past day, the real price beats the auction by $1 in one zone and by $3 in the other.
    monkeypatch.setattr(play_days, "squeeze", lambda prices: prices)
    monkeypatch.setattr(play_days, "unsqueeze", lambda prices: prices)
    prices, real, said = made_up()
    prices["SPP"] = 20.0
    real["Real Time"] = real["Location"].map({"LZ_HOUSTON": 21.0, "LZ_WEST": 23.0})
    day = pd.Timestamp("2025-04-03")
    # Today the first 3 hours cost $44 in Houston. That's (3 x 44 + 21 x 20) / 24 = $23 if the rest
    # comes in at the auction's price, plus 21/24 of the usual $1 to $3.
    first = (real["Interval Start"] >= day.tz_localize("US/Central")) & (real["Interval Start"].dt.hour < 3)
    real = spoil(real, "Real Time", first & (real["Location"] == "LZ_HOUSTON"), 44.0)
    today = likely_ranges(zone_hours(prices, real, said)).loc[(day, "LZ_HOUSTON")]
    assert (today["Low", 0], today["High", 0]) == pytest.approx((21, 23))
    assert (today["Low", 1], today["High", 1]) == pytest.approx((23 + 21 / 24, 23 + 3 * 21 / 24))


def test_ranges_wait_for_enough_days():
    table = zone_hours(*made_up("2025-01-01", "2025-03-10"))
    ready = likely_ranges(table).notna().all(axis=1).groupby("Day").all()
    # January 1 plus 60 finished days is March 2.
    assert ready[ready].index[0] == pd.Timestamp("2025-03-02")


@pytest.mark.parametrize("column", PRICES)
def test_a_day_with_a_missing_price_is_left_out_and_never_filled_in(column):
    table = zone_hours(*made_up())
    before = make_days(table, "2025-04-01", "2025-04-08")
    assert [entry["day"] for entry in before] == [f"2025-04-0{date}" for date in range(1, 9)]
    lost = before[3]
    one_hour = (table["Day"] == lost["day"]) & (table["Hour"] == 17) & (table["Location"] == lost["zone"])
    assert one_hour.sum() == 1
    for without in [table.assign(**{column: table[column].mask(one_hour)}), table[~one_hour]]:
        assert lost["day"] not in [entry["day"] for entry in make_days(without, "2025-04-01", "2025-04-08")]


def test_a_missing_real_hour_removes_that_day_and_the_next():
    # The next day needs it too, as yesterday's price.
    prices, real, said = made_up()
    hole = real["Interval Start"] == pd.Timestamp("2025-04-04 05:00", tz="US/Central")
    for real_time in [real.assign(**{"Real Time": real["Real Time"].mask(hole)}), real[~hole]]:
        days = make_days(zone_hours(prices, real_time, said), "2025-04-01", "2025-04-08")
        assert [entry["day"][-1] for entry in days] == ["1", "2", "3", "6", "7", "8"]


def test_clock_changes_have_23_and_25_hours():
    # March 10 is left out: yesterday had no 2 AM, so nobody can say what it cost then.
    spring = make_days(zone_hours(*made_up()), "2025-03-08", "2025-03-11")
    assert [(entry["day"][-2:], "clock" in entry) for entry in spring] == [("08", False), ("09", True), ("11", False)]
    assert spring[1]["clock"] == [0, 1, *range(3, 24)]
    fall = make_days(zone_hours(*made_up("2025-08-01", "2025-11-05")), "2025-11-01", "2025-11-03")
    assert ["clock" in entry for entry in fall] == [False, True, False]
    assert fall[1]["clock"] == [0, 1, 1, *range(2, 24)]
    for entry in [*spring, *fall]:
        assert {len(entry[name]) for name in ["auction", "real", "polaris", "yesterday"]} == {len(entry.get("clock", range(24)))}


def test_a_day_keeps_its_zone_when_more_days_arrive():
    table = zone_hours(*made_up())
    few, many = make_days(table, "2025-04-01", "2025-04-03"), make_days(table, "2025-03-02", "2025-04-08")
    assert few == [entry for entry in many if "2025-04-01" <= entry["day"] <= "2025-04-03"]
    assert {entry["zone"] for entry in many} == set(ZONES)


def test_the_spread_is_west_minus_houston():
    prices, real, said = made_up()
    prices["SPP"] = prices["Location"].map({"LZ_HOUSTON": 30.0, "LZ_WEST": 24.0})
    real["Real Time"] = real["Location"].map({"LZ_HOUSTON": 40.0, "LZ_WEST": 25.0}) + real["Interval Start"].dt.hour
    gaps = said[said["Location"] == "LZ_WEST"].assign(Forecast=-7.0)
    entry = make_days(spread_hours(prices, real, gaps), "2025-04-02", "2025-04-02")[0]
    assert entry["zone"] == SPREAD
    assert set(entry["auction"]) == {-6.0} and set(entry["real"]) == {-15.0} and set(entry["polaris"]) == {-7.0}
    assert set(entry["yesterday"]) == {-15.0}
    assert (entry["size"], entry["peak"]) == (27.0, 30.0)  # the usual price of power, and the higher zone's top


def test_broken_days_are_caught():
    good = make_days(zone_hours(*made_up()), "2025-04-01", "2025-04-03")
    check = lambda days: check_days(days, "2025-04-01", "2025-04-03", CITIES)
    check(good)

    def broken(change):
        days = copy.deepcopy(good)
        change(days)
        return days

    for words, change in {
        "out of order": lambda days: days.reverse(),
        "there twice": lambda days: days.append(days[-1]),
        "isn't between": lambda days: days[2].update(day="2025-04-09"),
        "no such zone": lambda days: days[0].update(zone="LZ_MOON"),
        "it has 23 hours": lambda days: days[0].update(clock=list(range(23))),
        "every turn": lambda days: days[0].update(clock=[0] * 24),
        "real should have 24": lambda days: days[1]["real"].pop(),
        "no blanks": lambda days: days[1]["polaris"].__setitem__(4, None),
        "low should have 8": lambda days: days[1]["low"].append(1),
        "upside down": lambda days: days[1]["high"].__setitem__(4, -999),
    }.items():
        with pytest.raises(ValueError, match=words):
            check(broken(change))


# --- The real files ---

needs_files = pytest.mark.skipif(
    not all(path.exists() for path in [SITE_DATA / "play.json", PRICES_FILE, REALTIME_FILE]),
    reason="needs the downloads and the site's data",
)


@needs_files
@pytest.mark.parametrize("name", ["play", "sealed", "spread"])
def test_every_price_on_the_site_is_the_downloaded_one(name):
    """Read the downloads with Python's own csv reader, so a mistake in our code can't hide itself."""
    contents = json.loads((SITE_DATA / f"{name}.json").read_text())

    def read(path, column):
        found = {}
        with open(path, newline="") as file:
            for row in csv.DictReader(file):
                if row["Location"] in CITIES:
                    # A price is filed under its zone and day, in the order of the hours.
                    found.setdefault((row["Location"], row["Interval Start"][:10]), []).append((row["Interval Start"], float(row[column])))
        # Sorting by UTC time keeps the two 1 AMs of the fall clock change in order.
        return {key: [price for _, price in sorted(rows, key=lambda row: pd.Timestamp(row[0]))] for key, rows in found.items()}

    auction, real = read(PRICES_FILE, "SPP"), read(REALTIME_FILE, "Real Time")
    assert len(contents["days"]) > 300
    for entry in contents["days"]:
        for mine, source in [("auction", auction), ("real", real)]:
            if entry["zone"] == SPREAD:
                expected = [west - houston for west, houston in zip(source["LZ_WEST", entry["day"]], source["LZ_HOUSTON", entry["day"]])]
            else:
                expected = source[entry["zone"], entry["day"]]
            assert entry[mine] == pytest.approx(expected, abs=0.0051)


@needs_files
def test_the_sealed_days_and_the_practice_days_never_overlap():
    play, sealed, spread = (json.loads((SITE_DATA / f"{name}.json").read_text()) for name in ["play", "sealed", "spread"])
    assert play["last"] < sealed["first"] and spread["last"] < sealed["first"]
    assert max(entry["day"] for entry in play["days"] + spread["days"]) < min(entry["day"] for entry in sealed["days"])
