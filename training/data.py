"""Shared data utilities for AETHER-GNN training / evaluation."""
from __future__ import annotations

import os
import numpy as np

VARS = ["t2m", "msl", "u10", "v10", "tcwv", "tp6"]
UNITS = ["K", "Pa", "m s-1", "m s-1", "kg m-2", "m"]
ROWS, COLS = 32, 64

SPLITS = {
    "train": ("1989-01-01", "2018-01-01"),
    "val": ("2018-01-01", "2020-01-01"),
    "test": ("2020-01-01", "2023-01-11"),
}

HERE = os.path.dirname(os.path.abspath(__file__))


def default_path():
    return os.path.join(HERE, "data", "era5_1989_2023.npz")


def load(path=None):
    path = path or default_path()
    z = np.load(path)
    return {k: z[k] for k in z.files}


def split_indices(time, start, end):
    a = int(np.searchsorted(time, np.datetime64(start).astype("datetime64[s]").astype(np.int64)))
    b = int(np.searchsorted(time, np.datetime64(end).astype("datetime64[s]").astype(np.int64)))
    return a, b


def norm_stats(fields, a, b):
    """Per-variable mean / std over the training slice (subsampled)."""
    sub = fields[a:b:3].astype(np.float64)
    mean = sub.mean(axis=(0, 2, 3))
    std = sub.std(axis=(0, 2, 3))
    return mean.astype(np.float32), std.astype(np.float32)


def static_planes(nz):
    """Six static conditioning planes [6,32,64] float32:
    land–sea mask, orography (km), sin/cos(lat), sin/cos(lon)."""
    lat = np.deg2rad(nz["lat"].astype(np.float32))
    lon = np.deg2rad(nz["lon"].astype(np.float32))
    lsm = nz["static"][0].astype(np.float32)
    z_km = (nz["static"][1] / 9.80665 / 1000.0).astype(np.float32)
    sinlat = np.broadcast_to(np.sin(lat)[:, None], (ROWS, COLS)).astype(np.float32)
    coslat = np.broadcast_to(np.cos(lat)[:, None], (ROWS, COLS)).astype(np.float32)
    sinlon = np.broadcast_to(np.sin(lon)[None, :], (ROWS, COLS)).astype(np.float32)
    coslon = np.broadcast_to(np.cos(lon)[None, :], (ROWS, COLS)).astype(np.float32)
    return np.stack([lsm, z_km, sinlat, coslat, sinlon, coslon]).astype(np.float32)


def time_planes(unix_seconds: np.ndarray) -> np.ndarray:
    """Four seasonal/diurnal planes for each timestamp → [B,4,1,1] float32."""
    t = unix_seconds.astype(np.int64)
    days = t // 86400
    years = days.astype("datetime64[D]").astype("datetime64[Y]")
    doy = (days.astype("datetime64[D]") - years.astype("datetime64[D]")).astype(np.float32) + 1.0
    hour = (t % 86400).astype(np.float32) / 3600.0
    da = 2 * np.pi * ((doy - 1.0) + hour / 24.0) / 365.25
    ha = 2 * np.pi * hour / 24.0
    return np.stack([np.sin(da), np.cos(da), np.sin(ha), np.cos(ha)], axis=1)[:, :, None, None].astype(np.float32)


def lat_weights(lat):
    w = np.cos(np.deg2rad(lat.astype(np.float64)))
    w = w / w.mean()
    return w.astype(np.float32)


def cond_batch(static6: np.ndarray, unix_seconds: np.ndarray) -> np.ndarray:
    """[B,10,32,64] conditioning tensor."""
    B = len(unix_seconds)
    out = np.empty((B, 10, ROWS, COLS), dtype=np.float32)
    out[:, :6] = static6[None]
    tp = time_planes(unix_seconds)
    out[:, 6:10, :, :] = tp
    return out


def decode(norm_fields: np.ndarray, mean: np.ndarray, std: np.ndarray) -> np.ndarray:
    return norm_fields * std[None, :, None, None] + mean[None, :, None, None]
