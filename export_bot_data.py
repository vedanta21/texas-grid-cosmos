"""Write the bot's forecasts as JSON for the website.

export_site_data.py runs this. It writes to site/data/:
  bot.json           how the bot scored, and which months have forecasts
  bot-2026-01.json   one file per month: every forecast, its likely range, what pushed it,
                     and each day's chance of a price spike
  polaris.csv        every forecast next to its real price, for people to download

bot.json keeps two things apart. "test" is the 12-month replay, which freeze.py worked out
once. "live" is the record of the forecasts that were written down before their deadline.

Every file is checked first, and a mistake stops the export instead of reaching
the site. schema_version goes up whenever the shape of a file changes, so a page
can tell when it's looking at one it doesn't understand.
"""

import math
import os

import pandas as pd

import gap
import live_log
from bot import INPUT_GROUPS, TEST_END, TEST_START
from battery import HOURS_OF_STORAGE, KEPT, keep_whole_days, run_batteries
from bot_report import RIVALS, add_simple_guesses, grade, keep_shared_hours, worst_days
from live_record import deadline_for, load_ranges
from places import CITIES
from prices import TEXAS_TIME, save_table
from ranges import PROMISE, add_ranges, held
from realtime import grade_real_time
from score import mean_absolute_error
from score_report import mark_expensive
from site_files import hour_codes, numbers, save
from spikes import MARK, add_chances, add_simple_chances, dearest_hours, how_they_came_true, in_the_test, judge
from spreadsheet import make_spreadsheet

SCHEMA_VERSION = 12

# The winter storm in the test: 9 days that cost Polaris more than any others.
STORM = ("2026-01-23", "2026-01-31")
GROUPS = list(INPUT_GROUPS)
SCORE_NAMES = {"Hours": "hours", "Forecast": "bot", "Last Week": "last_week", "Yesterday": "yesterday"}


def choose_shown(replays, live):
    """Pick one forecast per hour to show: the live one wherever there is one.

    Replays start with the test, because the bot's settings were chosen on the days
    before it. Showing those would make the bot look better than it is.
    """
    replays = replays[replays["Interval Start"] >= pd.Timestamp(TEST_START, tz=TEXAS_TIME)]
    replays = replays.assign(**{"Mode": "replay", "Issued At": pd.NaT, "Range Issued At": pd.NaT})
    if len(live) == 0:
        return replays
    is_live = replays["Interval Start"].dt.normalize().isin(live["Interval Start"].dt.normalize())
    return pd.concat([replays[~is_live], live.assign(Mode="live")], ignore_index=True)


def choose_chances(replays, live, written):
    """Pick each day's chance of a price spike: the one written down live, or a replay's."""
    return add_written(add_chances(dearest_hours(replays)), live, written)


def add_written(chances, live, written):
    """Swap in the live days' chances. A day whose chance wasn't written down in time doesn't get one later."""
    chances = chances.assign(**{"Chance Issued At": pd.NaT})
    if len(live) == 0:
        return chances
    chances = chances[~chances["Interval Start"].isin(live["Interval Start"].dt.normalize())]
    return pd.concat([chances, written], ignore_index=True) if len(written) else chances


def month_files(shown, chances, prices):
    """Return {month: contents}, with every list lined up with "hours"."""
    chances = chances.dropna(subset="Chance")
    chances_of = dict(iter(chances.groupby(chances["Interval Start"].dt.strftime("%Y-%m-%d"))))
    shown = add_simple_guesses(shown.drop(columns=["SPP"], errors="ignore"), prices)
    shown = shown.sort_values(["Interval Start", "Location"], ignore_index=True)
    months = {}
    for month, rows in shown.groupby(shown["Interval Start"].dt.strftime("%Y-%m")):
        hours = pd.DatetimeIndex(rows["Interval Start"].unique())
        days = {}
        for day, group in rows.groupby(rows["Interval Start"].dt.strftime("%Y-%m-%d")):
            if len(group[["Mode", "Issued At", "Range Issued At"]].drop_duplicates()) != 1:
                raise ValueError(f"{day} mixes forecasts that were made at different times.")
            made = group.iloc[0]
            days[day] = {
                "mode": made["Mode"],
                "issued_at": None if pd.isna(made["Issued At"]) else made["Issued At"].isoformat(),
                "range_issued_at": None if pd.isna(made["Range Issued At"]) else made["Range Issued At"].isoformat(),
                **spike_chances(chances_of.get(day)),
            }
        zones = {}
        for zone in CITIES:
            lined_up = rows[rows["Location"] == zone].set_index("Interval Start").reindex(hours)
            zones[zone] = {
                "forecast": numbers(lined_up["Forecast"]),
                "low": numbers(lined_up["Low"]),
                "high": numbers(lined_up["High"]),
                "yesterday": numbers(lined_up["Yesterday"]),
                "typical": numbers(lined_up["Typical"]),
                "effects": {group: numbers(lined_up[group]) for group in GROUPS},
            }
        months[month] = {
            "schema_version": SCHEMA_VERSION,
            "month": month,
            "days": days,
            "hours": hour_codes(hours.to_series()).tolist(),
            "zones": zones,
        }
        check_month(months[month])
    return months


