"""Write the battery game's hidden days into frozen/site/days.

Usage: .venv/bin/python game_days.py   (needs every download, so it only runs by hand)

Every day comes from the practice year and gets one zone, the same as in the other games. A day
that lacks a price, a forecast or a reading is left out. Nothing is ever filled in. The files
are numbered in a shuffled order, so a number says nothing about the date. GAME.md says what's
in them. When each part became known:

  prices    the real price of each 15 minutes, when they end
  auction   the day-ahead prices, about 1:30 PM the day before
  polaris   Polaris's forecast of those, made with what was known by 10 AM the day before
  expected  power.py's forecast of demand, wind and solar power, by 7 AM the day before
  grid      what really happened. ERCOT shows it live, and these are the final figures
  usual     the same hour on average over 30 days, ending two days before this one. Power needed goes
            by the clock, as people do. Sun and wind go by the sun, or they'd seem to jump when clocks change
  kinds     from the weather forecasts, two days old, so choosing by kind gives nothing away

The year after the practice year stays sealed. It's dropped as soon as a file is read.
"""

import json
from datetime import timezone

import numpy as np
import pandas as pd

import my_strategy
import strategies
from battery_rules import play
from bot import FORECASTS_FILE, TEST_START
from desk_days import NEWEST, by_name, cents, expected_facts, load_expected, usual_before, whole
from export_bot_data import SCHEMA_VERSION
from history import FROZEN
from known import PastDay, left_over
from places import CITIES, WIND_AREAS
from play_days import PRACTICE, SEED, hours_in, zone_of
from prices import TEXAS_TIME, load_power, load_prices, load_quarters, load_weather, read_with_times
from simple_guess import load_zones_only
from site_files import save

DAYS_DIR = FROZEN / "site" / "days"

FIRST_DAY, LAST_DAY = PRACTICE
# The days the game teaches with. They're never picked as hidden days.
LESSONS = {"guided": "2025-04-21", "sunny": "2025-09-04", "calm": "2025-11-07", "winter": "2025-01-21", "replay": "2025-05-06"}
KINDS = ["calm", "heat", "freeze", "windy"]
HEAT, FREEZE = 95, 32  # °F, the average of the 8 cities
CALM, WINDY = 12, 24  # mph, the average of the 3 wind areas over the day

# Who made the moves called "strategy". Put "my_strategy" here to use that one instead.
STRATEGY = "starter"
DECIDERS = {"starter": strategies.starter, "my_strategy": my_strategy.decide}

# The year that `same` plans on.
YEAR_BEFORE = ("2023-12-24", "2024-12-23")

USUAL_NEWEST = NEWEST["grid"]  # real figures only come out the next morning
MIDDAY = 12
MORNING = range(5, 10)  # the hours when people get up and the sun does too
CLEAR = 3_000  # megawatts. A smaller change than this isn't worth calling a cause


# --- The prices ---


def before(table, end):
    """Only the rows before this day starts. This is how the sealed year is kept out."""
    return table[table["Interval Start"] < pd.Timestamp(end, tz=TEXAS_TIME)]


def load_market(end=TEST_START):
    """The 15-minute prices, the day-ahead prices and Polaris's forecasts of every zone, before `end`."""
    quarters = before(load_quarters(), end)
    auction = load_zones_only(before(load_prices(), end))
    said = before(read_with_times(FORECASTS_FILE, ["Interval Start"]), end)
    return quarters[quarters["Location"].isin(CITIES)], auction, said


def by_day(table, column):
    """{(day, zone): the day's values in time order}, for one column of a table."""
    table = table.sort_values("Interval Start")
    day = table["Interval Start"].dt.strftime("%Y-%m-%d")
    return {key: rows.tolist() for key, rows in table[column].groupby([day, table["Location"]])}


