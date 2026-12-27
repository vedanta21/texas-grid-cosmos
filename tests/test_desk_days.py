"""Tests for the files the Desk replays. The first ones use small made-up days."""

import json

import numpy as np
import pandas as pd
import pytest

from desk_days import check_days, expected_facts, make_day, make_days, terms_of
from desk_price import FIRST_DAY, LAST_DAY, TICK, add_fair_price, quarter_rows
from inputs import deadline
from places import CITIES
from play_days import zone_of
from playbook import find_trades
from prices import TEXAS_TIME
from site_files import SITE_DATA
from test_desk_price import spoil
from test_playbook import forecasts

START, END = "2025-01-01", "2025-04-24"
DAY = pd.Timestamp("2025-04-17")


def world(noise=8):
    """Prices, forecasts and grid readings for all 8 zones, and what was expected of the grid."""
    random = np.random.default_rng(1)
    hours = pd.date_range(START, END, freq="h", tz=TEXAS_TIME, inclusive="left")
    prices = pd.concat([pd.DataFrame({"Interval Start": hours, "Location": zone}) for zone in CITIES], ignore_index=True)
    prices = prices.assign(**{"Location Type": "Load Zone", "SPP": 30.0 + prices["Interval Start"].dt.hour})
    quarters = prices.loc[prices.index.repeat(4)].reset_index(drop=True)
    quarters["Interval Start"] += pd.to_timedelta(quarters.groupby(["Interval Start", "Location"]).cumcount() * 15, unit="min")
    quarters["Real Time"] = (quarters["SPP"] + random.normal(0, noise, len(quarters))).round(2)
    power = pd.DataFrame({"Interval Start": hours, "Demand": 50000.0, "Wind Power": 9000.0, "Solar Power": 100.0})
    rows = add_fair_price(quarter_rows(prices, quarters[["Interval Start", "Location", "Real Time"]]), pd.Timestamp("2025-03-03"), pd.Timestamp("2025-04-22"))
    return rows, forecasts(START, END), power, expected_for(pd.Series(hours))


def expected_for(hours):
    """Gigawatts that are different at every clock hour, known one minute before the deadline."""
    clock = hours.dt.hour
    return pd.DataFrame({"Interval Start": hours, "Demand": 50.0 + clock / 10, "Wind Power": 9.0004 + clock / 10, "Solar Power": clock / 10, "Known At": deadline(hours) - pd.Timedelta(minutes=1)})


ROWS, WEATHER, POWER, EXPECTED = world()


def file_for(day, weather=WEATHER, power=POWER, expected=EXPECTED):
    return {entry["day"]: entry for entry in make_days(ROWS, weather, power, expected)}.get(f"{day:%Y-%m-%d}")


def test_a_file_holds_one_zones_day_in_whole_cents():
    entry = file_for(DAY)
    zone = zone_of(DAY, list(CITIES))
    mine = ROWS[(ROWS["Location"] == zone) & (ROWS["Day"] == DAY)].sort_values("Interval Start")
    assert entry["zone"] == zone and "clock" not in entry
    assert entry["quarters"] == [round(price * 100) for price in mine["Real Time"]]
    assert entry["auction"] == [3000 + 100 * hour for hour in range(24)]
    assert len(entry["prices"]) == 96 and len(entry["grid"]["demand"]) == 24
    check_days([entry])


def test_a_day_that_lacks_a_forecast_or_a_reading_is_left_out():
    noon = DAY.tz_localize(TEXAS_TIME) + pd.Timedelta(hours=12)
    assert file_for(DAY, power=spoil(POWER, "Wind Power", POWER["Interval Start"] == noon, np.nan)) is None
    assert file_for(DAY, weather=spoil(WEATHER, "Wind Speed", WEATHER["Interval Start"] == noon, np.nan)) is None
    for name in ["Demand", "Wind Power", "Solar Power"]:
        assert file_for(DAY, expected=spoil(EXPECTED, name, EXPECTED["Interval Start"] == noon, np.nan)) is None
    assert file_for(DAY, expected=EXPECTED[EXPECTED["Interval Start"] != noon]) is None


def test_what_was_expected_is_in_whole_megawatts_for_each_hour():
    entry = file_for(DAY)
    assert entry["expected"] == {
        "demand": [50000 + 100 * hour for hour in range(24)],
        "wind": [9000 + 100 * hour for hour in range(24)],
        "solar": [100 * hour for hour in range(24)],
    }
    assert all(type(value) is int for values in entry["expected"].values() for value in values)
    assert list(entry["usual"]) == ["weather", "grid"]  # there's no usual for it


def test_what_was_expected_had_to_be_known_before_10_am_the_day_before():
    noon = EXPECTED["Interval Start"] == DAY.tz_localize(TEXAS_TIME) + pd.Timedelta(hours=12)
    ten = pd.Timestamp("2025-04-16 10:00", tz=TEXAS_TIME)
    assert file_for(DAY, expected=spoil(EXPECTED, "Known At", noon, ten - pd.Timedelta(seconds=1)))
    for late in [ten, ten + pd.Timedelta(days=1), pd.NaT]:  # 10 AM sharp is too late, and a blank time might be
        with pytest.raises(ValueError, match="2025-04-17 12:00.* 10 AM the day before"):
            file_for(DAY, expected=spoil(EXPECTED, "Known At", noon, late))


