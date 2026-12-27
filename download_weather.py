"""Download past weather forecasts, as they looked two days ahead.

Usage: .venv/bin/python download_weather.py

The data comes from Open-Meteo's previous runs API (free for non-commercial use,
CC BY 4.0). If a download fails, the script stops with the real error. Finished
quarters are kept, so running it again picks up where it stopped.

add_new_days() is the quick way for a file that's only a few days old. It asks for all
the places in one request.
"""

import time

import pandas as pd
import requests

from inputs import forecast_known_at
from places import CITIES, WIND_AREAS
from prices import DATA_DIR, FIRST_YEAR, TEXAS_TIME, WEATHER_FILE, load_weather, save_table, texas_now

API = "https://previous-runs-api.open-meteo.com/v1/forecast"
MODEL = "gfs_seamless"  # the US weather service's forecast

# Only previous_day2: the value forecast 48 hours before the hour it describes.
# previous_day1 can include forecasts made after the 10 AM deadline.
VARIABLES = {
    "temperature_2m_previous_day2": "Temperature",  # °F, 2 meters up
    "wind_speed_80m_previous_day2": "Wind Speed",  # mph, 80 meters up
    "shortwave_radiation_previous_day2": "Sunshine",  # watts per square meter, over the hour before
    "wind_direction_80m_previous_day2": "Wind Direction",  # degrees, where it blows from (only the map uses it)
}

PARTS_DIR = DATA_DIR / "weather_parts"
SETTLED = pd.DateOffset(days=7)  # the last forecasts of a quarter could come late, so give them a week
PAUSE_SECONDS = 1  # the service refuses requests that come too fast
WAIT_SECONDS = 60
MAX_TRIES = 8
# How long to wait for a connection, and then for the answer. It usually takes a second or two,
# but on GitHub's computers some connections never get anywhere, and a new one does.
STUCK_SECONDS = (10, 30)


def ask(latitude, longitude, first_day, last_day):
    """Ask the service until it answers, and return the answer. Times are asked for in UTC."""
    settings = {
        "latitude": latitude,
        "longitude": longitude,
        "hourly": ",".join(VARIABLES),
        "models": MODEL,
        "start_date": f"{first_day:%Y-%m-%d}",
        "end_date": f"{last_day:%Y-%m-%d}",
        "timezone": "GMT",
        "temperature_unit": "fahrenheit",
        "wind_speed_unit": "mph",
    }
    for attempt in range(1, MAX_TRIES + 1):
        wait = PAUSE_SECONDS * attempt
        try:
            response = requests.get(API, params=settings, timeout=STUCK_SECONDS)
        except (requests.ConnectionError, requests.Timeout) as error:
            problem = error
        else:
            if response.ok:
                return response.json()
            problem = RuntimeError(f"Open-Meteo error {response.status_code}: {response.text.strip()}")
            # 429 means "too many requests". It counts them by the minute, the hour and the day, and only
            # the minute is worth waiting for. From 500 up, something broke on their side.
            used_up = "Hourly" in response.text or "Daily" in response.text
            if used_up or (response.status_code != 429 and response.status_code < 500):
                raise problem
            if response.status_code == 429:
                wait = WAIT_SECONDS
        if attempt == MAX_TRIES:
            raise problem
        print(f"  No answer yet: {problem} Trying again in {wait}s", flush=True)
        time.sleep(wait)


def as_table(answer):
    """Turn the service's answer for one place into a table with a row per hour."""
    hourly = pd.DataFrame(answer["hourly"]).rename(columns=VARIABLES)
    hourly.insert(0, "Interval Start", pd.to_datetime(hourly.pop("time"), utc=True))
    return hourly


def download_part(latitude, longitude, first_day, last_day):
    """Download one place for a few months."""
    return as_table(ask(latitude, longitude, first_day, last_day))


def add_new_days():
    """Add only the hours that the saved file is missing, through the end of tomorrow. They all come in one request."""
    weather, now = load_weather(), texas_now()
    hours = pd.date_range(weather["Interval Start"].max(), now.normalize() + pd.DateOffset(days=2), freq="h", inclusive="neither")
    hours = hours[forecast_known_at(hours) <= now]  # see download_places
    if len(hours) == 0:
        print("The weather forecasts are up to date")
        return
    names, latitudes, longitudes = zip(*CITIES.values(), *WIND_AREAS)
    first, last = hours[0].tz_convert("UTC"), hours[-1].tz_convert("UTC")
    answers = ask(",".join(map(str, latitudes)), ",".join(map(str, longitudes)), first, last)
    if len(answers) != len(names):
        raise RuntimeError(f"Open-Meteo sent {len(answers)} places, not {len(names)}")
    new = pd.concat([as_table(answer).assign(Place=name) for name, answer in zip(names, answers)])
    new = new[new["Interval Start"].isin(hours)]
    new["Interval Start"] = new["Interval Start"].dt.tz_convert(TEXAS_TIME)
    save_table(pd.concat([weather, new]).sort_values(["Interval Start", "Place"]), WEATHER_FILE)
    print(f"Added the weather forecasts from {hours[0]:%Y-%m-%d %H:%M} to {hours[-1]:%Y-%m-%d %H:%M}, {len(new):,} rows")


