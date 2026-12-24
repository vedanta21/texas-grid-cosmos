"""Turn the real prices and map lines into small JSON files for the website.

Usage: .venv/bin/python export_site_data.py

JSON is plain text that a web page can read. This writes to site/data/:
  index.json      the zones, the months we have, and the days to jump to
  texas.json      the outline of Texas and its county lines
  2026-01.json    one file per month: every hour's real price and simple guess
"""

import json
from math import cos, radians
from pathlib import Path

import shapefile

from download_texas_map import COUNTY_FILE, MAP_DIR, STATE_FILE
from places import CITIES
from prices import URI_FILE, load_prices, read_with_times
from simple_guess import add_simple_guess

SITE_DATA = Path(__file__).parent / "site" / "data"

ZONE_NAMES = {
    "LZ_AEN": "Austin Energy",
    "LZ_CPS": "CPS Energy",
    "LZ_HOUSTON": "Houston",
    "LZ_LCRA": "LCRA",
    "LZ_NORTH": "North",
    "LZ_RAYBN": "Rayburn",
    "LZ_SOUTH": "South",
    "LZ_WEST": "West",
}

# The days with a jump button. Uri lasted days, so its day is picked by price.
JUMP_DAYS = ["2024-01-16", "2024-05-08", "2026-01-26"]

# The middle of Texas, which becomes the middle of the scene.
MIDDLE_LONGITUDE = -100.08
MIDDLE_LATITUDE = 31.17

TEXAS_CODE = "48"  # the Census Bureau's number for Texas


def main():
    prices = add_simple_guess(load_prices())
    uri = add_simple_guess(load_uri_prices())
    export(prices, uri, SITE_DATA)


def load_uri_prices():
    return read_with_times(URI_FILE, ["Interval Start"])


def export(prices, uri, folder):
    folder.mkdir(parents=True, exist_ok=True)
    months = export_months(uri, folder) + export_months(prices, folder)

    price_days = prices["Interval Start"].dt.strftime("%Y-%m-%d")
    index = {
        "zones": [zone_place(zone) for zone in CITIES],
        "months": months,
        "lastHour": hour_codes(prices["Interval Start"]).iloc[-1],
        "newest": priciest_hour(prices[price_days == price_days.iloc[-1]]),
        "uri": priciest_hour(uri),
        "jumps": [priciest_hour(prices[price_days == day]) for day in JUMP_DAYS],
    }
    save(index, folder / "index.json")
    save(texas_lines(), folder / "texas.json")
    print(f"Saved {len(months)} months to {folder}")


def export_months(prices, folder):
    """Write one file per month and return the months' names, like 2026-01."""
    month_names = prices["Interval Start"].dt.strftime("%Y-%m")

    for name, month in prices.groupby(month_names):
        real = month.pivot(index="Interval Start", columns="Location", values="SPP")
        guess = month.pivot(index="Interval Start", columns="Location", values="Simple Guess")
        save(
            {
                "hours": hour_codes(real.index.to_series()).tolist(),
                "real": {zone: numbers(real[zone]) for zone in CITIES},
                "guess": {zone: numbers(guess[zone]) for zone in CITIES},
            },
            folder / f"{name}.json",
        )

    return sorted(month_names.unique())


def hour_codes(times):
    """Write each hour as Texas clock time plus its UTC offset: 2026-01-26T07-06.

    The offset keeps the two 1 AMs apart on the fall day that repeats an hour.
    """
    return times.dt.strftime("%Y-%m-%dT%H%z").str[:-2]


def numbers(column):
    """JSON has no NaN, so a blank becomes null."""
    return [None if price != price else price for price in column.tolist()]


def priciest_hour(prices):
    row = prices.loc[prices["SPP"].idxmax()]
    return {"hour": hour_codes(prices["Interval Start"])[row.name], "price": row["SPP"]}


def zone_place(zone):
    city, latitude, longitude = CITIES[zone]
    x, y = map_point(longitude, latitude)
    return {"id": zone, "name": ZONE_NAMES[zone], "city": city, "x": x, "y": y}


def map_point(longitude, latitude):
    """Flatten a point on the globe. One unit is one degree of latitude, 69 miles.

    Degrees of longitude get narrower toward the North Pole. Multiplying by the
    cosine of the latitude shrinks them by the right amount.
    """
    x = (longitude - MIDDLE_LONGITUDE) * cos(radians(latitude))
    return round(x, 3), round(latitude - MIDDLE_LATITUDE, 3)


def texas_lines():
    outline = [ring for shape in texas_shapes(STATE_FILE) for ring in rings(shape)]

    # Neighboring counties share an edge, so keep each edge once. Skip the
    # edges that are part of the outline, which is drawn separately.
    seen = {edge for ring in outline for edge in edges(ring)}
    counties = []
    for shape in texas_shapes(COUNTY_FILE):
        for ring in rings(shape):
            for edge in edges(ring):
                if edge not in seen:
                    seen.add(edge)
                    counties.append([*edge[0], *edge[1]])

    return {"outline": outline, "counties": counties}


def texas_shapes(name):
    with shapefile.Reader(f"{MAP_DIR / name}.zip/{name}.shp") as reader:
        return [
            item.shape
            for item in reader.iterShapeRecords()
            if item.record["STATEFP"] == TEXAS_CODE
        ]


def rings(shape):
    """Split a shape into closed loops. Texas has one big loop plus its islands."""
    starts = [*shape.parts, len(shape.points)]
    return [
        [map_point(*point) for point in shape.points[start:end]]
        for start, end in zip(starts, starts[1:])
    ]


def edges(ring):
    """Each pair of neighboring points, in an order that doesn't depend on direction."""
    return [tuple(sorted(pair)) for pair in zip(ring, ring[1:]) if pair[0] != pair[1]]


def save(contents, path):
    path.write_text(json.dumps(contents, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
