"""Run the bot, then write everything the website needs as small JSON files.

Usage: .venv/bin/python export_site_data.py

This writes to site/data/:
  index.json      the zones, the months we have, and the days to jump to
  texas.json      the outline of Texas and its county lines
  2026-01.json    one file per month: every hour's real price and simple guess
  matches.json    the zones whose prices match most often, which Home joins with lines
  grid.json       ERCOT's own forecast of demand, wind and sun, for the newest day we have
  weather.json    the 11 places with weather forecasts, and which months have them
  weather-2026-01.json    one file per month: every hour's forecast at each place
Four other files write the rest: play_days.py the hidden days to trade, desk_days.py the ones
that the Desk replays, paper_trader.py the results of one simple idea, and export_bot_data.py the
bot's forecasts and the questions.
"""

from math import cos, radians

import pandas as pd
import shapefile

from bot import CHOOSING_START, walk_forward
from desk_days import export_desk
from desk_price import add_fair_price, load_rows
from download_grid import COLUMNS, check_day, load_grid
from download_texas_map import COUNTY_FILE, MAP_DIR, STATE_FILE
from export_bot_data import SCHEMA_VERSION, export_bot
from games import make_questions
from gap import forecast_gaps
from inputs import build_inputs, check_no_late_inputs
from live_record import load_chances, load_live, load_ranges
from matches import find_matches
from paper_trader import export_paper
from places import CITIES, WIND_AREAS, ZONE_NAMES
from play_days import export_play
from prices import TEXAS_TIME, URI_FILE, load_power, load_prices, load_realtime, load_weather, read_with_times
from ranges import add_ranges
from simple_guess import add_simple_guess
from site_files import SITE_DATA, hour_codes, numbers, save

# The days with a jump button. Uri lasted days, so its day is picked by price.
JUMP_DAYS = ["2024-01-16", "2024-05-08", "2026-01-26"]

# The middle of Texas, which becomes the middle of the scene.
MIDDLE_LONGITUDE = -100.08
MIDDLE_LATITUDE = 31.17

TEXAS_CODE = "48"  # the Census Bureau's number for Texas


def main():
    prices = load_prices()
    export(add_simple_guess(prices), add_simple_guess(load_uri_prices()), SITE_DATA)
    save({"schema_version": SCHEMA_VERSION, **find_matches(prices)}, SITE_DATA / "matches.json")
    save(newest_grid_day(load_grid()), SITE_DATA / "grid.json")

    # Uri's prices from 2021 stop here. The bot never sees them.
    weather = load_weather()
    export_weather(weather, SITE_DATA)
    inputs, known_at = build_inputs(prices, weather)
    check_no_late_inputs(inputs, known_at)
    last_day = inputs["Interval Start"].max().strftime("%Y-%m-%d")
    replays = walk_forward(inputs, CHOOSING_START, last_day)
    questions = make_questions(inputs, known_at, replays)
    live = load_live().merge(load_ranges(), on=["Interval Start", "Location"], how="left")
    gaps, real_time = forecast_gaps(inputs, known_at), load_realtime()
    days = export_play(prices, real_time, replays, gaps, SITE_DATA)
    desk_days = export_desk(add_fair_price(load_rows()), weather, load_power(), SITE_DATA)
    export_paper(prices, real_time, SITE_DATA)
    now = pd.Timestamp.now(tz=TEXAS_TIME)
    export_bot(add_ranges(replays), live, load_chances(), gaps, real_time, prices, questions, SITE_DATA, now)
    print(f"Saved the bot's forecasts, and {len(questions)} questions")
    print(f"Saved the hidden days: {desk_days} for the Desk, {days['play']} to play, {days['spread']} for the spread and {days['sealed']} sealed")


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


def newest_grid_day(grid):
    """ERCOT's demand, wind and solar forecasts for the last day saved, in megawatts."""
    if grid is None:
        return {"schema_version": SCHEMA_VERSION, "day": None}
    last_day = grid["Interval Start"].max().normalize()
    day = grid[grid["Interval Start"] >= last_day]
    check_day(day)
    return {
        "schema_version": SCHEMA_VERSION,
        "day": f"{last_day:%Y-%m-%d}",
        "published": day[[f"{kind} Published" for kind in COLUMNS]].max().max().isoformat(),
        "hours": hour_codes(day["Interval Start"]).tolist(),
        **{kind.lower(): day[kind].round().astype(int).tolist() for kind in COLUMNS},
    }


def export_weather(weather, folder):
    """Write the weather the map shows: the forecasts Polaris gets, made two days ahead."""
    places = [*CITIES.values(), *WIND_AREAS]
    table = weather.pivot(index="Interval Start", columns="Place")
    table = table[table.notna().any(axis=1)]  # the first weeks of 2024 have no forecasts
    # Sunshine is the average over the hour before its time, so the 7 AM hour gets 8 AM's.
    next_hour = table.index + pd.Timedelta(hours=1)
    shown = {
        "temperature": table["Temperature"],  # °F
        "sun": table["Sunshine"].reindex(next_hour).set_axis(table.index),  # watts per square meter
        "wind": table["Wind Speed"],  # mph
        "wind_from": table["Wind Direction"],  # degrees, where it blows from: 0 is north and 90 is east
    }
    hours = table.index.to_series()
    months = hours.dt.strftime("%Y-%m")
    for month, now in hours.groupby(months):
        forecasts = {name: [whole(rows.loc[now.index, place]) for place, _, _ in places] for name, rows in shown.items()}
        save({"schema_version": SCHEMA_VERSION, "hours": hour_codes(now).tolist(), **forecasts}, folder / f"weather-{month}.json")

    spots = [(place, *map_point(longitude, latitude)) for place, latitude, longitude in places]
    index = {"places": [{"name": place, "x": x, "y": y} for place, x, y in spots], "months": sorted(months.unique())}
    save({"schema_version": SCHEMA_VERSION, **index}, folder / "weather.json")


def whole(column):
    """Round to whole numbers. A blank becomes null."""
    return [None if value != value else round(value) for value in column.tolist()]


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


if __name__ == "__main__":
    main()
