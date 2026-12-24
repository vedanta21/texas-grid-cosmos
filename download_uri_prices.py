"""Download ERCOT day-ahead prices for February 2021, the month of Winter Storm Uri.

Usage: .venv/bin/python download_uri_prices.py

Only the website uses these. They get their own file, and load_prices() never
reads it, so 2021 can't slip into the model's data.
"""

import os

import certifi
from gridstatus import Ercot

from prices import URI_FILE


def main():
    # See download_prices.py for why this is needed.
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())

    # ERCOT has one file per year, so download 2021 and keep February.
    prices = Ercot().get_dam_spp(2021)
    start = prices["Interval Start"].dt
    february = prices[(start.year == 2021) & (start.month == 2)]
    february = february.sort_values(["Interval Start", "Location"])

    URI_FILE.parent.mkdir(exist_ok=True)
    february.to_csv(URI_FILE, index=False)
    print(f"Saved {len(february):,} rows to {URI_FILE}")


if __name__ == "__main__":
    main()
