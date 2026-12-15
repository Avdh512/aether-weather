#!/usr/bin/env python3
"""Snapshot the latest 6-hourly global analysis into public/data/ic_latest.json.

The static site has no server, so a scheduled GitHub Action runs this script and
commits the result. The browser then rolls AETHER-GNN forward from this initial
state entirely on-device. Data: Open-Meteo forecast API (keyless), best-match
blend of ECMWF IFS / GFS / ICON interpolated to the model's 32 x 64 mesh.

Usage:
  python scripts/fetch_ic.py                 # latest synoptic time (00/06/12/18Z)
  python scripts/fetch_ic.py --target 2026-12-15T00:00:00Z
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

NLAT, NLON = 32, 64
LAT0, DLAT = -87.1875, 5.625
LON0, DLON = 0.0, 5.625
BATCH = 32
CALLS_PER_SECOND = 9.0  # Open-Meteo free tier allows 600 location-calls per minute
VARS = [
    "temperature_2m",
    "pressure_msl",
    "wind_speed_10m",
    "wind_direction_10m",
    "total_column_integrated_water_vapour",
    "precipitation",
]
API = "https://api.open-meteo.com/v1/forecast"


def fetch_json(url: str, tries: int = 5):
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "aether-weather-ic/1.0 (github action)"})
            with urllib.request.urlopen(req, timeout=90) as res:
                return json.load(res)
        except urllib.error.HTTPError as exc:
            body = exc.read()[:400].decode("utf-8", "replace")
            if 400 <= exc.code < 500 and exc.code != 429:
                raise RuntimeError(f"HTTP {exc.code}: {body}") from None
            last = f"HTTP {exc.code}: {body}"
            wait = 3 * (2**attempt)
            print(f"  retry {attempt + 1}/{tries} after {last} (sleep {wait}s)", flush=True)
            time.sleep(wait)
        except Exception as exc:  # noqa: BLE001 - network errors vary
            last = exc
            wait = 3 * (2**attempt)
            print(f"  retry {attempt + 1}/{tries} after {type(exc).__name__}: {exc} (sleep {wait}s)", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"request failed: {last}")


def main() -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(here, "..", "public", "data", "ic_latest.json"))
    ap.add_argument("--target", default="", help="ISO-8601 UTC synoptic time (default: latest 00/06/12/18Z)")
    ap.add_argument("--sleep", type=float, default=0.15, help="pause between batches (politeness)")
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

    state = {k: [None] * total for k in ("t2m", "msl", "u10", "v10", "tcwv", "tp6")}
    missing = 0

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
        data = fetch_json(f"{API}?{q}")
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
    out_path = os.path.abspath(args.out)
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
