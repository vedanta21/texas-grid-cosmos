"""Put the newest lines of the live record on GitHub. Only the daily job there does that.

A forecast counts once anyone can see it, so it has to be on GitHub before its auction closes.
If that doesn't work in time, the new lines are thrown away, and the day is missed.
"""

import os
import subprocess
import time

import history
import live_log
import live_record
from download_grid import GRID_FILE
from prices import texas_now

BRANCH = "main"
TRIES = 5
PAUSE_SECONDS = 5
LONGEST = 60  # seconds; git is stopped if it hangs for this long


class NotPublished(Exception):
    """The new lines aren't on GitHub, so they were thrown away."""


def record_files():
    record = [getattr(live_record, name) for name in live_log.FILE_OF.values()]
    return [str(path) for path in [*record, live_log.LOG_FILE, GRID_FILE] if path.exists()]


def git(*words, check=True):
    try:
        done = subprocess.run(["git", *words], cwd=live_log.LOG_FILE.parent, capture_output=True, text=True, timeout=LONGEST)
    except subprocess.TimeoutExpired:
        done = subprocess.CompletedProcess(words, 1, "", f"it took longer than {LONGEST} seconds")
    if check and done.returncode:
        raise RuntimeError(f"git {' '.join(words)} failed: {done.stderr.strip()}")
    return done


def pull():
    """Get what GitHub added to the record. Without it, a run by hand could write a day twice, or call it missed."""
    if git("remote", "get-url", "origin", check=False).returncode == 0:
        git("pull", "--ff-only", "origin", BRANCH)


def only_on_github():
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise SystemExit("Only the daily job on GitHub does this, because it can throw away unsaved changes.")


def push(message, before=None):
    """Commit the record's new lines and push them. Return False if there are none.

    before is the latest moment that a push may start. Nothing on GitHub is ever overwritten. If
    somebody else pushed first, this goes on top of theirs, unless they added to the record too:
    then these lines are thrown away.
    """
    only_on_github()
    git("add", "--", *record_files())
    if git("diff", "--cached", "--quiet", check=False).returncode == 0:
        print("There's nothing new to put on GitHub.")
        return False
    live_log.check(history.saved_prices())
    live_log.check_only_grew("HEAD")
    git("commit", "-m", message)
    problem = ""
    for attempt in range(TRIES):
        if attempt:
            time.sleep(PAUSE_SECONDS * attempt)
        if before is not None and texas_now() >= before:
            get_newest()
            raise NotPublished(f"This couldn't be put on GitHub by {before:%-I:%M %p}, so it doesn't count. {problem}".strip())
        done = git("push", "origin", f"HEAD:{BRANCH}", check=False)
        if done.returncode == 0:
            print(f"On GitHub since {texas_now():%-I:%M:%S %p}, Texas time: {message}")
            return True
        problem = f"GitHub said: {done.stderr.strip()}"
        print(f"The push didn't work. {problem}", flush=True)
        if git("pull", "--rebase", "origin", BRANCH, check=False).returncode and in_a_rebase():
            git("rebase", "--abort", check=False)
            get_newest()
            raise NotPublished("Another run added to the record first, so its lines count and these don't.")
    get_newest()
    raise NotPublished(f"GitHub didn't take the new lines after {TRIES} tries. {problem}")


def in_a_rebase():
    folder = live_log.LOG_FILE.parent
    return any((folder / git("rev-parse", "--git-path", name).stdout.strip()).exists() for name in ("rebase-merge", "rebase-apply"))


def get_newest():
    """Go back to exactly what's on GitHub, so nothing here says more than the public record does."""
    only_on_github()
    git("add", "--", *record_files())  # git only takes back what it knows about
    git("fetch", "origin", BRANCH, check=False)
    git("reset", "--hard", f"origin/{BRANCH}")
