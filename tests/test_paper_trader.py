"""Tests for the Paper Trader's daily results."""

import csv
import json

import pandas as pd
import pytest

from export_bot_data import SCHEMA_VERSION
from paper_trader import STORM, daily_results, export_paper, sum_up
from places import CITIES
from prices import PRICES_FILE, REALTIME_FILE, load_prices, load_realtime
from realtime import grade_real_time
from simple_guess import load_zones_only
from site_files import SITE_DATA

ZONES = ["LZ_HOUSTON", "LZ_WEST"]


def two_markets(first, last, auction=20.0, real=20.0):
    """The same two prices in every hour, for two zones. A trading hub is there too, and must not count."""
    hours = pd.date_range(first, last, freq="h", tz="US/Central", inclusive="left")
    zones = pd.concat([pd.DataFrame({"Interval Start": hours, "Location": zone}) for zone in ZONES], ignore_index=True)
    prices = zones.assign(**{"Location Type": "Load Zone", "SPP": auction})
    hub = prices[prices["Location"] == ZONES[0]].assign(**{"Location": "HB_WEST", "Location Type": "Trading Hub", "SPP": 9e5})
    return pd.concat([prices, hub], ignore_index=True), zones.assign(**{"Real Time": real})


def hour_of(table, time, zone):
    return (table["Interval Start"] == pd.Timestamp(time, tz="US/Central")) & (table["Location"] == zone)


def test_a_day_by_hand():
    # Every price is $20 in both markets, except in three hours:
    #
    #            Houston               West               the two zones' average
    #    7 AM    sold 50, paid 20      sold 40, paid 30   (30 + 10) / 2 = +20
    #    6 PM    sold 60, paid 100     sold 60, paid 90   (-40 - 30) / 2 = -35
    #    9 PM    sold 21, paid 20      sold 20, paid 20   (1 + 0) / 2 = +0.50
    #
    # The day makes 20 - 35 + 0.50 = -14.50.
    prices, real = two_markets("2025-04-03", "2025-04-04")
    for time, zone, sold, paid in [
        ("07:00", "LZ_HOUSTON", 50, 20), ("07:00", "LZ_WEST", 40, 30), ("18:00", "LZ_HOUSTON", 60, 100),
        ("18:00", "LZ_WEST", 60, 90), ("21:00", "LZ_HOUSTON", 21, 20),
    ]:
        prices.loc[hour_of(prices, f"2025-04-03 {time}", zone), "SPP"] = sold
        real.loc[hour_of(real, f"2025-04-03 {time}", zone), "Real Time"] = paid
    day = daily_results(prices, real).loc["2025-04-03"]
    assert day["Made"] == -14.5
    # There are 48 prices in each market. The other 42 or 43 are $20.
    assert day["SPP"] == pytest.approx((42 * 20 + 50 + 40 + 60 + 60 + 21 + 20) / 48)
    assert day["Real Time"] == pytest.approx((42 * 20 + 20 + 30 + 100 + 90 + 20 + 20) / 48)


@pytest.mark.parametrize("market", ["auction", "real time"])
@pytest.mark.parametrize("how", ["blank", "gone"])
def test_one_missing_hour_in_one_zone_removes_the_whole_day(market, how):
    prices, real = two_markets("2025-04-01", "2025-04-04", auction=21.0)
    assert daily_results(prices, real)["Made"].to_dict() == {f"2025-04-0{date}": 24.0 for date in (1, 2, 3)}
    table, column = (prices, "SPP") if market == "auction" else (real, "Real Time")
    lost = hour_of(table, "2025-04-02 17:00", "LZ_WEST")
    assert lost.sum() == 1
    without = table[~lost] if how == "gone" else table.assign(**{column: table[column].mask(lost)})
    prices, real = (without, real) if market == "auction" else (prices, without)
    assert daily_results(prices, real)["Made"].to_dict() == {"2025-04-01": 24.0, "2025-04-03": 24.0}


def test_clock_changes_have_23_and_25_hours():
    # The auction pays $1 more than real time in every hour, so a day makes $1 for each hour it has.
    spring = daily_results(*two_markets("2025-03-08", "2025-03-11", auction=21.0))
    assert spring["Made"].to_dict() == {"2025-03-08": 24.0, "2025-03-09": 23.0, "2025-03-10": 24.0}
    prices, real = two_markets("2025-11-01", "2025-11-04", auction=21.0)
    assert daily_results(prices, real)["Made"].to_dict() == {"2025-11-01": 24.0, "2025-11-02": 25.0, "2025-11-03": 24.0}
    # Without its second 1 AM, the long day has 24 hours like any other. It's still short of one.
    second = real["Interval Start"] == pd.Timestamp("2025-11-02 01:00-06:00").tz_convert("US/Central")
    assert second.sum() == len(ZONES)
    assert list(daily_results(prices, real[~second]).index) == ["2025-11-01", "2025-11-03"]