def spike_chances(today):
    """One day's chance of a price spike in each zone, and when it was written down if it's live."""
    if today is None:
        return {"chances": None, "chances_issued_at": None}
    issued = today["Chance Issued At"].iloc[0]
    return {
        "chances": {zone: round(chance, 3) for zone, chance in zip(today["Location"], today["Chance"])},
        "chances_issued_at": None if pd.isna(issued) else issued.isoformat(),
    }


ISSUE_TIMES = ("issued_at", "range_issued_at", "chances_issued_at")


def check_month(contents):
    """Stop with an error if a month's file breaks any rule the site relies on."""
    month, hours = contents["month"], contents["hours"]

    def problem(text):
        raise ValueError(f"bot-{month}.json: {text}")

    if contents["schema_version"] != SCHEMA_VERSION:
        problem("wrong schema_version")
    if len(set(hours)) != len(hours):
        problem("the same hour appears twice")
    if {hour[:10] for hour in hours} != set(contents["days"]):
        problem("the days and the hours don't match")
    if not all(hour.startswith(month) for hour in hours):
        problem("an hour is from another month")
    if month < TEST_START[:7]:
        problem("this is from before the bot's test")

    for day, about in contents["days"].items():
        if about["mode"] == "replay":
            if any(about[name] is not None for name in ISSUE_TIMES):
                problem(f"{day} is a replay, so it can't have an issue time")
        elif about["mode"] == "live":
            if about["issued_at"] is None:
                problem(f"{day} is live, so it needs an issue time")
            issued = [pd.Timestamp(about[name]) for name in ISSUE_TIMES if about[name] is not None]
            if max(issued) >= deadline_for(pd.Timestamp(day, tz=TEXAS_TIME)):
                problem(f"the live forecast for {day} was made after its deadline")
            if (about["chances"] is None) != (about["chances_issued_at"] is None):
                problem(f"{day} is live, so its chances need an issue time")
        else:
            problem(f"{day} has an unknown mode, {about['mode']}")
        if about["chances"] is not None:
            if set(about["chances"]) != set(CITIES):
                problem(f"{day} needs a chance for every zone")
            if not all(0 < chance < 1 for chance in about["chances"].values()):
                problem(f"{day} has a chance that isn't between 0 and 1")

    if set(contents["zones"]) != set(CITIES):
        problem("a zone is missing")
    for zone, lists in contents["zones"].items():
        flat = {name: values for name, values in lists.items() if name != "effects"} | lists["effects"]
        for name, values in flat.items():
            if len(values) != len(hours):
                problem(f"{zone} {name} has {len(values)} numbers for {len(hours)} hours")
            if not all(value is None or math.isfinite(value) for value in values):
                problem(f"{zone} {name} has a number that isn't finite")
        for i, forecast in enumerate(lists["forecast"]):
            low, high = lists["low"][i], lists["high"][i]
            about = contents["days"][hours[i][:10]]
            if (low is None) != (high is None) or (low is not None and (forecast is None or not low <= forecast <= high)):
                problem(f"{zone} {hours[i]}: the forecast {forecast} doesn't fit its range, {low} to {high}")
            if low is not None and about["mode"] == "live" and about["range_issued_at"] is None:
                problem(f"{zone} {hours[i]}: a live range needs an issue time")
            if forecast is None:
                continue
            total = lists["typical"][i] + sum(lists["effects"][group][i] for group in GROUPS)
            if abs(total - forecast) > 0.05:  # each of the 8 numbers is rounded to a cent
                problem(f"{zone} {hours[i]}: the effects don't add up to the forecast")


def scores(table):
    """Average misses with short names, ready for JSON."""
    result = grade(table.reset_index(drop=True)).rename(columns=SCORE_NAMES)
    return {
        name.split()[0].lower(): {key: int(value) if key == "hours" else round(value, 2) for key, value in row.items()}
        for name, row in result.iterrows()
    }


def share(part):
    """A share between 0 and 1, exact enough that rounding it for the page is the only rounding.

    Rounding twice can go wrong: 53.497% becomes 53.5%, and then 54%.
    """
    return round(float(part), 6)


