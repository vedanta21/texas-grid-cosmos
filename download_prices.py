"""Download one year of ERCOT day-ahead prices and save them in data/.

Usage: .venv/bin/python download_prices.py 2025
"""

import sys
from pathlib import Path

from gridstatus import Ercot

DATA_DIR = Path(__file__).parent / "data"


def main():
    year = int(sys.argv[1]) if len(sys.argv) > 1 else 2025

    # If ERCOT refuses or the network fails, this raises and the script stops
    # with the real error. Nothing is saved, so we never end up with fake data.
    prices = Ercot().get_dam_spp(year)

    DATA_DIR.mkdir(exist_ok=True)
    path = DATA_DIR / f"dam_prices_{year}.csv"
    prices.to_csv(path, index=False)
    print(f"Saved {len(prices):,} rows to {path}")


if __name__ == "__main__":
    main()
