"""Download the outline of Texas and its county lines from the US Census Bureau.

Usage: .venv/bin/python download_texas_map.py

These are the Census "cartographic boundary" files: map lines already trimmed
to the coast. Each zip holds a shapefile, a common format for map shapes.
"""

import requests

from prices import DATA_DIR

MAP_DIR = DATA_DIR / "census"
STATE_FILE = "cb_2025_us_state_5m"
COUNTY_FILE = "cb_2025_us_county_5m"
ADDRESS = "https://www2.census.gov/geo/tiger/GENZ2025/shp"


def main():
    MAP_DIR.mkdir(parents=True, exist_ok=True)

    for name in [STATE_FILE, COUNTY_FILE]:
        response = requests.get(f"{ADDRESS}/{name}.zip", timeout=60)
        response.raise_for_status()
        (MAP_DIR / f"{name}.zip").write_bytes(response.content)
        print(f"Saved {MAP_DIR / name}.zip")


if __name__ == "__main__":
    main()