BATTERY_NAMES = {
    "SPP": "perfect",
    "Forecast": "bot",
    "Yesterday": "yesterday",
    "Last Week": "last_week",
    "Typical": "typical",
}


def battery_money(test):
    """The dollars a battery makes in a year when it goes by each forecast. See battery.py."""
    made = run_batteries(keep_whole_days(test)).rename(columns=BATTERY_NAMES)
    zones = made.groupby("Location")[list(BATTERY_NAMES.values())].sum()

    def whole_dollars(row):
        return {name: round(amount) for name, amount in row.items()}

    return {
        "days": int(made["Day"].nunique()),
        "hours": HOURS_OF_STORAGE,
        "kept": KEPT,
        "made": whole_dollars(zones.mean()),  # in the average zone
        "zones": {zone: whole_dollars(row) for zone, row in zones.iterrows()},
    }


def range_record(test, around_yesterday):
    """How often the likely ranges held in the test, and how wide the typical one was.

    around_yesterday has the same hours, with ranges built around yesterday's price.
    """
    expensive = mark_expensive(test)
    month = test["Interval Start"].dt.strftime("%Y-%m")

    def judge(table):
        return {
            "held": share(held(table).mean()),
            "typical_width": round(float((table["High"] - table["Low"]).median()), 2),
        }

    return {
        "promised": PROMISE,
        "all": judge(test),
        "normal": judge(test[~expensive]),
        "expensive": judge(test[expensive]),
        "yesterday": judge(around_yesterday),
        "months": {name: judge(rows) for name, rows in test.groupby(month)},
    }


def spike_record(replays, prices):
    """How often the chances of a price spike came true in the test, next to two simple guesses."""
    days = in_the_test(add_simple_chances(add_chances(dearest_hours(replays)), prices)).reset_index(drop=True)
    if days.isna().any(axis=None):
        raise ValueError("Every day of the test needs a chance, a real price and both simple guesses.")
    names = {"bot": "Chance", "yesterday": "Like Yesterday", "how_often": "How Often"}
    return {
        "mark": MARK,
        "days": len(days),
        "happened": share((days["Real"] > MARK).mean()),
        "brier": {name: round(judge(days, column), 3) for name, column in names.items()},
        "groups": [
            {"days": int(group["Days"]), "said": share(group["Said"]), "happened": share(group["Happened"])}
            for _, group in how_they_came_true(days).iterrows()
        ],
    }


def gap_record(gaps, prices):
    """How well the gap between West Texas and Houston was forecast in the test, and what a usual day looks like."""
    test = gap.in_the_test(gaps)
    usual = gap.middle_day(test)
    names = {"bot": "Forecast", "yesterday": "Yesterday", "last_week": "Last Week"}
    paid = gap.in_the_test(prices).groupby("Location")["SPP"].mean()
    return {
        "hours": len(test),
        "small": gap.SMALL_GAP,
        "average": {"west": round(paid[gap.WEST], 2), "houston": round(paid[gap.HOUSTON], 2)},
        "miss": {name: round(mean_absolute_error(test["Real"], test[column]), 2) for name, column in names.items()},
        "right_side": {name: share(gap.right_side(test["Real"], test[column])) for name, column in names.items()},
        "real": numbers(usual["Real"]),
        "forecast": numbers(usual["Forecast"]),
    }


def calm_and_extreme(test):
    """The average misses on days with a price spike in the zone, and on the calm rest."""
    day = [test["Interval Start"].dt.normalize(), test["Location"]]
    spike = test.groupby(day)["SPP"].transform("max") > MARK
    return {
        name: {"zone_days": rows.groupby(day).ngroups, **scores(rows)["all"]}
        for name, rows in {"calm": test[~spike], "extreme": test[spike]}.items()
    }


def daily_misses(table):
    """Each day's average misses, with a column for Polaris and for each simple guess."""
    days = table.groupby(table["Interval Start"].dt.strftime("%Y-%m-%d"))
    return pd.DataFrame({day: grade(rows.reset_index(drop=True)).loc["All hours", RIVALS] for day, rows in days}).T


def days_won(misses):
    """On how many days Polaris missed by less than each simple guess did."""
    better = {name: int((misses["Forecast"] < misses[guess]).sum()) for guess, name in SCORE_NAMES.items() if guess in RIVALS[1:]}
    return {"days": len(misses), **better}


