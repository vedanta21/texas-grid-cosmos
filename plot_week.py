"""Plot one week of hourly prices for the Houston and West Texas load zones.

Usage: .venv/bin/python plot_week.py 2025-08-04
"""

import sys
from pathlib import Path

import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import pandas as pd

from prices import TEXAS_TIME, load_prices

PLOTS_DIR = Path(__file__).parent / "plots"
ZONES = {
    "LZ_HOUSTON": ("Houston", "#257de0"),
    "LZ_WEST": ("West Texas", "#f47230"),
}


def main():
    first_day = sys.argv[1] if len(sys.argv) > 1 else "2025-08-04"
    start = pd.Timestamp(first_day, tz=TEXAS_TIME)
    end = start + pd.DateOffset(days=7)

    prices = load_prices(start.year)
    week = prices[(prices["Interval Start"] >= start) & (prices["Interval Start"] < end)]

    fig, ax = plt.subplots(figsize=(11, 5))
    for zone, (label, color) in ZONES.items():
        rows = week[week["Location"] == zone]
        # Each price holds for a whole hour, so draw steps, not slopes.
        ax.step(rows["Interval Start"], rows["SPP"], where="post",
                label=label, color=color, linewidth=2)

    last_day = end - pd.DateOffset(days=1)
    ax.set_title(f"Day-ahead power prices, {start:%b %-d} to {last_day:%b %-d, %Y}",
                 loc="left", fontsize=13)
    ax.set_ylabel("Price ($ per megawatt-hour)")
    ax.set_xlim(start, end)
    ax.xaxis.set_major_locator(mdates.DayLocator(tz=TEXAS_TIME))
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%a %b %-d", tz=TEXAS_TIME))
    ax.grid(color="#e6e6e6", linewidth=1)
    ax.set_axisbelow(True)
    ax.spines[["top", "right"]].set_visible(False)
    ax.legend(frameon=False, loc="upper left", ncols=2)

    PLOTS_DIR.mkdir(exist_ok=True)
    path = PLOTS_DIR / f"houston_west_{first_day}.png"
    fig.savefig(path, dpi=150, bbox_inches="tight")
    print(f"Saved {len(week[week['Location'].isin(ZONES)])} prices to {path}")


if __name__ == "__main__":
    main()
