"""Open the site in your browser.

Usage: .venv/bin/python start_site.py
       .venv/bin/python start_site.py --phone   (also open it on your phone)

This runs a small web server on this computer, because browsers won't load a
page's data straight from a folder. Press Control+C to stop it.
"""

import argparse
import socket
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import download_texas_map
import export_site_data
from download_grid import GRID_FILE
from live_record import CHANCES_FILE, LIVE_FILE, RANGES_FILE
from prices import POWER_FILE, PRICES_FILE, QUARTERS_FILE, REALTIME_FILE, URI_FILE, WEATHER_FILE

SITE = export_site_data.SITE_DATA.parent
SOURCES = {
    PRICES_FILE: "download_prices.py",
    WEATHER_FILE: "download_weather.py",
    URI_FILE: "download_uri_prices.py",
    REALTIME_FILE: "download_realtime.py",
    QUARTERS_FILE: "download_realtime.py",
    POWER_FILE: "download_power.py",
    download_texas_map.MAP_DIR / f"{download_texas_map.STATE_FILE}.zip": "download_texas_map.py",
    download_texas_map.MAP_DIR / f"{download_texas_map.COUNTY_FILE}.zip": "download_texas_map.py",
}


class PageServer(ThreadingHTTPServer):
    # A browser asks for all of a page's files at once. The usual waiting line
    # of 5 turns some of them away, and then the map doesn't load.
    request_queue_size = 128


class PageHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # lets the browser reuse a connection

    def end_headers(self):
        # Make the browser check for newer files, so fresh prices show up.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass  # don't print a line for every file


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--phone", action="store_true", help="let devices on your Wi-Fi open it too")
    phone = parser.parse_args().phone

    refresh_site_data()

    server = start_server("0.0.0.0" if phone else "127.0.0.1")
    port = server.server_port
    print(f"Open http://localhost:{port}")
    if phone:
        print(f"On your phone, on the same Wi-Fi: http://{wifi_address()}:{port}")
    print("Press Control+C to stop.", flush=True)

    webbrowser.open(f"http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


def refresh_site_data():
    """Export again if the data or any of the code changed since last time."""
    missing = {script for path, script in SOURCES.items() if not path.exists()}
    if missing:
        raise SystemExit("Run these first:\n" + "\n".join(f"  .venv/bin/python {name}" for name in sorted(missing)))

    finished = export_site_data.SITE_DATA / "questions.json"  # the last file written
    watched = [*SOURCES, *SITE.parent.glob("*.py"), LIVE_FILE, RANGES_FILE, CHANCES_FILE, GRID_FILE]
    newest_source = max(path.stat().st_mtime for path in watched if path.exists())
    if not finished.exists() or finished.stat().st_mtime < newest_source:
        print("Getting the prices and forecasts ready. This takes about 30 seconds.")
        export_site_data.main()


def start_server(address):
    for port in range(8000, 8020):
        try:
            return PageServer((address, port), partial(PageHandler, directory=SITE))
        except OSError:
            continue  # something else is using this port
    raise SystemExit("Ports 8000 to 8019 are all in use.")


def wifi_address():
    """This computer's address on the Wi-Fi. Nothing is sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as connection:
        connection.connect(("192.0.2.1", 80))
        return connection.getsockname()[0]


if __name__ == "__main__":
    main()
