"""Small helpers for writing the website's data files. JSON is plain text that a
web page can read."""

import json
from pathlib import Path

from prices import swapped_in

SITE_DATA = Path(__file__).parent / "site" / "data"

# Older versions of the site had more games, and these held their data. No page reads them now.
OLD_FILES = ["questions.json", "paper.json", "spread.json", "sealed.json"]


def hour_codes(times):
    """Write each hour as Texas clock time plus its UTC offset: 2026-01-26T07-06.

    The offset keeps the two 1 AMs apart on the fall day that repeats an hour.
    """
    return times.dt.strftime("%Y-%m-%dT%H%z").str[:-2]


def numbers(column):
    """Round to the cent. JSON has no NaN, so a blank becomes null."""
    return [None if price != price else round(price, 2) for price in column.tolist()]


def save(contents, path):
    """Write a JSON file in one piece, so nobody ever loads half of it."""
    with swapped_in(path) as fresh:
        fresh.write_text(json.dumps(contents, separators=(",", ":"), allow_nan=False))


def delete_old_files(folder):
    for name in OLD_FILES:
        (folder / name).unlink(missing_ok=True)
