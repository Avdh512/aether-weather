#!/usr/bin/env python3
"""Snapshot the latest 6-hourly global analysis into public/data/ic_latest.json.

The static site has no server, so a scheduled GitHub Action runs this script and
commits the result. The browser then rolls AETHER-GNN forward from this initial
state entirely on-device. Data: Open-Meteo forecast API (keyless), best-match
blend of ECMWF IFS / GFS / ICON interpolated to the model's 32 x 64 mesh.

Usage:
  python scripts/fetch_ic.py                 # latest synoptic time (00/06/12/18Z)
  python scripts/fetch_ic.py --target 2026-12-15T00:00:00Z
  python scripts/fetch_ic.py --force         # refetch even if this synoptic time is already stored
"""
from __future__ import annotations

import argparse
import datetime as dt
import http.client
import json
import math
import os
import ssl
import sys
import time
import urllib.parse

NLAT, NLON = 32, 64
LAT0, DLAT = -87.1875, 5.625
LON0, DLON = 0.0, 5.625
# Open-Meteo accepts up to 1000 locations per request, and every location counts
# as one API call regardless of batching. Bigger batches just mean far fewer TCP
# and TLS handshakes: 16 requests instead of 64 per snapshot.
BATCH = 128
CALLS_PER_SECOND = 9.0  # Open-Meteo free tier allows 600 location-calls per minute
REQUEST_TIMEOUT = 20.0  # seconds per connect/handshake/read; a dead endpoint fails fast
VARS = [
    "temperature_2m",
    "pressure_msl",
    "wind_speed_10m",
    "wind_direction_10m",
    "total_column_integrated_water_vapour",
    "precipitation",
]
API_HOST = "api.open-meteo.com"
API_PATH = "/v1/forecast"
USER_AGENT = "aether-weather-ic/1.0 (github action)"


class ApiClient:
    """Minimal keep-alive HTTPS client so requests reuse one TLS session."""

    def __init__(self, host: str, timeout: float = REQUEST_TIMEOUT):
        self.host = host
        self.timeout = timeout
        self.conn: http.client.HTTPSConnection | None = None

    def close(self) -> None:
        if self.conn is not None:
            try:
                self.conn.close()
            except OSError:
                pass
            self.conn = None

    def get(self, path: str):
        if self.conn is None:
            self.conn = http.client.HTTPSConnection(self.host, timeout=self.timeout)
        self.conn.request(
            "GET",
            path,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
                "Connection": "keep-alive",
            },
        )
        res = self.conn.getresponse()
        body = res.read()
        status = res.status
        retry_after = res.getheader("Retry-After")
        if res.will_close:
            self.close()
        return status, body, retry_after


def fetch_json(client: ApiClient, path: str, tries: int = 6):
    last = None
    for attempt in range(tries):
        try:
            status, body, retry_after = client.get(path)
        except (OSError, ssl.SSLError, http.client.HTTPException) as exc:
            # Handshake timeouts / stale keep-alive sockets: drop the connection and redial.
            client.close()
            last = f"{type(exc).__name__}: {exc}"
            wait = min(30.0, 2.0 * (2**attempt))
            print(f"  retry {attempt + 1}/{tries} after {last} (sleep {wait:g}s)", flush=True)
            time.sleep(wait)
            continue

        if status == 200:
            return json.loads(body)

        text = body[:400].decode("utf-8", "replace")
        if status < 500 and status != 429:
            raise RuntimeError(f"HTTP {status}: {text}")

        reason = text
        try:
            reason = str(json.loads(body).get("reason", text))
        except (ValueError, AttributeError):
            pass
        if status == 429 and "daily" in reason.lower():
            # Shared runner IPs share the free daily quota; retrying in this job cannot help.
            raise RuntimeError(
                f"Open-Meteo daily API quota exhausted for this runner IP: {text}. "
                "No partial snapshot was written; the next scheduled run will retry."
            )

        last = f"HTTP {status}: {text}"
        wait = min(60.0, 3.0 * (2**attempt))
        if retry_after:
            try:
                wait = max(1.0, float(retry_after))
            except ValueError:
                pass
        if status == 429 and "minutely" in reason.lower():
            wait = max(wait, 60.0)
        print(f"  retry {attempt + 1}/{tries} after {last} (sleep {wait:g}s)", flush=True)
        time.sleep(wait)
    raise RuntimeError(f"request failed: {last}")


