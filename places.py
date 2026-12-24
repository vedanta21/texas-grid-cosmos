"""The load zones, and the places we get weather forecasts for."""

from typing import NamedTuple

# The names people know the zones by.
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

# One city for each load zone. A zone covers a wide area, so this is a stand-in.
CITIES = {
    "LZ_AEN": ("Austin", 30.267, -97.743),
    "LZ_CPS": ("San Antonio", 29.424, -98.494),
    "LZ_HOUSTON": ("Houston", 29.760, -95.370),
    "LZ_LCRA": ("San Marcos", 29.883, -97.941),
    "LZ_NORTH": ("Dallas", 32.777, -96.797),
    "LZ_RAYBN": ("Greenville", 33.138, -96.111),
    "LZ_SOUTH": ("Corpus Christi", 27.801, -97.396),
    "LZ_WEST": ("Midland", 31.997, -102.078),
}

# Where to look for sunshine. There are solar farms in both halves of the state.
SUN_PLACES = {
    "west": ["Midland", "McCamey", "Sweetwater"],
    "east": ["Dallas", "Greenville", "Austin", "San Marcos", "San Antonio", "Houston", "Corpus Christi"],
}

# Areas in and around West Texas with many wind farms.
WIND_AREAS = [
    ("Sweetwater", 32.471, -100.406),
    ("McCamey", 31.136, -102.224),
    ("Panhandle", 35.346, -101.380),
]


class Market(NamedTuple):
    """The places the bot looks at. Trying it in another market takes another one of these."""

    name: str
    zones: dict  # the city that stands in for each price zone
    cities: list  # every city that counts in the market's average temperature
    wind_areas: list
    sun_places: dict


TEXAS = Market("texas", CITIES, [*CITIES.values()], WIND_AREAS, SUN_PLACES)