def find_gaps(weather):
    """List every run of blank hours: the place, what is blank, and from when to when."""
    gaps = []
    for place, rows in weather.groupby("Place"):
        rows = rows.sort_values("Interval Start")
        for column in VARIABLES.values():
            blank = rows[column].isna()
            # The number goes up each time we switch between blank and filled in,
            # so every unbroken run of blanks gets a number of its own.
            run = (blank != blank.shift()).cumsum()
            for _, hours in rows[blank].groupby(run[blank])["Interval Start"]:
                gaps.append((column, hours.min(), hours.max(), len(hours), place))
    return pd.DataFrame(gaps, columns=["Column", "From", "To", "Hours", "Place"])


def download_places(places, clock, folder, now=None):
    """Download every place's forecasts, from FIRST_YEAR through tomorrow on this clock.

    Return them, and the hours there should be. Finished quarters are kept in folder.
    """
    start = pd.Timestamp(f"{FIRST_YEAR}-01-01", tz=clock)
    now = now or pd.Timestamp.now(tz=clock)
    end = now.normalize() + pd.DateOffset(days=2)  # through tomorrow, which the bot forecasts next
    expected = pd.date_range(start, end, freq="h", inclusive="left")
    # Before the 48-hour-old forecast for an hour is out, the service quietly gives
    # an older one. The bot never learned from those, so leave such hours out.
    expected = expected[forecast_known_at(expected) <= now]

    # Texas is behind UTC, so its last evening falls on the next UTC day.
    last_day = end.tz_convert("UTC").tz_localize(None).normalize()
    quarters = pd.date_range(f"{FIRST_YEAR}-01-01", last_day, freq="QS")

    folder.mkdir(parents=True, exist_ok=True)
    parts = []
    for place, latitude, longitude in places:
        for first in quarters:
            last = min(first + pd.DateOffset(months=3, days=-1), last_day)
            path = folder / f"{MODEL}_{place}_{first:%Y-%m-%d}.csv"
            part = pd.read_csv(path, parse_dates=["Interval Start"]) if path.exists() else None
            # Files saved before we asked for a new column don't have it.
            if part is None or not set(VARIABLES.values()) <= set(part):
                part = download_part(latitude, longitude, first, last)
                time.sleep(PAUSE_SECONDS)
                # The current quarter is still growing, so don't keep it.
                if last + SETTLED < last_day:
                    save_table(part, path)
            parts.append(part.assign(Place=place))
        print(f"{place} done", flush=True)

    weather = pd.concat(parts, ignore_index=True)
    weather["Interval Start"] = weather["Interval Start"].dt.tz_convert(clock)
    weather = weather[weather["Interval Start"].isin(expected)]
    weather = weather.sort_values(["Interval Start", "Place"])
    return weather[["Interval Start", "Place", *VARIABLES.values()]], expected


def save_weather(weather, expected, path):
    """Save the forecasts, then say what's missing, doubled or blank."""
    save_table(weather, path)
    print(f"Saved {len(weather):,} rows to {path}")

    places = weather["Place"].nunique()
    print(f"\nHours expected: {len(expected):,} x {places} places")
    print(f"Hours missing:  {len(expected) * places - len(weather)}")
    print(f"Duplicates:     {weather.duplicated(['Interval Start', 'Place']).sum()}")

    print("\nGaps, where the service has the hour but no forecast for it")
    gaps = find_gaps(weather)
    for (column, first, last, hours), group in gaps.groupby(["Column", "From", "To", "Hours"]):
        print(f"  {column}: {first:%Y-%m-%d %H:%M} to {last:%Y-%m-%d %H:%M}, "
              f"{hours} hours, {len(group)} places")
    if gaps.empty:
        print("  none")


def main():
    weather, expected = download_places([*CITIES.values(), *WIND_AREAS], TEXAS_TIME, PARTS_DIR)
    save_weather(weather, expected, WEATHER_FILE)


if __name__ == "__main__":
    main()
