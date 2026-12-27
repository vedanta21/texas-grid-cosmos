"""Make the land of the 3D miniature: fine real heights, the natural regions and a clean outline.

Usage: .venv/bin/python download_miniature.py

Two free sources, neither needs a key:
- Heights: the Terrain Tiles on Amazon's open data. For Texas they come mostly from the US
  Geological Survey. A tile is a picture whose colors are heights, one about every 0.7 miles.
- Regions: the Environmental Protection Agency's map of ecoregions, areas with the same kind of
  land and plants, like the Chihuahuan Deserts in the west and the South Central Plains (the Piney
  Woods) in the east.

Downloads are kept in data/miniature/, so running it again asks for nothing. It writes
frozen/site/miniature.json:
  x0, y0, step, columns, rows    the grid, in the map units of export_site_data.map_point
  heights    two characters for each place, row by row from the south, like land.json
  regions    one character for each place: its number in REGIONS, or W for water, or a blank
  outline    the edge of the slab. The bays along the coast are filled in, and are marked as water
"""

import io
import json
import zipfile
from math import cos, floor, log, pi, radians, sin, sqrt, tan

import contourpy
import numpy as np
import requests
import shapefile
from PIL import Image, ImageDraw

from export_site_data import MIDDLE_LATITUDE, MIDDLE_LONGITUDE
from history import FROZEN
from prices import DATA_DIR, swapped_in
from site_files import save

TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium"
ECOREGIONS = "https://dmap-prod-oms-edc.s3.us-east-1.amazonaws.com/ORD/Ecoregions/tx/tx_eco_l3.zip"
FOLDER = DATA_DIR / "miniature"
TEXAS_FILE = FROZEN / "site" / "texas.json"
MINIATURE_FILE = FROZEN / "site" / "miniature.json"

STEP = 0.02  # map units, about 1.4 miles
WEST, EAST, SOUTH, NORTH = -5.76, 5.86, -5.5, 5.5
ZOOM = 7  # of the tiles
TILE_SIZE = 256

# The order matters: a region's number is its place in this list.
REGIONS = [
    "Arizona/New Mexico Mountains", "Chihuahuan Deserts", "High Plains", "Southwestern Tablelands",
    "Central Great Plains", "Cross Timbers", "Edwards Plateau", "Southern Texas Plains",
    "Texas Blackland Prairies", "East Central Texas Plains", "Western Gulf Coastal Plain", "South Central Plains",
]
WATER = "W"
NOTHING = " "

# The outline is cleaned on a finer grid. Bays and inlets narrower than twice CLOSE are filled, and
# bends smaller than about SMOOTH disappear.
FINE = 0.01
CLOSE = 0.17
SMOOTH = 0.018
ISLAND = 0.03

FIRST_CODE = 35
LEVELS = 91
BLANK = "~~"


def main():
    ring = np.array(json.loads(TEXAS_FILE.read_text())["outline"][0])
    x = WEST + STEP * np.arange(round((EAST - WEST) / STEP) + 1)
    y = SOUTH + STEP * np.arange(round((NORTH - SOUTH) / STEP) + 1)
    outline, near, land = clean(ring, x, y)
    latitude, longitude = on_globe(*np.meshgrid(x, y))
    heights = heights_at(latitude, longitude)
    regions = regions_at(latitude, longitude, near)

    letters = np.where(near, regions, NOTHING)
    letters[near & ~land] = WATER
    packed = {
        "x0": WEST, "y0": SOUTH, "step": STEP, "columns": len(x), "rows": len(y),
        "heights": "".join(as_letters(height) if wanted else BLANK for height, wanted in zip(heights.flat, near.flat)),
        "regions": "".join(letters.flat),
        "outline": outline,
    }
    save(packed, MINIATURE_FILE)
    print(f"Saved {near.sum():,} heights and an outline of {len(outline):,} points to {MINIATURE_FILE}, {MINIATURE_FILE.stat().st_size / 1000:.0f} KB")


def fetch(address, name):
    """A file from the internet, or our own copy if we have one."""
    path = FOLDER / name
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        response = requests.get(address, timeout=60)
        response.raise_for_status()
        with swapped_in(path) as fresh:
            fresh.write_bytes(response.content)
    return path.read_bytes()


def on_globe(x, y):
    latitude = y + MIDDLE_LATITUDE
    return latitude, x / np.cos(np.radians(latitude)) + MIDDLE_LONGITUDE


# Heights


