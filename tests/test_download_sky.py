"""Tests for the weather of one past day that don't need the internet."""

import json

import numpy as np
import pandas as pd
import pytest

import download_sky
from download_sky import NETS, PARTS, SKIES, TEXAS_FILE, choose_places, hours_of, on_globe, pack
from export_site_data import map_point

RING = np.array(json.loads(TEXAS_FILE.read_text())["outline"][0])


def answer(hours, **changes):
    """What the service sends for one place, with every value the same."""
    names = {name for _, _, name, _ in PARTS.values()}
    return {"hourly": {"time": hours, **{name: [changes.get(name, 40)] * len(hours) for name in names}}}


def packed(hours, places=1, **changes):
    return pack({(net, source): [answer(hours, **changes)] * places for net, source, _, _ in PARTS.values()}, hours)


def level(letter):
    return ord(letter) - 35


def test_a_day_has_its_own_hours_in_texas():
    first = pd.Timestamp("2025-05-06", tz="US/Central").timestamp()
    assert hours_of("2025-05-06") == [int(first) + 3600 * hour for hour in range(24)]
    assert hours_of("2025-05-06")[0] == 1746507600  # the same midnight as in tests/storm_day.json
    assert len(hours_of("2025-03-09")) == 23  # the clocks go forward
    assert len(hours_of("2025-11-02")) == 25


def test_values_become_the_levels_that_the_page_reads():
    file = packed(hours_of("2025-05-06"), cloud_cover_low=57, precipitation=4, snow_depth=0.09, wind_direction_100m=358, cape=1234)
    assert file["hours"] == 24
    assert level(file["cloudLow"][0]) == round(57 / 2)
    assert level(file["rain"][0]) == 20  # sky-file.js: (20 / 10) ** 2 = 4 mm
    assert level(file["snowDepth"][0]) == 30  # 9 centimeters
    assert level(file["windFrom"][0]) in (89, 90)
    assert level(file["storm"][0]) == round(1234 / 60)


def test_a_value_beyond_the_scale_stays_at_its_end():
    file = packed(hours_of("2025-05-06"), precipitation=500, temperature_2m=-60)
    assert level(file["rain"][0]) == 90
    assert level(file["temperature"][0]) == 0


def test_a_blank_or_a_missing_hour_stops_it():
    hours = hours_of("2025-05-06")
    with pytest.raises(RuntimeError, match="blank in cloudLow"):
        packed(hours, cloud_cover_low=None)
    late = {(net, source): [answer(hours[1:])] for net, source, _, _ in PARTS.values()}
    with pytest.raises(RuntimeError, match="blank"):
        pack(late, hours)


def test_only_the_hours_of_that_day_are_kept():
    """The service sends two days in UTC. Neither the evening before nor the next day may slip in."""
    hours = hours_of("2025-05-06")
    sent = range(hours[0] - 5 * 3600, hours[0] + 43 * 3600, 3600)
    marked = answer(list(sent))
    marked["hourly"]["cloud_cover_low"] = [80 if hour in hours else 0 for hour in sent]
    file = pack({(net, source): [marked] for net, source, _, _ in PARTS.values()}, hours)
    assert file["cloudLow"] == chr(35 + 40) * 24


def test_places_are_where_the_map_thinks_they_are():
    for x, y in [(-5.2, 0.6), (0, 0), (5.1, -1.3), (1.7, -5.2)]:
        latitude, longitude = on_globe(x, y)
        assert map_point(longitude, latitude) == pytest.approx((x, y), abs=0.0015)


def test_the_nets_cover_texas():
    fine, coarse = (choose_places(RING, **NETS[name])["cells"] for name in ("fine", "coarse"))
    assert len(coarse) == 60
    assert 340 < len(fine) < 370


def test_the_saved_day_fits_its_nets_and_matches_what_was_measured():
    nets, file = (json.loads((SKIES / name).read_text()) for name in ("index.json", "0.json"))
    for part, (net, _, _, _) in PARTS.items():
        assert len(file[part]) == file["hours"] * len(nets[net]["cells"]), part
        assert all(0 <= level(letter) <= 90 for letter in file[part])
    # It was cloudy in the east and clear in the west that morning, and it rained hard.
    ten = {cell: level(letter) for cell, letter in zip(nets["fine"]["cells"], file["cloudLow"][10 * len(nets["fine"]["cells"]) :])}
    column = {cell: cell % nets["fine"]["columns"] for cell in ten}
    assert np.mean([ten[cell] for cell in ten if column[cell] >= 18]) > 20
    assert np.mean([ten[cell] for cell in ten if column[cell] < 9]) < 3
    assert max(map(level, file["rain"])) > 50


def test_it_asks_politely(monkeypatch):
    """One minute's worth of places at a time, and never again once the hour or the day is used up."""
    waits = []

    class Reply:
        def __init__(self, status, text="", left="600"):
            self.status_code, self.text, self.ok, self.headers = status, text, status == 200, {"X-RateLimit-Remaining": left}

        def json(self):
            return "answer"

    monkeypatch.setattr(download_sky.time, "sleep", waits.append)
    replies = [Reply(429, "Minutely API request limit exceeded"), Reply(200, left="50")]
    monkeypatch.setattr(download_sky.requests, "get", lambda *_, **__: replies.pop(0))
    assert download_sky.ask("address", {}) == "answer"
    assert waits == [60, 60]

    replies = [Reply(429, "Daily API request limit exceeded"), Reply(200)]
    with pytest.raises(RuntimeError, match="Daily"):
        download_sky.ask("address", {})
    assert len(replies) == 1
