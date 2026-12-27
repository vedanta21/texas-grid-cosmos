"""Download the real weather of one past day, for the 3D scene of the battery game.

Usage: .venv/bin/python download_sky.py 2025-05-06 0

The second part is the day's number, so this writes frozen/site/skies/0.json. The weather comes
from Open-Meteo's archive (free for non-commercial use, CC BY 4.0), a reconstruction from
measurements. GAME.md describes the packed file.

The answers are kept in data/sky_parts/, so running it again asks only for what's missing. If a
download fails or has a blank, the script stops with the real error. Nothing is ever filled in.

None of this is an input for a forecast. It's what happened, shown hour by hour once it has.
"""

import argparse
import json
import time
from math import cos, radians, sqrt

import numpy as np
import pandas as pd
import requests

from export_site_data import MIDDLE_LATITUDE, MIDDLE_LONGITUDE
from history import FROZEN
from prices import DATA_DIR, TEXAS_TIME, swapped_in
from site_files import save

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
FORECASTS = "https://historical-forecast-api.open-meteo.com/v1/forecast"  # the archive has no storm energy

PARTS_DIR = DATA_DIR / "sky_parts"
SKIES = FROZEN / "site" / "skies"
TEXAS_FILE = FROZEN / "site" / "texas.json"

PLACES_AT_ONCE = 100  # the most one request may ask for
PAUSE_SECONDS = 1
WAIT_SECONDS = 60
MAX_TRIES = 6
STUCK_SECONDS = (10, 60)

# Two nets of places, in the map units of export_site_data.map_point. margin is how far outside
# Texas a place may be. Clouds need a finer net, and a little of what's just across the border.
NETS = {
    "fine": {"x0": -7.2, "y0": -6.1, "step": 0.49, "columns": 30, "rows": 26, "margin": 0.75},
    "coarse": {"x0": -6.6, "y0": -5.4, "step": 0.97, "columns": 14, "rows": 12, "margin": 0},
}