@pytest.mark.parametrize("day, clock", [("2025-03-09", [0, 1, 3]), ("2025-11-02", [0, 1, 1, 2])])
def test_when_the_clocks_change_every_hour_keeps_its_own_figures(day, clock):
    day = pd.Timestamp(day)
    around = pd.Series(pd.date_range(day - pd.Timedelta(days=40), day + pd.Timedelta(days=2), freq="h", tz=TEXAS_TIME))
    expected = expected_for(around)
    expected["Demand"] = np.arange(len(around)) / 1000.0  # a megawatt more every hour, so both 1 AMs are different
    hours = around[around.dt.tz_localize(None).dt.normalize() == day]
    quarters = hours.repeat(4).reset_index(drop=True)
    rows = pd.DataFrame({"Interval Start": quarters, "Location": "LZ_WEST", "Size": 30.0, "Auction": 30.0, "Real Time": 30.0, "Fair": 30.0})
    facts = {part: {"wind": pd.Series(9.0, index=pd.DatetimeIndex(around))} for part in ["weather", "grid"]}
    entry = make_day(day, rows, facts, expected_facts(expected), find_trades(ROWS, WEATHER).iloc[:0])
    assert entry["clock"][: len(clock)] == clock and len(entry["clock"]) in (23, 25)
    first = hours.index[0]
    assert entry["expected"]["demand"] == list(range(first, first + len(entry["clock"])))


def test_whats_usual_only_comes_from_what_was_out_before_the_day():
    midnight = DAY.tz_localize(TEXAS_TIME)
    before = midnight - pd.Timedelta(days=1)
    honest = file_for(DAY)["usual"]
    assert honest["grid"]["demand"] == [50000] * 24 and honest["weather"]["wind"] == [20] * 24
    # Ruin the day's forecasts, and the grid's figures for the day before, which come out the next morning.
    ruined = file_for(DAY, spoil(WEATHER, "Wind Speed", WEATHER["Interval Start"] >= midnight, 999.0), spoil(POWER, "Demand", POWER["Interval Start"] >= before, 9e6))
    assert ruined["usual"] == honest
    # The day before those does count.
    older = file_for(DAY, power=spoil(POWER, "Demand", POWER["Interval Start"] >= before - pd.Timedelta(days=1), 9e6))
    assert older["usual"]["grid"]["demand"][0] > 50000


def test_trading_costs_follow_the_days_usual_price():
    # At $31.42, a contract is worth $3,142. Half the gap is 0.3% of that, or 9 cents per MWh. A stop
    # usually trades 3.2% past its price, or $1.01.
    assert terms_of(31.42) == {"usual": 3142, "halfGap": 9, "fee": 18, "slip": 101, "margin": 800}
    assert terms_of(10) == {"usual": 1000, "halfGap": 5, "fee": 10, "slip": 32, "margin": 250}


def test_the_page_uses_the_same_price_steps():
    crowd = (SITE_DATA.parent / "desk" / "crowd.js").read_text()
    assert f"export const TICK = {round(TICK * 100)};" in crowd


def test_the_checks_catch_a_broken_day():
    entry = file_for(DAY)
    short = {**entry["expected"], "solar": entry["expected"]["solar"][1:]}
    for broken in ({**entry, "day": "2026-01-05"}, {**entry, "prices": entry["prices"][1:]}, {**entry, "quarters": [None] * 96}, {**entry, "expected": short}):
        with pytest.raises(ValueError):
            check_days([broken])


@pytest.mark.skipif(not (SITE_DATA / "desk" / "index.json").exists() or not (SITE_DATA / "play.json").exists(), reason="needs the exported days")
def test_the_real_files_agree_with_make_a_market():
    folder = SITE_DATA / "desk"
    count = json.loads((folder / "index.json").read_text())["days"]
    days = [json.loads((folder / f"{number}.json").read_text()) for number in range(1, count + 1)]
    names = [day["day"] for day in days]
    assert len(list(folder.glob("*.json"))) == count + 1 and count > 350
    assert f"{FIRST_DAY:%Y-%m-%d}" <= min(names) and max(names) <= f"{LAST_DAY:%Y-%m-%d}"
    assert names != sorted(names)  # a file's number says nothing about its date
    assert not any("tested" in day for day in days)  # how many days came before one would tell its date
    check_days(sorted(days, key=lambda day: day["day"]))

    # The same zone as in Make a Market, and the same real price for every hour.
    other = {day["day"]: day for day in json.loads((SITE_DATA / "play.json").read_text())["days"]}
    shared = [day for day in days if day["day"] in other]
    assert len(shared) > 350
    for day in shared:
        assert day["zone"] == other[day["day"]]["zone"]
        hourly = np.array(day["quarters"]).reshape(-1, 4).mean(axis=1) / 100
        assert np.abs(hourly - other[day["day"]]["real"]).max() < 0.0051  # play.json rounds to the cent
