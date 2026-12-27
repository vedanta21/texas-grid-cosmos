"""Download the real height of the land, for the 3D scene of the battery game.

Usage: .venv/bin/python download_land.py

The heights come from the Copernicus model of the Earth's surface, through Open-Meteo. The service
counts every place, up to 600 a minute, 5,000 an hour and 10,000 a day. So this waits between
requests, keeps every answer in data/land/, and picks up where it stopped. When the hour or the day
is used up it stops with the service's own message. Run it again later.

It writes frozen/site/land.json, which GAME.md describes. A finer STEP makes finer land. Places we
already have aren't asked for again.
"""

import json

import numpy as np

from download_sky import PLACES_AT_ONCE, TEXAS_FILE, ask, choose_places, coordinates, made
from history import FROZEN
from prices import DATA_DIR, swapped_in
from site_files import save

API = "https://api.open-meteo.com/v1/elevation"
LAND_DIR = DATA_DIR / "land"
LAND_FILE = FROZEN / "site" / "land.json"

# In map units: 0.09 is about 6 miles. Half of that is four times as many places, which takes four days.
STEP = 0.09
WEST, EAST, SOUTH, NORTH = -5.76, 5.85, -5.49, 5.49
MARGIN = 1.5 * STEP  # a little past the border, so the land is smooth right up to its edge

FIRST_CODE = 35
LEVELS = 91
BLANK = "~~"  # a place outside Texas that we didn't ask for


def main():
    ring = np.array(json.loads(TEXAS_FILE.read_text())["outline"][0])
    columns, rows = round((EAST - WEST) / STEP) + 1, round((NORTH - SOUTH) / STEP) + 1
    net = choose_places(ring, WEST, SOUTH, STEP, columns, rows, MARGIN)
    heights = download(coordinates(net))
    save(pack(net, heights), LAND_FILE)
    print(f"Saved {len(heights):,} heights to {LAND_FILE}, {LAND_FILE.stat().st_size / 1000:.0f} KB")


def saved_heights():
    """Every height we have, by its place."""
    heights = {}
    for path in sorted(made(LAND_DIR).glob("*.json")):
        heights |= {(latitude, longitude): height for latitude, longitude, height in json.loads(path.read_text())}
    return heights


def download(places):
    have = saved_heights()
    missing = [place for place in places if place not in have]
    print(f"{len(places):,} places, {len(missing):,} still to download", flush=True)
    for first in range(0, len(missing), PLACES_AT_ONCE):
        batch = missing[first : first + PLACES_AT_ONCE]
        settings = {
            "latitude": ",".join(str(latitude) for latitude, _ in batch),
            "longitude": ",".join(str(longitude) for _, longitude in batch),
        }
        answer = ask(API, settings)["elevation"]
        if len(answer) != len(batch) or any(height is None or height != height for height in answer):
            raise RuntimeError(f"Open-Meteo sent {len(answer)} heights with blanks, not {len(batch)}")
        with swapped_in(LAND_DIR / f"{batch[0][0]}_{batch[0][1]}.json") as fresh:
            fresh.write_text(json.dumps([[*place, height] for place, height in zip(batch, answer)]))
        have |= dict(zip(batch, answer))
        if first // PLACES_AT_ONCE % 10 == 0:
            print(f"  {first + len(batch):,} done", flush=True)
    return [have[place] for place in places]


def pack(net, heights):
    """Two characters for each place, row by row from the south. Below the sea counts as 0."""
    letters = [BLANK] * (net["columns"] * net["rows"])
    for cell, height in zip(net["cells"], heights):
        letters[cell] = as_letters(height)
    return {**{key: net[key] for key in ("x0", "y0", "step", "columns", "rows")}, "heights": "".join(letters)}


def as_letters(height):
    first, second = divmod(max(0, round(height)), LEVELS)
    return chr(FIRST_CODE + first) + chr(FIRST_CODE + second)


if __name__ == "__main__":
    main()
