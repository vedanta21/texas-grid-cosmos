"""The clock that keeps the daily job on time. It runs on GitHub every half hour.

Usage: python3 clock.py          an alarm that rings
       python3 clock.py backup   a run on GitHub's own schedule, or one started by hand

.github/workflows/clock.yml does this.

GitHub can start a job on a schedule, but it often does so hours late, and the forecast has only
4 hours. What GitHub does do on time is hold a job back for a set number of minutes. So this sets
its own alarms. Each run starts the run that comes an hour later, and there are always two of
them waiting, half an hour apart. If one gets lost, the other one replaces it. If both do, the
next run on GitHub's own schedule sets them again. However wrong GitHub's list of alarms may be,
there's a limit to how many are set, so they can't multiply.

Each time it rings, it looks at what's due, and starts the daily job only if something is:

  forecast   between 6 and 10 AM in Texas, until the next day's forecast is written down
  missed     an auction closed with no forecast, and that isn't written down yet
  prices     ERCOT should have posted the next day's prices, and we don't have them yet. After two
             days, that alone isn't a reason anymore, but each daily job still looks for them
  site       the public site doesn't show the newest line of the record

It uses nothing but Python itself, so there's nothing to install first.
"""

import csv
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from time import sleep
from zoneinfo import ZoneInfo

TEXAS = ZoneInfo("America/Chicago")
LOG_FILE = Path(__file__).parent / "live_log.csv"
READY, DEADLINE = time(6), time(10)  # the day before; daily.py works out the exact minute it can start
PRICES_OUT = time(12, 35)  # ERCOT usually posts the next day's prices at 12:33 PM
WHOLE = {"forecast", "ranges", "chances"}  # a forecast with all its parts

# The alarms, by the name of their environment on GitHub, with how many minutes each one waits.
ALARMS = {"one-hour": 60, "half-hour": 30}
LONGEST_WAIT = timedelta(minutes=70)  # an alarm that's older than this is stuck, so it doesn't count
MOST_RUNS = 12  # of the clock in that time. Usually there are about 4, so more means that something's wrong
TRIES = 6
PAUSE_SECONDS = 5


# --- What's due ---


def read_log(path=LOG_FILE):
    """The kinds of lines each day has, and the newest line's fingerprint."""
    days, newest = {}, None
    with open(path, newline="") as file:
        for line in csv.DictReader(file):
            days.setdefault(line["Day"], set()).add(line["What"])
            newest = line["Fingerprint"]
    return days, newest


def what_is_due(now, days, newest, shown):
    """now is the time in Texas, and shown is the fingerprint that the public site has."""
    clock, tomorrow = now.time(), now.date() + timedelta(days=1)
    has = lambda day: days.get(day.isoformat(), set())
    due = []
    if READY <= clock < DEADLINE and not WHOLE <= has(tomorrow):
        due.append("forecast")
    closed = tomorrow if clock >= DEADLINE else now.date()  # the newest day whose auction is over
    first = min(datetime.fromisoformat(day).date() for day in days)
    since_the_first = [first + timedelta(days=i) for i in range((closed - first).days + 1)]
    if any(not has(day) & {"forecast", "missed"} for day in since_the_first):
        due.append("missed")
    posted, yesterday = tomorrow if clock >= PRICES_OUT else now.date(), now.date() - timedelta(days=1)
    if any("prices" not in has(day) for day in since_the_first if yesterday <= day <= posted):
        due.append("prices")
    if shown != newest:
        due.append("site")
    return due


def shown_by(site):
    """The newest fingerprint on the public site, or None if the site can't be read."""
    try:
        # The number after the question mark is always new, so nobody answers with an old copy.
        with urllib.request.urlopen(f"{site}data/bot.json?{datetime.now().timestamp():.0f}", timeout=20) as answer:
            return json.load(answer)["live"]["fingerprint"]
    except Exception as error:
        print(f"The public site couldn't be read. {type(error).__name__}: {error}")
        return None


# --- Talking to GitHub ---


def github(path, contents=None):
    """Ask GitHub something, or tell it something. It's tried again a few times if that fails."""
    request = urllib.request.Request(
        f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/{path}",
        data=json.dumps(contents).encode() if contents else None,
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json"},
    )
    for attempt in range(1, TRIES + 1):
        try:
            with urllib.request.urlopen(request, timeout=20) as answer:
                return json.loads(answer.read() or "{}")
        except Exception as error:
            if attempt == TRIES:
                raise
            print(f"GitHub didn't answer. {type(error).__name__}: {error} Trying again.", flush=True)
            sleep(PAUSE_SECONDS * attempt)


def start(workflow, **inputs):
    github(f"actions/workflows/{workflow}/dispatches", {"ref": "main", "inputs": inputs})


def alarms_to_set(now, backup):
    """How many alarms are missing. There should always be two, and normally one is waiting, because this run was the other."""
    try:
        runs = github("actions/workflows/clock.yml/runs?per_page=100")["workflow_runs"]
        if not runs:
            raise ValueError("GitHub's list of runs is empty, but this run should be on it")
        recent = [run for run in runs if now - datetime.fromisoformat(run["created_at"]) < LONGEST_WAIT]
    except Exception as error:
        # An alarm replaces itself, so there are never more of them than before.
        print(f"Couldn't count the alarms, so {'set none' if backup else 'set one'}. {type(error).__name__}: {error}")
        return 0 if backup else 1
    if len(recent) > MOST_RUNS:
        print(f"The clock ran {len(recent)} times in {LONGEST_WAIT.seconds // 60} minutes, which is too often, so no alarm was set.")
        return 0
    return max(2 - sum(run["status"] == "waiting" for run in recent), 0)


def set_alarms(now, backup):
    for name in list(ALARMS)[: alarms_to_set(now, backup)]:
        # Without its timer, an alarm would ring at once and set the next, thousands of times a day.
        rules = github(f"environments/{urllib.parse.quote(name)}")["protection_rules"]
        if ALARMS[name] not in [rule.get("wait_timer") for rule in rules]:
            raise SystemExit(f'The environment "{name}" has no timer of {ALARMS[name]} minutes, so no alarm was set.')
        start("clock.yml", wait=name)
        print(f"Set an alarm: {name}")


def main(backup=False):
    problem = None
    try:
        set_alarms(datetime.now(timezone.utc), backup)
    except (Exception, SystemExit) as error:  # what's due now still matters
        problem = error
    owner, name = os.environ["GITHUB_REPOSITORY"].split("/")
    now = datetime.now(TEXAS)
    due = what_is_due(now, *read_log(), shown_by(f"https://{owner}.github.io/{name}/".lower()))
    print(f"It's {now:%A, %B %d, %-I:%M %p} in Texas. Due now: {', '.join(due) or 'nothing'}")
    if due:
        start("daily.yml")
        print("Started the daily job")
    if problem:
        raise problem


if __name__ == "__main__":
    main(backup=sys.argv[1:] == ["backup"])