def whole_prices(quarters, auction, said):
    """Every zone's day that has all its real and day-ahead prices, in cents, oldest first.

    Polaris's forecast is added where all of it is there.
    """
    real, ahead, polaris = by_day(quarters, "Real Time"), by_day(auction, "SPP"), by_day(said, "Forecast")
    hours = {day: hours_in(pd.Timestamp(day)) for day in {day for day, _ in real}}

    def all_there(values, length):
        return values is not None and len(values) == length and not any(pd.isna(value) for value in values)

    days = {}
    for key in sorted(real):
        day, zone = key
        if not (all_there(real[key], 4 * hours[day]) and all_there(ahead.get(key), hours[day])):
            continue
        entry = {"day": day, "zone": zone, "prices": cents(real[key]), "auction": cents(ahead[key])}
        if hours[day] != 24:
            start = pd.Timestamp(day, tz=TEXAS_TIME)  # a clock change: 2 AM is missing, or 1 AM happens twice
            entry["clock"] = pd.date_range(start, periods=hours[day], freq="h").hour.tolist()
        if all_there(polaris.get(key), hours[day]):
            entry["polaris"] = cents(polaris[key])
        days[key] = entry
    return days


def pasts(days):
    """A function that gives a day's `past`: that zone's whole days before it, oldest first."""
    zones = {}
    for (day, zone), entry in sorted(days.items()):
        names, earlier = zones.setdefault(zone, ([], []))
        names.append(day)
        earlier.append(PastDay(entry["prices"], entry["auction"]))

    def past(entry):
        names, earlier = zones[entry["zone"]]
        return earlier[: np.searchsorted(names, entry["day"])]

    return past


def same_plans(quarters):
    """The plan of `same` for each zone: the best one for the average day of the year before."""
    first, last = YEAR_BEFORE
    start = quarters["Interval Start"]
    year = quarters[start.dt.strftime("%Y-%m-%d").between(first, last)]
    averages = year.groupby(["Location", year["Interval Start"].dt.hour])["Real Time"].mean()
    plans = {}
    for zone, hourly in averages.groupby(level="Location"):
        if len(hourly) != 24:
            raise ValueError(f"{zone}: the year before the practice year doesn't have every hour.")
        plans[zone] = strategies.same_plan(cents(hourly))
    return plans


# --- What kind of day it was ---


def day_kinds(weather):
    """{day: its kinds}, from the weather forecasts. A day with a blank in them isn't there."""
    table = weather.pivot(index="Interval Start", columns="Place")
    temperature = table["Temperature"][[city for city, _, _ in CITIES.values()]].mean(axis=1, skipna=False)
    wind = table["Wind Speed"][[name for name, _, _ in WIND_AREAS]].mean(axis=1, skipna=False)
    found = {}
    for day, hours in pd.DataFrame({"temperature": temperature, "wind": wind}).groupby(table.index.strftime("%Y-%m-%d")):
        if len(hours) != hours_in(pd.Timestamp(day)) or hours.isna().any(axis=None):
            continue
        average_wind = hours["wind"].mean()
        fits = {
            "calm": average_wind <= CALM, "heat": hours["temperature"].max() >= HEAT,
            "freeze": hours["temperature"].min() <= FREEZE, "windy": average_wind >= WINDY,
        }
        found[day] = [kind for kind in KINDS if fits[kind]]
    return found


# --- One sentence on the price ---


def clock_name(hour):
    return {0: "midnight", MIDDAY: "noon"}.get(hour, f"{hour % 12 or 12} {'AM' if hour < 12 else 'PM'}")


def gigawatts(megawatts):
    return round(megawatts / 1000)