def main() -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(here, "..", "public", "data", "ic_latest.json"))
    ap.add_argument("--target", default="", help="ISO-8601 UTC synoptic time (default: latest 00/06/12/18Z)")
    ap.add_argument("--sleep", type=float, default=0.15, help="pause between batches (politeness)")
    ap.add_argument("--force", action="store_true", help="refetch even if the output already holds this synoptic time")
    args = ap.parse_args()

    now = dt.datetime.now(dt.timezone.utc)
    if args.target:
        target = dt.datetime.fromisoformat(args.target.replace("Z", "+00:00")).astimezone(dt.timezone.utc)
    else:
        target = now.replace(minute=0, second=0, microsecond=0)
        target -= dt.timedelta(hours=target.hour % 6)
    tkey = target.strftime("%Y-%m-%dT%H:%M")
    valid_iso = target.strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"target synoptic time: {valid_iso} (now {now.strftime('%Y-%m-%dT%H:%MZ')})", flush=True)

    lats, lons = [], []
    for j in range(NLAT):
        for i in range(NLON):
            lats.append(round(LAT0 + j * DLAT, 4))
            lons.append(round(LON0 + i * DLON, 4))
    # the API wants longitudes in [-180, 180]; the grid itself stays 0..354.375
    lons_api = [lo - 360.0 if lo > 180.0 else lo for lo in lons]
    total = NLAT * NLON

    out_path = os.path.abspath(args.out)
    if not args.force and os.path.exists(out_path):
        try:
            with open(out_path, encoding="utf-8") as f:
                prev = json.load(f)
            prev_state = prev.get("state") or {}
            complete = bool(prev_state) and all(
                isinstance(arr, list) and len(arr) == total and all(x is not None for x in arr)
                for arr in prev_state.values()
            )
            if prev.get("valid_time") == valid_iso and complete:
                print(f"{out_path} already holds {valid_iso}; nothing to fetch", flush=True)
                return 0
        except (OSError, ValueError, TypeError):
            pass

    state = {k: [None] * total for k in ("t2m", "msl", "u10", "v10", "tcwv", "tp6")}
    missing = 0
    client = ApiClient(API_HOST)
    try:
        for b in range(0, total, BATCH):
            bl = list(range(b, min(b + BATCH, total)))
            q = urllib.parse.urlencode(
                {
                    "latitude": ",".join(str(lats[i]) for i in bl),
                    "longitude": ",".join(str(lons_api[i]) for i in bl),
                    "hourly": ",".join(VARS),
                    "past_hours": 14,
                    "forecast_hours": 1,
                    "timezone": "GMT",
                    "wind_speed_unit": "ms",
                    "models": "best_match",
                }
            )
            data = fetch_json(client, f"{API_PATH}?{q}")
            if isinstance(data, dict):
                data = [data]
            if len(data) != len(bl):
                raise RuntimeError(f"expected {len(bl)} locations, got {len(data)}")
            for local_i, point in enumerate(data):
                gi = bl[local_i]
                h = point["hourly"]
                try:
                    ti = h["time"].index(tkey)
                except ValueError:
                    missing += 1
                    continue
                temp = h["temperature_2m"][ti]
                pmsl = h["pressure_msl"][ti]
                ws = h["wind_speed_10m"][ti]
                wd = h["wind_direction_10m"][ti]
                tcwv = h["total_column_integrated_water_vapour"][ti]
                if None in (temp, pmsl, ws, wd, tcwv) or ti < 5:
                    missing += 1
                    continue
                rain = h["precipitation"][ti - 5 : ti + 1]
                if any(x is None for x in rain):
                    missing += 1
                    continue
                rad = math.radians(wd)
                state["t2m"][gi] = round(temp + 273.15, 2)
                state["msl"][gi] = round(pmsl * 100.0, 1)
                state["u10"][gi] = round(-ws * math.sin(rad), 3)
                state["v10"][gi] = round(-ws * math.cos(rad), 3)
                state["tcwv"][gi] = round(tcwv, 2)
                state["tp6"][gi] = round(sum(rain) / 1000.0, 5)
            print(f"batch {b // BATCH + 1:02d}/{(total + BATCH - 1) // BATCH}: {len(bl)} points · missing so far {missing}", flush=True)
            time.sleep(max(args.sleep, len(bl) / CALLS_PER_SECOND))
    finally:
        client.close()

    if missing > total * 0.02:
        print(f"ERROR: {missing}/{total} grid points missing for {valid_iso}; refusing to overwrite", flush=True)
        return 1
    # fill rare gaps from the zonal mean of their latitude row
    if missing:
        for k, arr in state.items():
            for j in range(NLAT):
                row = arr[j * NLON : (j + 1) * NLON]
                vals = [v for v in row if v is not None]
                if vals and len(vals) < NLON:
                    mean = sum(vals) / len(vals)
                    for i in range(NLON):
                        idx = j * NLON + i
                        if arr[idx] is None:
                            arr[idx] = round(mean, 5)

    out = {
        "kind": "live",
        "valid_time": valid_iso,
        "source": "Open-Meteo best-match analysis (IFS · GFS · ICON blend)",
        "fetched_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "grid": {
            "lat": [round(LAT0 + j * DLAT, 4) for j in range(NLAT)],
            "lon": [round(LON0 + i * DLON, 4) for i in range(NLON)],
        },
        "units": {"t2m": "K", "msl": "Pa", "u10": "m/s", "v10": "m/s", "tcwv": "kg/m2", "tp6": "m/6h"},
        "state": state,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    os.replace(tmp, out_path)
    size_kb = os.path.getsize(out_path) / 1024
    print(f"wrote {out_path} ({size_kb:.1f} KB) · t2m {min(state['t2m']):.1f}..{max(state['t2m']):.1f} K · missing {missing}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
