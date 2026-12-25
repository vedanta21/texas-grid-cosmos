"""Tests for the files the Desk replays. The first ones use small made-up days."""

import json

import numpy as np
import pandas as pd
import pytest

from desk_days import check_days, make_days, terms_of
from desk_price import FIRST_DAY, LAST_DAY, TICK, add_fair_price, quarter_rows
from places import CITIES
from play_days import zone_of
from prices import TEXAS_TIME
from site_files import SITE_DATA
from test_desk_price import spoil
from test_playbook import forecasts

START, END = "2025-01-01", "2025-04-24"
DAY = pd.Timestamp("2025-04-17")


def world(noise=8):
    """Prices, forecasts and grid readings for all 8 zones."""
    random = np.random.default_rng(1)
    hours = pd.date_range(START, END, freq="h", tz=TEXAS_TIME, inclusive="left")
    prices = pd.concat([pd.DataFrame({"Interval Start": hours, "Location": zone}) for zone in CITIES], ignore_index=True)
    prices = prices.assign(**{"Location Type": "Load Zone", "SPP": 30.0 + prices["Interval Start"].dt.hour})
    quarters = prices.loc[prices.index.repeat(4)].reset_index(drop=True)
    quarters["Interval Start"] += pd.to_timedelta(quarters.groupby(["Interval Start", "Location"]).cumcount() * 15, unit="min")
    quarters["Real Time"] = (quarters["SPP"] + random.normal(0, noise, len(quarters))).round(2)
    power = pd.DataFrame({"Interval Start": hours, "Demand": 50000.0, "Wind Power": 9000.0, "Solar Power": 100.0})
    rows = add_fair_price(quarter_rows(prices, quarters[["Interval Start", "Location", "Real Time"]]), pd.Timestamp("2025-03-03"), pd.Timestamp("2025-04-22"))
    return rows, forecasts(START, END), power


ROWS, WEATHER, POWER = world()


def file_for(day, weather=WEATHER, power=POWER):
    return {entry["day"]: entry for entry in make_days(ROWS, weather, power)}.get(f"{day:%Y-%m-%d}")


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
    for broken in ({**entry, "day": "2026-01-05"}, {**entry, "prices": entry["prices"][1:]}, {**entry, "quarters": [None] * 96}):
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