def heights_at(latitude, longitude):
    """Heights in meters. Each is the mean of 9 spots around the place, so no single rock decides it."""
    size = TILE_SIZE * 2**ZOOM
    across = (longitude + 180) / 360 * size
    down = (1 - np.arcsinh(np.tan(np.radians(latitude))) / pi) / 2 * size
    left, top = floor(across.min() / TILE_SIZE), floor(down.min() / TILE_SIZE)
    right, bottom = floor(across.max() / TILE_SIZE), floor(down.max() / TILE_SIZE)
    whole = np.block([[tile(column, row) for column in range(left, right + 1)] for row in range(top, bottom + 1)])
    apart = STEP * size / 360 / 3  # a third of a step, in pixels
    spots = [(i * apart, j * apart) for i in (-1, 0, 1) for j in (-1, 0, 1)]
    return np.mean([between(whole, across - left * TILE_SIZE + i, down - top * TILE_SIZE + j) for i, j in spots], axis=0)


def tile(column, row):
    picture = Image.open(io.BytesIO(fetch(f"{TILES}/{ZOOM}/{column}/{row}.png", f"{ZOOM}_{column}_{row}.png")))
    red, green, blue = np.moveaxis(np.asarray(picture.convert("RGB"), dtype=float), 2, 0)
    return red * 256 + green + blue / 256 - 32768


def between(grid, across, down):
    """The value between the four closest pixels. A pixel's own spot is its middle."""
    across, down = np.clip(across - 0.5, 0, grid.shape[1] - 1.001), np.clip(down - 0.5, 0, grid.shape[0] - 1.001)
    column, row = across.astype(int), down.astype(int)
    right, low = across - column, down - row
    top = grid[row, column] * (1 - right) + grid[row, column + 1] * right
    bottom = grid[row + 1, column] * (1 - right) + grid[row + 1, column + 1] * right
    return top * (1 - low) + bottom * low


def as_letters(height):
    first, second = divmod(max(0, round(height)), LEVELS)
    return chr(FIRST_CODE + first) + chr(FIRST_CODE + second)


# Regions


def regions_at(latitude, longitude, wanted):
    """The letter of the region at every place. Outside the map of regions, the closest one counts."""
    archive = fetch(ECOREGIONS, "tx_eco_l3.zip")
    folder = zipfile.ZipFile(io.BytesIO(archive))
    reader = shapefile.Reader(**{part: io.BytesIO(folder.read(f"tx_eco_l3.{part}")) for part in ("shp", "shx", "dbf")})
    x, y = albers(latitude, longitude)
    meters = 1000  # for each pixel of the picture that the regions are painted in
    west, north = x.min(), y.max()
    canvas = Image.new("L", (round((x.max() - west) / meters) + 1, round((north - y.min()) / meters) + 1), 255)
    pieces = []
    for item in reader.iterShapeRecords():
        number = REGIONS.index(item.record["US_L3NAME"])
        starts = [*item.shape.parts, len(item.shape.points)]
        for start, end in zip(starts, starts[1:]):
            points = np.array(item.shape.points[start:end])
            turn = np.sum(points[:-1, 0] * points[1:, 1] - points[1:, 0] * points[:-1, 1])
            if turn < 0:  # clockwise. The other way around it's a hole, and another region fills it
                pieces.append((-turn, number, [((px - west) / meters, (north - py) / meters) for px, py in points]))
    for _, number, points in sorted(pieces, key=lambda piece: -piece[0]):
        ImageDraw.Draw(canvas).polygon(points, fill=number)
    numbers = np.asarray(canvas)[np.rint((north - y) / meters).astype(int), np.rint((x - west) / meters).astype(int)]
    numbers = spread(numbers.astype(int), 255, wanted)
    return np.array([chr(ord("A") + number) for number in range(len(REGIONS))] + [NOTHING])[np.where(numbers == 255, len(REGIONS), numbers)]


def spread(numbers, empty, wanted):
    """Fill empty places from their neighbors, ring after ring, until every wanted one has a number."""
    numbers = numbers.copy()
    while (wanted & (numbers == empty)).any():
        before = numbers.copy()
        for down, across in [(0, 1), (0, -1), (1, 0), (-1, 0)]:
            neighbor = np.roll(before, (down, across), axis=(0, 1))
            numbers = np.where((numbers == empty) & (neighbor != empty), neighbor, numbers)
        if (numbers == before).all():
            raise RuntimeError("The map of regions is empty")
    return numbers


