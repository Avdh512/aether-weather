"""Download the ERA5 reanalysis subset used to train AETHER-GNN.

Source: WeatherBench 2 (Google Research) public ERA5 store on Google Cloud Storage.
  gs://weatherbench2/datasets/era5/1959-2023_01_10-6h-64x32_equiangular_conservative.zarr
Same data DeepMind used for GraphCast / GenCast-era WeatherBench 2 evaluation.

Output: training/data/era5_<start>_<end>.npz
  fields  : (T, 6, 32, 64) float32, order [t2m(K), msl(Pa), u10(m/s), v10(m/s), tcwv(kg/m2), tp6(m/6h)]
  time    : (T,) int64 unix seconds
  lat     : (32,) float64   (ascending, -87.1875 .. 87.1875)
  lon     : (64,) float64   (0 .. 354.375)
  static  : (4, 32, 64) float32 [land_sea_mask, geopotential_at_surface, lat_norm_sin, lon_rad]
"""
import argparse
import json
import os
import time

import numpy as np
import zarr

URL = (
    "https://storage.googleapis.com/weatherbench2/datasets/era5/"
    "1959-2023_01_10-6h-64x32_equiangular_conservative.zarr"
)

VARS = [
    "2m_temperature",
    "mean_sea_level_pressure",
    "10m_u_component_of_wind",
    "10m_v_component_of_wind",
    "total_column_water_vapour",
    "total_precipitation_6hr",
]
STATIC_VARS = ["land_sea_mask", "geopotential_at_surface"]


def open_store(url: str):
    import fsspec
    import zarr

    fs = fsspec.filesystem("https", block_size=2**20)
    mapper = fs.get_mapper(url)
    return zarr.open_consolidated(mapper, mode="r")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="1989-01-01")
    ap.add_argument("--end", default="2023-01-01", help="exclusive")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "data"))
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    url = os.environ.get("WB2_ERA5_URL", URL)
    t0 = time.time()
    print("opening", url, flush=True)
    root = open_store(url)

    time_units = root["time"].attrs.get("units", "hours since 1959-01-01")
    assert time_units == "hours since 1959-01-01", time_units
    hours = root["time"][:]  # int64 hours since 1959-01-01
    lat = root["latitude"][:]
    lon = root["longitude"][:]
    print("lat", lat[:3], lat[-3:], "lon", lon[:3], lon[-3:], flush=True)

    epoch = np.datetime64("1959-01-01T00:00:00")
    times = epoch + hours.astype("timedelta64[h]")
    s = int(np.searchsorted(times, np.datetime64(args.start)))
    e = int(np.searchsorted(times, np.datetime64(args.end)))
    n = e - s
    print(f"time slice [{s}:{e}] -> {n} steps  {times[s]} .. {times[e-1]}", flush=True)

    fields = np.zeros((n, len(VARS), len(lat), len(lon)), dtype=np.float32)
    from concurrent.futures import ThreadPoolExecutor

    workers = int(os.environ.get("WB2_WORKERS", "24"))

    def fetch_slice(z, a, b):
        return np.asarray(z[a:b], dtype=np.float32).transpose(0, 2, 1)  # [t, lat, lon]

    for vi, name in enumerate(VARS):
        ts = time.time()
        z = root[name]
        span = 200  # 2 zarr chunks (chunk length = 100) per task
        tasks = [(a, min(a + span, e)) for a in range(s, e, span)]
        with ThreadPoolExecutor(max_workers=workers) as ex:
            futs = {ex.submit(fetch_slice, z, a, b): (a, b) for a, b in tasks}
            done = 0
            for fut in __import__("concurrent.futures").futures.as_completed(futs):
                a, b = futs[fut]
                fields[a - s : b - s, vi] = fut.result()
                done += 1
                if done % 20 == 0 or done == len(tasks):
                    el = time.time() - ts
                    print(
                        f"  [{vi+1}/{len(VARS)}] {name}: {done}/{len(tasks)} blocks  {el:.0f}s  "
                        f"({(done * span) / max(el, 0.01):.0f} steps/s)",
                        flush=True,
                    )
        arr = fields[:, vi]
        print(
            f"[{vi+1}/{len(VARS)}] {name}: {arr.shape} min={np.nanmin(arr):.4g} "
            f"max={np.nanmax(arr):.4g} mean={np.nanmean(arr):.4g} ({time.time()-ts:.1f}s)",
            flush=True,
        )

    static = np.zeros((2, len(lat), len(lon)), dtype=np.float32)
    for si, name in enumerate(STATIC_VARS):
        static[si] = np.asarray(root[name][:], dtype=np.float32).T  # [lat, lon]

    out_path = os.path.join(args.out, f"era5_{args.start[:4]}_{args.end[:4]}.npz")
    np.savez(
        out_path,
        fields=fields,
        time=times[s:e].astype("datetime64[s]").astype(np.int64),
        lat=lat.astype(np.float32),
        lon=lon.astype(np.float32),
        static=static,
    )
    meta = {
        "source": URL,
        "variables": VARS,
        "static_variables": STATIC_VARS,
        "start": args.start,
        "end_exclusive": args.end,
        "steps": n,
        "lat": lat.tolist(),
        "lon": lon.tolist(),
        "license": "ERA5 (Copernicus Climate Change Service) via WeatherBench 2; CC-BY-4.0 / Copernicus licence",
    }
    with open(os.path.join(args.out, "grid.json"), "w") as f:
        json.dump(meta, f)
    print("saved", out_path, f"{os.path.getsize(out_path)/1e6:.1f} MB in {time.time()-t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