def reason_for(entry):
    """One sentence on what drove the dearest hour, from the figures alone, or that they show no clear cause.

    What's left over after wind and sun is what other power plants have to make. Unless that
    was in the top quarter of the day's hours, these figures don't explain the price. If it
    was, the sentence says how far the sun had gone, which happens every day, and then what
    was different about this one: whatever was furthest from the usual for that hour.
    """
    clock = entry.get("clock", list(range(24)))
    prices, grid, usual = entry["prices"], entry["grid"], entry["usual"]
    peak = max(range(len(clock)), key=lambda hour: sum(prices[4 * hour : 4 * hour + 4]))
    left, hour = left_over(grid), clock[peak]
    when = clock_name(hour)
    unclear = f"The most expensive hour began at {when}, and power needed, wind and sun show no clear cause."
    if sum(other > left[peak] for other in left) >= len(left) / 4:
        return unclear

    noon = clock.index(MIDDAY)
    demand, wind, solar = (grid[name][peak] for name in ("demand", "wind", "solar"))
    needing = f"Texas needing {gigawatts(demand)} GW"
    faded = grid["solar"][noon] - solar
    dark = solar < 0.05 * grid["solar"][noon]

    sun = None  # in the night, no sun is no news
    if faded >= CLEAR and hour > MIDDAY:
        gone = gigawatts(solar * 10) == 0  # less than a twentieth of a gigawatt
        sun = "the sun gone" if gone else "hardly any sun left" if dark else "solar power fading"
    elif faded >= CLEAR and hour in MORNING:
        sun = "hardly any sun yet" if dark else "the sun still low"

    # Each is how many megawatts it added to what was left over, and the words for it.
    unusual = [
        (demand - usual["demand"][peak], lambda more: f"{needing}, {more} more than usual for that hour"),
        (usual["wind"][peak] - wind, lambda less: f"only {gigawatts(wind)} GW of wind, {less} less than usual for that hour"),
        (usual["solar"][peak] - solar, lambda less: f"only {gigawatts(solar)} GW of solar, {less} less than usual for that hour"),
    ]
    most, words = max(unusual, key=lambda cause: cause[0])
    if most >= CLEAR:
        # Clouds are the news on a day short of sun, not the time of day.
        causes = [sun] if sun and most != unusual[2][0] else []
        causes.append(words(gigawatts(most)))
    elif sun:
        causes = [f"{sun} while Texas still needed {gigawatts(demand)} GW"]
    else:  # nothing was unusual and it isn't the sun, so see what changed since noon
        since_noon = [
            (grid["wind"][noon] - wind, f"the wind down from {gigawatts(grid['wind'][noon])} GW at noon to {gigawatts(wind)}"),
            (demand - grid["demand"][noon], f"{needing}, {gigawatts(demand - grid['demand'][noon])} more than at noon"),
        ]
        most, words = max(since_noon)
        if hour <= MIDDAY or most < CLEAR:
            return unclear
        causes = [words]
    return f"The most expensive hour began at {when}, with {' and '.join(causes)}, so other plants had to make {gigawatts(left[peak])} GW."


# --- The files ---


def midnight(day):
    """Midnight in Texas, in seconds since 1970."""
    return int(pd.Timestamp(day, tz=TEXAS_TIME).timestamp())


def usual_at(hourly, day, hours, by_sun):
    """The usual for each of the day's hours. by_sun ignores any clock change in the 30 days before."""
    if by_sun:
        # The time difference to UTC at noon, for the whole month before as well
        fixed = timezone(hours[MIDDAY].utcoffset())
        hourly, hours = hourly.tz_convert(fixed), hours.tz_convert(fixed)
    return usual_before(hourly, day, USUAL_NEWEST).reindex(hours.hour)


def make_days(days, grid, expected, weather, plans, decide):
    """Every day of the practice year that has everything, in order, without its file's number."""
    kinds, past = day_kinds(weather), pasts(days)
    grid = by_name(grid)
    expected = expected_facts(expected)
    found = []
    for name in pd.date_range(FIRST_DAY, LAST_DAY):
        day = f"{name:%Y-%m-%d}"
        mine = days.get((day, zone_of(name, list(CITIES))))
        if mine is None or "polaris" not in mine or day not in kinds:
            continue
        hours = pd.date_range(name.tz_localize(TEXAS_TIME), periods=hours_in(name), freq="h")
        clock = hours.hour.tolist()
        now = {part: {what: hourly.reindex(hours) for what, hourly in columns.items()} for part, columns in {"grid": grid, "expected": expected}.items()}
        usual = {what: usual_at(hourly, name, hours, by_sun=what != "demand") for what, hourly in grid.items()}
        if any(column.isna().any() for columns in [*now.values(), usual] for column in columns.values()):
            continue
        entry = {"day": day, "zone": mine["zone"], "starts": midnight(day)}
        if "clock" in mine:
            entry["clock"] = mine["clock"]
        entry |= {"kinds": kinds[day], "prices": mine["prices"], "auction": mine["auction"], "polaris": mine["polaris"]}
        entry |= {part: {what: whole(column) for what, column in columns.items()} for part, columns in {**now, "usual": usual}.items()}
        found.append(entry)

    # The rivals plan all the days at once, which is much faster.
    for entry, moves in zip(found, strategies.rival_moves(found, plans)):
        mine = days[entry["day"], entry["zone"]]
        moves["strategy"] = strategies.run_strategy(decide, entry, past(entry))
        entry["moves"] = {name: moves[name] for name in ("polaris", "auction", "same", "strategy", "best")}
        entry["profits"] = {name: play(made, entry["prices"]).profit for name, made in entry["moves"].items()}
        entry["reason"] = reason_for(entry)
    return found