def albers(latitude, longitude):
    """The flat map that the EPA uses: Albers equal area with the numbers from its .prj file."""
    e2 = 0.00669438002290
    e = sqrt(e2)

    def q(phi):
        s = np.sin(phi)
        return (1 - e2) * (s / (1 - e2 * s**2) - np.log((1 - e * s) / (1 + e * s)) / (2 * e))

    def m(phi):
        return cos(phi) / sqrt(1 - e2 * sin(phi) ** 2)

    first, second, origin = radians(29.5), radians(45.5), radians(23)
    n = (m(first) ** 2 - m(second) ** 2) / (q(second) - q(first))
    c = m(first) ** 2 + n * q(first)
    rho = 6378137.0 * np.sqrt(c - n * q(np.radians(latitude))) / n
    rho0 = 6378137.0 * np.sqrt(c - n * q(origin)) / n
    theta = n * np.radians(longitude + 96)
    return rho * np.sin(theta), rho0 - rho * np.cos(theta)


# The outline


def clean(ring, x, y):
    """A smooth outline with the bays filled, which places are inside or just outside it, and which are real land."""
    room = 0.4
    columns, rows = round((EAST - WEST + 2 * room) / FINE), round((NORTH - SOUTH + 2 * room) / FINE)
    canvas = Image.new("L", (columns * 4, rows * 4))  # four times finer, for a smooth edge
    ImageDraw.Draw(canvas).polygon([((px - WEST + room) / FINE * 4, (py - SOUTH + room) / FINE * 4) for px, py in ring], fill=255)
    real = np.asarray(canvas.resize((columns, rows), Image.Resampling.BOX), dtype=float) / 255
    middle_x, middle_y = WEST - room + FINE * (np.arange(columns) + 0.5), SOUTH - room + FINE * (np.arange(rows) + 0.5)
    closed = 1 - grown(1 - grown(real, CLOSE), CLOSE)
    closed[~on_the_coast(*np.meshgrid(middle_x, middle_y))] = 0  # only bays, not the corners of the state
    smooth = spread_out(np.maximum(closed, real), SMOOTH)

    lines = contourpy.contour_generator(middle_x, middle_y, smooth).lines(0.5)
    outline = max(lines, key=len)
    across, down = np.meshgrid((x - middle_x[0]) / FINE, (y - middle_y[0]) / FINE)
    near = between(spread_out(smooth, 0.05), across + 0.5, down + 0.5) > 0.02  # a little past the edge too
    land = between(spread_out(real, 0.012), across + 0.5, down + 0.5) > 0.5
    # The barrier islands are thinner than a step of the grid, so keep a strip of land all along the coast
    strip = between(grown(1 - smooth, ISLAND), across + 0.5, down + 0.5) > 0.5
    return thinned(outline.round(3).tolist()), near, land | strip | ~on_the_coast(*np.meshgrid(x, y))


def on_the_coast(x, y):
    """The corner of the map with the Gulf of Mexico in it"""
    return (x > 2) & (y > -5.12) & (y < -0.95) & (y < 0.75 * x - 3.2)


def thinned(points, off=0.0025):
    """Leave out points that lie on a straight line between their neighbors, give or take off."""
    points = np.array(points)
    keep = np.zeros(len(points), dtype=bool)
    keep[[0, len(points) - 1]] = True
    waiting = [(0, len(points) // 2), (len(points) // 2, len(points) - 1)]
    keep[len(points) // 2] = True
    while waiting:
        start, end = waiting.pop()
        if end - start < 2:
            continue
        along = points[end] - points[start]
        far = np.abs(np.cross(np.append(along, 0), np.c_[points[start + 1 : end] - points[start], np.zeros(end - start - 1)])[:, 2]) / max(np.hypot(*along), 1e-9)
        most = int(far.argmax())
        if far[most] > off:
            keep[start + 1 + most] = True
            waiting += [(start, start + 1 + most), (start + 1 + most, end)]
    return points[keep].tolist()


def grown(shape, reach):
    """The shape and everything within reach of it."""
    away = np.hypot(*offsets(shape.shape)) * FINE
    return np.clip(mixed(shape, (away <= reach).astype(float)), 0, 1)


def spread_out(shape, width):
    weights = np.exp(-0.5 * (np.hypot(*offsets(shape.shape)) * FINE / width) ** 2)
    return mixed(shape, weights / weights.sum())


def offsets(size):
    """How far each cell is from the first one, when the picture wraps around."""
    return np.meshgrid(*[np.fft.fftfreq(count, 1 / count) for count in size], indexing="ij")


def mixed(shape, weights):
    return np.fft.irfft2(np.fft.rfft2(shape) * np.fft.rfft2(weights), shape.shape)


if __name__ == "__main__":
    main()
