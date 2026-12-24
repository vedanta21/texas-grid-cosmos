"""Put every forecast the site shows into one table, so anyone can check the record.

export_site_data.py saves it as site/data/polaris.csv, and the Bot tab links to it. There's
one row for each zone and hour:

  day, hour      the hour the price is for, in Texas time (0 is midnight to 1 AM)
  utc_offset     -6 in winter and -5 in summer; it keeps the fall's two 1 AMs apart
  zone           ERCOT's name for the zone, like LZ_WEST
  forecast       what Polaris said, in $/MWh
  likely_low, likely_high     the range that should hold the real price 8 times out of 10
  spike_chance   the chance that some hour of that day tops $100, from 0 to 1
  real_price     ERCOT's day-ahead price, blank until it's posted
  day_before, week_before     the two simple guesses: that hour's price 1 and 7 days earlier
  kind           live, if it was written down before the auction closed, or replay
  written_at     when a live forecast was written down
"""

import pandas as pd

from bot_report import add_simple_guesses
from simple_guess import load_zones_only


def make_spreadsheet(shown, chances, prices):
    """shown and chances come from choose_shown and choose_chances in export_bot_data.py."""
    real = load_zones_only(prices)[["Interval Start", "Location", "SPP"]]
    table = add_simple_guesses(shown.drop(columns="SPP", errors="ignore"), prices)
    table = table.merge(real, on=["Interval Start", "Location"], how="left")

    clock = table["Interval Start"].dt.tz_localize(None)
    by_day = chances.assign(Day=chances["Interval Start"].dt.tz_localize(None)).set_index(["Day", "Location"])["Chance"]
    chance = by_day.reindex(pd.MultiIndex.from_arrays([clock.dt.normalize(), table["Location"]]))

    offset = table["Interval Start"].map(lambda moment: int(moment.utcoffset().total_seconds() // 3600))
    result = pd.DataFrame({
        "day": clock.dt.strftime("%Y-%m-%d"),
        "hour": clock.dt.hour,
        "utc_offset": offset,
        "zone": table["Location"],
        "forecast": table["Forecast"].round(2),
        "likely_low": table["Low"].round(2),
        "likely_high": table["High"].round(2),
        "spike_chance": chance.round(3).to_numpy(),
        "real_price": table["SPP"].round(2),
        "day_before": table["Yesterday"].round(2),
        "week_before": table["Last Week"].round(2),
        "kind": table["Mode"],
        "written_at": table["Issued At"].map(lambda moment: "" if pd.isna(moment) else moment.isoformat()),
    })
    order = table.sort_values(["Interval Start", "Location"]).index
    return result.loc[order].reset_index(drop=True)
