"""Check the finished site before it goes online. Any problem stops it, and the last good one stays up.

Usage: .venv/bin/python check_site.py

It looks at the files the way a browser will: every file that the page asks for has to be there,
every number in its place, and the live record has to say what the log says.
"""

import json
import math
import re

import pandas as pd

import history
import live_log
from export_bot_data import SCHEMA_VERSION, check_month
from places import CITIES
from prices import texas_now
from site_files import SITE_DATA

SITE = SITE_DATA.parent


def problem(text):
    raise SystemExit(f"The site isn't ready: {text}")


def load(name):
    path = SITE_DATA / name
    if not path.exists():
        problem(f"data/{name} is missing")
    return json.loads(path.read_text(), parse_constant=lambda word: problem(f"data/{name} has a number that isn't one: {word}"))


def check_links():
    """Every file that a page, a style sheet or a script asks for is there, and inside the site's folder."""
    found = set()
    for path in [*SITE.glob("*.html"), *SITE.rglob("*.css"), *SITE.rglob("*.js")]:
        if "vendor" in path.parts:
            continue
        text, patterns = path.read_text(), {
            ".html": [r'(?:src|href)="([^"#]+)"', r'"(\./[^"]+)"'],
            ".css": [r'url\(["\']?([^"\')]+)["\']?\)', r'@import "([^"]+)"'],
            ".js": [r'(?:from|import)\s*\(?\s*["\'](\.{1,2}/[^"\']+)["\']', r'new URL\(\s*["\']([^"\']+)["\']\s*,\s*import\.meta\.url'],
        }[path.suffix]
        for link in (link for pattern in patterns for link in re.findall(pattern, text)):
            if re.match(r"[a-z]+:|//|#", link):
                continue  # another website, a picture written into the page, or a part of the same page
            target = (path.parent / link.split("?")[0]).resolve()
            if link.startswith("/") or not target.is_relative_to(SITE.resolve()):
                problem(f"{path.relative_to(SITE)} asks for {link}, which only works on this computer")
            if not target.exists():
                problem(f"{path.relative_to(SITE)} asks for {link}, and it isn't there")
            found.add(target)
    return len(found)


def check_prices():
    """Every month of prices is there, whole, and up to date."""
    index = load("index.json")
    for month in index["months"]:
        prices = load(f"{month}.json")
        for name in ("real", "guess"):
            for zone in CITIES:
                values = prices[name][zone]
                if len(values) != len(prices["hours"]):
                    problem(f"{month}.json has {len(values)} prices for {len(prices['hours'])} hours of {zone}")
                if name == "real" and not all(value is not None and math.isfinite(value) for value in values):
                    problem(f"{month}.json has a blank price for {zone}")
    behind = (texas_now().tz_localize(None) - pd.Timestamp(index["lastHour"][:10])).days
    if behind > 1:
        print(f"Careful: the newest prices are {behind} days old.")
    return len(index["months"])


def check_weather():
    index = load("weather.json")
    for month in index["months"]:
        weather = load(f"weather-{month}.json")
        for name in ("temperature", "sun", "wind", "wind_from"):
            if [len(place) for place in weather[name]] != [len(weather["hours"])] * len(index["places"]):
                problem(f"weather-{month}.json doesn't have {name} for every place and hour")


def check_bot():
    """The test is exactly what freeze.py saved, and the live record is what the log says."""
    bot, frozen = load("bot.json"), json.loads((history.FROZEN / "test.json").read_text())
    if {"schema_version": bot["schema_version"], **bot["test"]} != frozen:
        problem("the test's results aren't the ones in frozen/test.json")
    days = {}
    for month in bot["months"]:
        contents = load(f"bot-{month}.json")
        check_month(contents)
        days |= {day: about["mode"] for day, about in contents["days"].items()}

    log = live_log.check(history.saved_prices())
    live = bot["live"]
    if live["fingerprint"] != log["Fingerprint"].iloc[-1]:
        problem("bot.json doesn't have the log's newest line")
    said = {"forecast": live["days"], "missed": live["missed"], "graded": [day["day"] for day in live["log"] if day["status"] == "graded"]}
    for what, shown in said.items():
        if sorted(shown) != sorted(log.loc[log["What"] == what, "Day"]):
            problem(f"the site and the log don't agree on which days are in the record as {what}")
    if sorted(day for day, mode in days.items() if mode == "live") != sorted(live["days"]):
        problem("a live day's forecast is missing from its month's file")
    if set(live["missed"]) & set(days):
        problem("a missed day has a forecast")
    return live


def check_games():
    if not load("play.json")["days"]:
        problem("Make a Market has no days")
    count = load("desk/index.json")["days"]
    there = {path.name for path in (SITE_DATA / "desk").glob("*.json")} - {"index.json"}
    if there != {f"{number}.json" for number in range(1, count + 1)}:
        problem(f"the Desk should have {count} days, and it has {len(there)}")


def check_versions():
    """The pages refuse files of a version they don't know, so the two have to change together."""
    known = re.search(r"KNOWN_VERSION = (\d+)", (SITE / "js" / "data.js").read_text())
    for path in SITE_DATA.rglob("*.json"):
        version = json.loads(path.read_text()).get("schema_version", SCHEMA_VERSION)
        if not int(known.group(1)) == version == SCHEMA_VERSION:
            problem(f"{path.name} is version {version}, the code makes {SCHEMA_VERSION} and the pages know {known.group(1)}")


def main():
    files = check_links()
    check_versions()
    months = check_prices()
    check_weather()
    check_games()
    live = check_bot()
    print(f"The site is ready: {files} linked files, {months} months of prices, live days: {len(live['days'])}, missed: {len(live['missed'])}")


if __name__ == "__main__":
    main()