def results_of_test(replays, gaps, real_time, prices):
    """What the site says about the 12-month test. freeze.py saves it, and it stays the same after that."""
    graded = keep_shared_hours(add_simple_guesses(replays, prices))
    in_test = graded["Interval Start"].dt.strftime("%Y-%m-%d").between(TEST_START, TEST_END)
    test = graded[in_test].reset_index(drop=True)
    around_yesterday = add_ranges(graded, "Yesterday")[in_test].reset_index(drop=True)
    month = test["Interval Start"].dt.strftime("%Y-%m")
    worst, misses = worst_days(test, 10), daily_misses(test)
    storm = misses.loc[STORM[0] : STORM[1], "Forecast"].sum() / misses["Forecast"].sum()
    return {
        "first": TEST_START,
        "last": TEST_END,
        "average_price": round(float(test["SPP"].mean()), 2),
        "scores": scores(test),
        **calm_and_extreme(test),
        "won": days_won(misses),
        "middle_day_miss": round(float(misses["Forecast"].median()), 2),
        "storm": {"first": STORM[0], "last": STORM[1], "share": share(storm)},
        "range": range_record(test, around_yesterday),
        "spike": spike_record(replays, prices),
        "gap": gap_record(gaps, prices),
        "real_time": grade_real_time(test, real_time),
        "battery": battery_money(test),
        "zones": {zone: scores(rows)["all"] for zone, rows in test.groupby("Location")},
        "months": {name: scores(rows)["all"] for name, rows in test.groupby(month)},
        "worst": [
            {
                "hour": hour,
                "zone": row["Location"],
                "forecast": round(row["Forecast"], 2),
                "real": round(row["SPP"], 2),
                "day_miss": round(row["Average Miss"], 2),
                "yesterday": round(misses.at[hour[:10], "Yesterday"], 2),
                "last_week": round(misses.at[hour[:10], "Last Week"], 2),
            }
            for hour, (_, row) in zip(hour_codes(worst["Interval Start"]), worst.iterrows())
        ],
    }


def live_summary(live, prices, now):
    """What the site says about the live record. No replay ever counts here."""
    log, days = live_log.load_log(), live_log.day_by_day(now)
    record = {
        "days": [day["day"] for day in days if day["status"] != "missed"],
        "missed": [day["day"] for day in days if day["status"] == "missed"],
        "scores": None, "won": None, "range": None, "log": days, "newest": None,
        "fingerprint": log["Fingerprint"].iloc[-1] if len(log) else None,
    }
    if len(live) == 0:
        return record
    rows = live_log.with_real_prices(live, prices)
    day = rows["Interval Start"].dt.strftime("%Y-%m-%d")
    finished = rows[day.isin([entry["day"] for entry in days if entry["status"] == "graded"])].reset_index(drop=True)
    if len(finished):
        record["scores"], record["won"] = scores(finished)["all"], days_won(daily_misses(finished))
        with_range = finished[finished["Low"].notna()]
        if len(with_range):
            record["range"] = {"held": int(held(with_range).sum()), "prices": len(with_range)}

    newest = next(entry for entry in reversed(days) if entry["status"] != "missed")
    hourly = rows[day == newest["day"]].groupby("Interval Start")[["Forecast", "SPP"]].mean()
    record["newest"] = {
        **{name: newest[name] for name in ("day", "issued_at", "average")},
        "hours": hour_codes(hourly.index.to_series()).tolist(),
        "forecast": numbers(hourly["Forecast"]),
        "real": None if hourly["SPP"].isna().any() else numbers(hourly["SPP"]),
    }
    return record


def export_bot(replays, chances, test, live, live_chances, prices, folder, now):
    """replays and chances are the test year's, and test is how it went. freeze.py saved all three."""
    ranges = load_ranges()
    ranged = live.merge(ranges, on=["Interval Start", "Location"], how="left") if len(live) else live
    shown = choose_shown(replays, ranged)
    chances = add_written(chances, live, live_chances)
    months = month_files(shown, chances, prices)
    for month, contents in months.items():
        save(contents, folder / f"bot-{month}.json")
    table = make_spreadsheet(shown, chances, prices)
    save_table(table, folder / "polaris.csv")
    made_on_github = os.environ.get("GITHUB_REPOSITORY")
    record = {
        "schema_version": SCHEMA_VERSION,
        "updated": now.floor("s").isoformat(),
        "repo": f"https://github.com/{made_on_github}" if made_on_github else None,
        "months": sorted(months),
        "first": min(months[min(months)]["days"]),
        "last": max(months[max(months)]["days"]),
        "test": test,
        "live": live_summary(live, prices, now),
        "download": {"rows": len(table), "megabytes": round((folder / "polaris.csv").stat().st_size / 1e6, 1)},
    }
    save(record, folder / "bot.json")  # last, because start_site.py goes by its date
