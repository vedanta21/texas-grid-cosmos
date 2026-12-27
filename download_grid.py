"""Save ERCOT's own forecasts of demand, wind power and solar power for each day.

Usage: .venv/bin/python download_grid.py

ERCOT publishes a new set every hour and takes each one down after a week. (Its archive
has older ones, but needs an account.) This keeps one set per day, so they can become
model inputs once there's enough history. The file is part of the repo, because nobody can
download those days again.

It's always the newest set published by 6 AM Texas time the day before. That's when the
bot can first run, and it's 4 hours before the deadline, so these are numbers the bot
would really have had. The file also says when each forecast was published.

If a day goes wrong, the script says why, saves the others, and then stops with the real error.
"""

import pandas as pd
from gridstatus import NoDataFoundException
from gridstatus.ercot import ERCOTSevenDayLoadForecastReport

from download_prices import connect
from live_record import hours_in
from prices import DATA_DIR, TEXAS_TIME, read_with_times, save_table

GRID_FILE = DATA_DIR.parent / "grid_forecasts.csv"
READY_HOUR = 6
DAYS_KEPT = 7  # how long ERCOT leaves a forecast up

# ERCOT's column names, and ours. All numbers are in megawatts. The first in each group
# is all of Texas, and the others are areas that add up to it.
#
# For wind and solar, ERCOT forecasts what every turbine and panel could make, before any
# are switched off. STWPF and STPPF are its middle forecasts. We leave out its cautious
# ones, and the plans the owners send in.
COLUMNS = {
    "Demand": {
        "System Total": "Demand",
        "Coast": "Demand Coast",
        "East": "Demand East",
        "Far West": "Demand Far West",
        "North": "Demand North",
        "North Central": "Demand North Central",
        "South Central": "Demand South Central",
        "Southern": "Demand Southern",
        "West": "Demand West",
    },
    "Wind": {
        "STWPF SYSTEM WIDE": "Wind",
        "STWPF PANHANDLE": "Wind Panhandle",
        "STWPF COASTAL": "Wind Coastal",
        "STWPF SOUTH": "Wind South",
        "STWPF WEST": "Wind West",
        "STWPF NORTH": "Wind North",
    },
    "Solar": {
        "STPPF SYSTEM WIDE": "Solar",
        "STPPF CenterWest": "Solar Center West",
        "STPPF NorthWest": "Solar Northwest",
        "STPPF FarWest": "Solar Far West",
        "STPPF FarEast": "Solar Far East",
        "STPPF SouthEast": "Solar Southeast",
        "STPPF CenterEast": "Solar Center East",
    },
}


def load_grid():
    """Every day saved so far, or None if there are none yet."""
    if not GRID_FILE.exists():
        return None
    return read_with_times(GRID_FILE, ["Interval Start", *(f"{kind} Published" for kind in COLUMNS)])


def ready_at(day):
    """6 AM Texas time on the day before."""
    return (day - pd.DateOffset(days=1)).replace(hour=READY_HOUR)


def days_to_save(now, saved):
    """The days whose forecasts are out and still up, without the ones we already have."""
    today = now.normalize()
    tomorrow = today + pd.DateOffset(days=1)
    first = today - pd.DateOffset(days=DAYS_KEPT - 1)
    days = pd.date_range(first, tomorrow if now >= ready_at(tomorrow) else today, freq="D")
    return days if saved is None else days[~days.isin(saved["Interval Start"])]


def download(ercot, kind, start, end):
    """One kind of forecast: every hourly report published between two times."""
    if kind == "Demand":
        by_area = ERCOTSevenDayLoadForecastReport.BY_WEATHER_ZONE
        return ercot.get_load_forecast(date=start, end=end, forecast_type=by_area, error="raise")
    if kind == "Wind":
        return ercot.get_wind_actual_and_forecast_by_geographical_region_hourly(date=start, end=end, error="raise")
    return ercot.get_solar_actual_and_forecast_by_geographical_region_hourly(date=start, end=end, error="raise")


def read_day(ercot, day):
    """One row for each hour of the day, with all three forecasts and when each was published."""
    ready = ready_at(day)
    table = pd.DataFrame({"Interval Start": hours_in(day)})
    for kind, columns in COLUMNS.items():
        # They come out hourly, so looking back 2 hours still finds one if the last is late.
        reports = download(ercot, kind, ready - pd.Timedelta(hours=2), ready)
        published = reports["Publish Time"][reports["Publish Time"] <= ready].max()
        report = reports[reports["Publish Time"] == published]
        report = report[["Interval Start", *columns]].rename(columns=columns)
        table = table.merge(report, on="Interval Start", how="left", validate="one_to_one")
        table[f"{kind} Published"] = published
    check_day(table)
    return table


def check_day(table):
    """Refuse a day with anything missing, or whose areas don't add up to all of Texas."""
    name = f"{table['Interval Start'].iloc[0]:%Y-%m-%d}"
    blank = table.columns[table.isna().any()]
    if len(blank):
        raise ValueError(f"ERCOT's forecast for {name} has blanks in: {', '.join(blank)}")
    for columns in COLUMNS.values():
        texas, *areas = columns.values()
        gap = (table[areas].sum(axis=1) - table[texas]).abs().max()
        if gap > 1:
            raise ValueError(f"For {name}, the areas under {texas} are {gap:,.0f} MW away from all of Texas")


def main(now=None):
    saved = load_grid()
    days = days_to_save(now or pd.Timestamp.now(tz=TEXAS_TIME), saved)
    ercot = connect() if len(days) else None
    problems = []
    for day in days:
        try:
            table = read_day(ercot, day)
        except NoDataFoundException as error:
            print(f"Left out {day:%Y-%m-%d}, because ERCOT has no report for it: {error}")
            continue
        except Exception as error:  # ERCOT takes the other days down too, so don't let this one hold them back
            print(f"Couldn't save {day:%Y-%m-%d}. {type(error).__name__}: {error}")
            problems.append(error)
            continue
        saved = pd.concat([saved, table]).sort_values("Interval Start")
        save_table(saved, GRID_FILE)  # after every day, so an error later on can't lose this one
        print(f"Saved ERCOT's demand, wind and solar forecasts for {day:%Y-%m-%d}")
    if saved is not None:
        print(f"{GRID_FILE.name} has {saved['Interval Start'].dt.normalize().nunique()} days")
    if problems:
        raise problems[0]


if __name__ == "__main__":
    main()