def test_a_price_that_is_there_twice_is_refused():
    prices, real = two_markets("2025-04-01", "2025-04-02")
    with pytest.raises(pd.errors.MergeError):
        daily_results(prices, pd.concat([real, real.head(1)]))


def test_the_file_has_one_entry_per_day_in_every_list(tmp_path):
    prices, real = two_markets("2026-01-22", "2026-02-02", auction=21.0)
    assert len(export_paper(prices, real, tmp_path)) == 11
    contents = json.loads((tmp_path / "paper.json").read_text())
    assert contents.pop("schema_version") == SCHEMA_VERSION
    days = [f"2026-01-{date}" for date in range(22, 32)] + ["2026-02-01"]
    assert contents == {"storm": list(STORM), "days": days, "auction": [21.0] * 11, "real": [20.0] * 11, "made": [24.0] * 11}


def test_the_file_is_not_written_if_part_of_the_storm_is_missing(tmp_path):
    prices, real = two_markets("2026-01-22", "2026-02-02")
    with pytest.raises(ValueError, match="lack a price: 2026-01-26$"):
        export_paper(prices, real[~hour_of(real, "2026-01-26 05:00", "LZ_WEST")], tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_a_summary_by_hand():
    # Five days made -2, +5, -4, -3 and +6 dollars. So the total goes 0, -2, 3, -1, -4, 2.
    # It fell furthest from 3, after the 2nd day, to -4, after the 4th: a drop of 7.
    # The average is 2 / 5 = 0.40. The squared distances from it add up to 89.2. Divide by 4 to
    # get 22.3. Its square root is 4.7223. Divide by the square root of 5 and double it: 4.2237.
    # tests/test_paper.mjs checks the page's own arithmetic on the same five days.
    found = sum_up(pd.Series([-2.0, 5.0, -4.0, -3.0, 6.0], index=["d1", "d2", "d3", "d4", "d5"]))
    assert (found["Days"], found["Total"], found["Worst drop"], found["Worst day"]) == (5, 2, -7, -4)
    assert (found["Dropped from"], found["Dropped to"], found["Worst day was"]) == ("d2", "d4", "d3")
    assert (found["Average a day"], found["Luck"]) == pytest.approx((0.4, 4.2237), abs=1e-4)


# --- The real files ---

needs_files = pytest.mark.skipif(
    not all(path.exists() for path in [SITE_DATA / "paper.json", PRICES_FILE, REALTIME_FILE]),
    reason="needs the downloads and the site's data",
)


@needs_files
def test_every_day_on_the_site_comes_from_the_downloaded_prices():
    """Read the downloads with Python's own csv reader, so a mistake in our code can't hide itself."""
    contents = json.loads((SITE_DATA / "paper.json").read_text())

    def read(path, column):
        found = {}
        with open(path, newline="") as file:
            for row in csv.DictReader(file):
                if row["Location"] in CITIES and row[column] != "":
                    # The time has its UTC offset in it, so the two 1 AMs of a fall day stay apart.
                    found.setdefault(row["Interval Start"][:10], {})[row["Interval Start"], row["Location"]] = float(row[column])
        return found

    auction, real = read(PRICES_FILE, "SPP"), read(REALTIME_FILE, "Real Time")
    clock_changes = {"03": 23, "11": 25}  # the hours in these days, by month
    entries = zip(contents["days"], contents["auction"], contents["real"], contents["made"], strict=True)
    for day, sold, paid, made in entries:
        assert auction[day].keys() == real[day].keys()
        prices = len(auction[day])
        assert prices == 24 * 8 or (prices == clock_changes[day[5:7]] * 8 and pd.Timestamp(day).day_name() == "Sunday")
        assert made == pytest.approx(sum(price - real[day][place] for place, price in auction[day].items()) / 8, abs=0.0051)
        assert (sold, paid) == pytest.approx((sum(auction[day].values()) / prices, sum(real[day].values()) / prices), abs=0.0051)
    # And the days that aren't there really do lack a price.
    assert contents["days"] == sorted(set(contents["days"])) and len(contents["days"]) > 1000
    for day in (auction.keys() | real.keys()) - set(contents["days"]):
        assert auction.get(day, {}).keys() != real.get(day, {}).keys() or len(auction[day]) < 23 * 8


@needs_files
def test_realtime_py_finds_the_same_averages():
    contents = json.loads((SITE_DATA / "paper.json").read_text())
    zones = load_zones_only(load_prices())
    zones = zones[zones["Interval Start"].dt.strftime("%Y-%m-%d").isin(contents["days"])]
    # realtime.py also grades two guesses. They don't matter here, so give it the auction's price for both.
    found = grade_real_time(zones.assign(Forecast=zones["SPP"], Yesterday=zones["SPP"]), load_realtime())
    hours = found["hours"] / 8
    assert sum(contents["made"]) / hours == pytest.approx(found["auction_average"] - found["real_average"], abs=0.0101)
    widest = contents["days"].index(found["widest"]["day"])
    assert (contents["auction"][widest], contents["real"][widest]) == (found["widest"]["auction"], found["widest"]["real"])