def check_days(days):
    """Stop with an error if a day breaks a rule the game relies on."""
    names = [entry["day"] for entry in days]
    if names != sorted(set(names)) or names[0] < FIRST_DAY or names[-1] > LAST_DAY:
        raise ValueError("The game's days are out of order, or outside the practice year.")
    for entry in days:
        def problem(text):
            raise ValueError(f"{entry['day']}: {text}")

        hours = hours_in(pd.Timestamp(entry["day"]))
        if len(entry.get("clock", range(24))) != hours or ("clock" in entry) != (hours != 24):
            problem("its clock doesn't fit the day")
        lists = {"prices": (entry["prices"], 4 * hours), "auction": (entry["auction"], hours), "polaris": (entry["polaris"], hours)}
        lists |= {f"{part} {what}": (entry[part][what], hours) for part in ("grid", "expected", "usual") for what in ("demand", "wind", "solar")}
        for name, (values, length) in lists.items():
            if len(values) != length or not all(isinstance(value, int) for value in values):
                problem(f"{name} should have {length} whole numbers")
        for name, moves in entry["moves"].items():
            if len(moves) != 4 * hours or play(moves, entry["prices"]).profit != entry["profits"][name]:
                problem(f"the moves of {name} don't fit its profit")
        if entry["profits"]["best"] < max(entry["profits"].values()):
            problem("somebody earned more than perfect foresight")


def write_days(days, folder, strategy):
    """Write 1.json, 2.json and so on in a shuffled order, and index.json."""
    lessons, kinds, hidden = {}, {kind: [] for kind in KINDS}, []
    lesson_of = {day: lesson for lesson, day in LESSONS.items()}
    missing = set(lesson_of) - {entry["day"] for entry in days}
    if missing:
        raise ValueError(f"These lesson days lack something: {sorted(missing)}")
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.json"):
        old.unlink()
    for number, i in enumerate(np.random.default_rng(SEED).permutation(len(days)), start=1):
        entry = days[i]
        save({"schema_version": SCHEMA_VERSION, **entry}, folder / f"{number}.json")
        if entry["day"] in lesson_of:
            lessons[lesson_of[entry["day"]]] = number
            continue
        if "clock" in entry:
            continue  # the hours along the bottom would give these two dates away
        hidden.append(number)
        for kind in entry["kinds"]:
            kinds[kind].append(number)
    index = {"days": len(days), "hidden": hidden, "kinds": kinds, "lessons": {name: lessons[name] for name in LESSONS}, "strategy": strategy}
    save({"schema_version": SCHEMA_VERSION, **index}, folder / "index.json")


def load_days(folder=DAYS_DIR):
    """The saved days, in the order of their numbers."""
    count = json.loads((folder / "index.json").read_text())["days"]
    return [json.loads((folder / f"{number}.json").read_text()) for number in range(1, count + 1)]


def build():
    """Every game day, from the downloads."""
    quarters, auction, said = load_market()
    days = whole_prices(quarters, auction, said)
    weather = before(load_weather(), TEST_START)
    grid, expected = before(load_power(), TEST_START), before(load_expected(), TEST_START)
    return make_days(days, grid, expected, weather, same_plans(quarters), DECIDERS[STRATEGY])


def main():
    days = build()
    check_days(days)
    write_days(days, DAYS_DIR, STRATEGY)
    counts = ", ".join(f"{sum(kind in entry['kinds'] for entry in days)} {kind}" for kind in KINDS)
    unclear = sum("no clear cause" in entry["reason"] for entry in days)
    print(f"Saved {len(days)} of the practice year's {len(pd.date_range(FIRST_DAY, LAST_DAY))} days: {counts}")
    print(f"No clear cause on {unclear / len(days):.0%} of them")


if __name__ == "__main__":
    main()