# Each part of the file: its net, the service's name for it, and how a value becomes a level from
# 0 to 90. site/game/sky-file.js turns levels back into values.
TOP_LEVEL = 90
FIRST_CODE = 35
PARTS = {
    "cloudLow": ("fine", ARCHIVE, "cloud_cover_low", lambda percent: percent / 2),
    "cloudMid": ("fine", ARCHIVE, "cloud_cover_mid", lambda percent: percent / 2),
    "cloudHigh": ("fine", ARCHIVE, "cloud_cover_high", lambda percent: percent / 2),
    "rain": ("fine", ARCHIVE, "precipitation", lambda mm: 10 * sqrt(mm)),  # `rain` would leave out showers
    "snow": ("coarse", ARCHIVE, "snowfall", lambda cm: 10 * sqrt(cm)),
    "snowDepth": ("coarse", ARCHIVE, "snow_depth", lambda meters: 10 * sqrt(100 * meters)),
    "temperature": ("coarse", ARCHIVE, "temperature_2m", lambda fahrenheit: (fahrenheit + 25) / 1.6),
    "wind": ("coarse", ARCHIVE, "wind_speed_100m", lambda mph: mph),
    "windFrom": ("coarse", ARCHIVE, "wind_direction_100m", lambda degrees: degrees % 360 / 4),
    "sun": ("coarse", ARCHIVE, "shortwave_radiation", lambda watts: watts / 12),
    "storm": ("coarse", FORECASTS, "cape", lambda joules: joules / 60),
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("day", help="like 2025-05-06")
    parser.add_argument("number", type=int, help="the day's number in frozen/site/days")
    asked = parser.parse_args()

    ring = np.array(json.loads(TEXAS_FILE.read_text())["outline"][0])
    nets = {name: choose_places(ring, **net) for name, net in NETS.items()}
    save({name: {key: value for key, value in net.items() if key != "margin"} for name, net in nets.items()}, made(SKIES) / "index.json")
    hours = hours_of(asked.day)
    answers = {}
    for net, source in dict.fromkeys((net, source) for net, source, _, _ in PARTS.values()):
        names = [name for on, where, name, _ in PARTS.values() if (on, where) == (net, source)]
        answers[net, source] = download(nets[net], source, names, asked.day)
        print(f"{net}: {len(answers[net, source])} places, {', '.join(names)}", flush=True)
    save(pack(answers, hours), SKIES / f"{asked.number}.json")
    print(f"Saved {SKIES / f'{asked.number}.json'}")


def made(folder):
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def hours_of(day):
    """The start of every hour of a day in Texas, in seconds since 1970. Two days a year have 23 or 25."""
    first = pd.Timestamp(day, tz=TEXAS_TIME)
    return [int(hour.timestamp()) for hour in pd.date_range(first, first + pd.DateOffset(days=1), freq="h", inclusive="left")]


def choose_places(ring, x0, y0, step, columns, rows, margin):
    """The places of a net that are inside Texas, or no more than margin outside it."""
    cells = [
        row * columns + column
        for row in range(rows)
        for column in range(columns)
        if is_near(ring, x0 + column * step, y0 + row * step, margin)
    ]
    return {"x0": x0, "y0": y0, "step": step, "columns": columns, "rows": rows, "margin": margin, "cells": cells}


def is_near(ring, x, y, margin):
    """Is a point inside a closed ring of points, or within margin of it?"""
    start, end = ring[:-1], ring[1:]
    # Walk east from the point. Crossing the border an odd number of times means it was inside.
    crosses = (start[:, 1] > y) != (end[:, 1] > y)
    a, b = start[crosses], end[crosses]
    east = a[:, 0] + (y - a[:, 1]) / (b[:, 1] - a[:, 1]) * (b[:, 0] - a[:, 0]) > x
    if east.sum() % 2:
        return True
    along = end - start
    length = np.maximum((along**2).sum(axis=1), 1e-12)
    share = np.clip((([x, y] - start) * along).sum(axis=1) / length, 0, 1)
    return bool(np.hypot(*(start + share[:, None] * along - [x, y]).T).min() <= margin)


def on_globe(x, y):
    """The latitude and longitude of a point in map units: export_site_data.map_point backward."""
    latitude = y + MIDDLE_LATITUDE
    return round(latitude, 4), round(x / cos(radians(latitude)) + MIDDLE_LONGITUDE, 4)


def coordinates(net):
    spots = [divmod(cell, net["columns"]) for cell in net["cells"]]
    return [on_globe(net["x0"] + column * net["step"], net["y0"] + row * net["step"]) for row, column in spots]


def download(net, source, names, day):
    """Every place's answer for a day, one request after another."""
    places, answers = coordinates(net), []
    for first in range(0, len(places), PLACES_AT_ONCE):
        batch = places[first : first + PLACES_AT_ONCE]
        path = made(PARTS_DIR) / f"{day}_{names[0]}_{first:03d}.json"
        if not path.exists():
            settings = {
                "latitude": ",".join(str(latitude) for latitude, _ in batch),
                "longitude": ",".join(str(longitude) for _, longitude in batch),
                "hourly": ",".join(names),
                # Not timezone=US/Central: in December the service gives a day in May in winter time, which
                # is an hour off. So ask in UTC, for a day more, and pick out the hours ourselves.
                "start_date": day,
                "end_date": f"{pd.Timestamp(day) + pd.DateOffset(days=1):%Y-%m-%d}",
                "timezone": "GMT",
                "timeformat": "unixtime",
                "temperature_unit": "fahrenheit",
                "wind_speed_unit": "mph",
                **({"models": "gfs_seamless"} if source == FORECASTS else {}),
            }
            answer = ask(source, settings)
            if len(answer) != len(batch):
                raise RuntimeError(f"Open-Meteo sent {len(answer)} places, not {len(batch)}")
            with swapped_in(path) as fresh:
                fresh.write_text(json.dumps(answer))
        answers += json.loads(path.read_text())
    return answers


def ask(address, settings):
    """Ask Open-Meteo until it answers. It counts every place, and says how many are left this minute."""
    for attempt in range(1, MAX_TRIES + 1):
        wait = PAUSE_SECONDS * attempt
        try:
            response = requests.get(address, params=settings, timeout=STUCK_SECONDS)
        except (requests.ConnectionError, requests.Timeout) as error:
            problem = error
        else:
            if response.ok:
                left = float(response.headers.get("X-RateLimit-Remaining", PLACES_AT_ONCE))
                time.sleep(PAUSE_SECONDS if left >= PLACES_AT_ONCE else WAIT_SECONDS)
                return response.json()
            problem = RuntimeError(f"Open-Meteo error {response.status_code}: {response.text.strip()}")
            used_up = "Hourly" in response.text or "Daily" in response.text  # only the minute is worth waiting for
            if used_up or (response.status_code != 429 and response.status_code < 500):
                raise problem
            if response.status_code == 429:
                wait = WAIT_SECONDS
        if attempt == MAX_TRIES:
            raise problem
        print(f"  No answer yet: {problem} Trying again in {wait}s", flush=True)
        time.sleep(wait)


def pack(answers, hours):
    """Turn the answers into the file of GAME.md: for each part, every place at midnight, then at 1 AM, and so on."""
    packed = {"hours": len(hours)}
    for part, (net, source, name, to_level) in PARTS.items():
        packed[part] = "".join(as_letter(value, to_level, part) for row in readings(answers[net, source], name, hours) for value in row)
    return packed


def readings(answers, name, hours):
    """A row for each hour, with a value for each place."""
    columns = []
    for answer in answers:
        by_hour = dict(zip(answer["hourly"]["time"], answer["hourly"][name]))
        columns.append([by_hour.get(hour) for hour in hours])
    return list(zip(*columns))


def as_letter(value, to_level, part):
    if value is None or value != value:
        raise RuntimeError(f"Open-Meteo has a blank in {part}. Nothing was saved, because a blank can't be filled in.")
    return chr(FIRST_CODE + min(TOP_LEVEL, max(0, round(to_level(value)))))


if __name__ == "__main__":
    main()
