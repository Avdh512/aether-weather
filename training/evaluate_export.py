"""Evaluate AETHER-GNN on the held-out 2020–2022 ERA5 period, export ONNX,
write the model card, and bundle three replay cases for the static site.

Run after training:
  python training/evaluate_export.py --ckpt training/runs/local1/final.pt
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import time

import numpy as np
import torch

from data import HERE, SPLITS, VARS, UNITS, cond_batch, default_path, lat_weights, load, split_indices, static_planes, time_planes
from model import AetherGNN

ROOT = os.path.dirname(HERE)
PUBLIC = os.path.join(ROOT, "public")
LEADS = list(range(6, 73, 6))
TEST_STRIDE = 4  # one initial state every 24 h (00Z)

# unit conversion for report (physical SI → display unit)
DISPLAY = {
    "t2m": ("°C", 1.0, -273.15),
    "msl": ("hPa", 0.01, 0.0),
    "u10": ("m/s", 1.0, 0.0),
    "v10": ("m/s", 1.0, 0.0),
    "tcwv": ("kg/m²", 1.0, 0.0),
    "tp6": ("mm", 1000.0, 0.0),
}

REPLAYS = [
    {
        "id": "heatwave-uk",
        "name": "European heatwave",
        "short": "Heatwave",
        "time": "2022-07-19T00:00:00Z",
        "blurb": "The July 2022 heatwave that pushed the UK above 40 °C for the first time on record.",
    },
    {
        "id": "hurricane-ian",
        "name": "Hurricane Ian",
        "short": "Ian",
        "time": "2022-09-28T12:00:00Z",
        "blurb": "Category 4 Hurricane Ian about to make landfall on Cayo Costa, Florida.",
    },
    {
        "id": "blizzard-2022",
        "name": "North American blizzard",
        "short": "Blizzard",
        "time": "2022-12-23T00:00:00Z",
        "blurb": "The pre-Christmas 2022 bomb cyclone and lake-effect snow outbreak.",
    },
]


def doy_of(unix: np.ndarray) -> np.ndarray:
    d = unix.astype("datetime64[s]").astype("datetime64[D]")
    y = d.astype("datetime64[Y]")
    return (d - y.astype("datetime64[D]")).astype(int)  # 0..365


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ckpt", default=os.path.join(HERE, "runs", "local1", "final.pt"))
    ap.add_argument("--data", default=default_path())
    ap.add_argument("--stride", type=int, default=TEST_STRIDE)
    ap.add_argument("--skip-eval", action="store_true")
    args = ap.parse_args()

    os.makedirs(os.path.join(PUBLIC, "models"), exist_ok=True)
    os.makedirs(os.path.join(PUBLIC, "data"), exist_ok=True)

    ck = torch.load(args.ckpt, map_location="cpu", weights_only=False)
    cfg = ck["cfg"]
    model = AetherGNN(**cfg)
    model.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in ck["ema"].items()})
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    print("loaded", args.ckpt, "cfg", cfg, "params", n_params, "extra", ck.get("extra"), flush=True)

    z = np.load(args.data)
    time_arr = z["time"].astype(np.int64)
    fields_phys = z["fields"]
    lat = z["lat"]
    static6 = static_planes({"lat": z["lat"], "lon": z["lon"], "static": z["static"]})
    mean = np.array(ck["mean"], dtype=np.float32)
    std = np.array(ck["std"], dtype=np.float32)
    fields = ((fields_phys - mean[None, :, None, None]) / std[None, :, None, None]).astype(np.float32)

    tr_a, tr_b = split_indices(time_arr, *SPLITS["train"])
    va_a, va_b = split_indices(time_arr, *SPLITS["val"])
    te_a, te_b = split_indices(time_arr, *SPLITS["test"])
    wlat_np = lat_weights(lat).astype(np.float32)  # [32], mean 1

    tc = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = model.to(tc)
    fields_t = torch.from_numpy(fields)

    rmse = {}
    if not args.skip_eval:
        t0 = time.time()
        # ── initial states: every `stride` steps (one per day at 00Z)
        inits = np.arange(te_a, te_b - 12 * 6 - 1, args.stride)  # safe margin for 72 h
        print(f"eval: {len(inits)} initial states over {np.datetime64(int(time_arr[inits[0]]), 's')} .. {np.datetime64(int(time_arr[inits[-1]]), 's')}", flush=True)

        # ── climatology (per calendar day-of-year) from the training years
        tr_doys = doy_of(time_arr[tr_a:tr_b])
        clim_sum = np.zeros((366, 6, 32, 64), dtype=np.float64)
        np.add.at(clim_sum, tr_doys, fields_phys[tr_a:tr_b].astype(np.float64))
        counts = np.bincount(tr_doys, minlength=366).astype(np.float64)
        counts[counts == 0] = 1
        clim = (clim_sum / counts[:, None, None, None]).astype(np.float32)

        # accumulators: squared error weighted by cos(lat), per lead, per variable, per method
        acc = {m: np.zeros((len(LEADS), 6), dtype=np.float64) for m in ("aether", "persistence", "climatology")}
        wsum = 0.0

        bs = 64
        for s in range(0, len(inits), bs):
            idx = inits[s : s + bs]
            B = len(idx)
            x = fields_t[idx].to(tc)  # normalised [B,6,32,64]
            y = fields_t[idx].to(tc)  # physical targets gathered below
            cond_cache = {}
            for li, lead in enumerate(LEADS):
                step = lead // 6
                cond_np = cond_batch(static6, time_arr[idx + step - 1])
                cond = torch.from_numpy(cond_np).to(tc)
                with torch.no_grad():
                    pred_n = model(x, cond)
                x = pred_n  # feed prediction forward (autoregressive rollout)
                pred_phys = (pred_n.cpu().numpy() * std[None, :, None, None] + mean[None, :, None, None]).astype(np.float64)
                tgt = fields_phys[idx + step].astype(np.float64)
                init = fields_phys[idx].astype(np.float64)
                tdoy = doy_of(time_arr[idx + step])
                cl = clim[tdoy].astype(np.float64)
                w = wlat_np[None, None, :, None]  # [1,1,32,1]
                for vi in range(6):
                    ep = ((pred_phys[:, vi] - tgt[:, vi]) ** 2 * w[:, 0]).sum()
                    e0 = ((init[:, vi] - tgt[:, vi]) ** 2 * w[:, 0]).sum()
                    ec = ((cl[:, vi] - tgt[:, vi]) ** 2 * w[:, 0]).sum()
                    acc["aether"][li, vi] += ep
                    acc["persistence"][li, vi] += e0
                    acc["climatology"][li, vi] += ec
                wsum += B * 64 * 1.0  # w already normalised to mean 1 over lat
            if (s // bs) % 5 == 0:
                print(f"  rollout {s + B}/{len(inits)}  ({time.time() - t0:.0f}s)", flush=True)

        denom = len(inits) * 64.0  # per-variable mean over inits × lon × (lat weight sums to 32 → ×32)
        denom = denom * 32.0
        for vi, v in enumerate(VARS):
            unit, scale, offset = DISPLAY[v]
            entry = {"unit": unit}
            for li, lead in enumerate(LEADS):
                row = []
                for m in ("aether", "persistence", "climatology"):
                    row.append(float(np.sqrt(acc[m][li, vi] / denom) * scale))
                entry[str(lead)] = [round(x, 3 if scale == 1.0 else 2) for x in row]
            rmse[v] = entry
            print(f"{v:5s} RMSE ({unit}): " + "  ".join(f"+{l}h {entry[str(l)][0]:.2f}/{entry[str(l)][1]:.2f}/{entry[str(l)][2]:.2f}" for l in (6, 24, 48, 72)), flush=True)

    # ── ONNX export ────────────────────────────────────────────────────────
    onnx_path = os.path.join(PUBLIC, "models", "aether_gnn.onnx")
    model_cpu = model.to("cpu").eval()
    dummy_state = torch.zeros(1, 6, 32, 64)
    dummy_cond = torch.zeros(1, 10, 32, 64)
    torch.onnx.export(
        model_cpu,
        (dummy_state, dummy_cond),
        onnx_path,
        input_names=["state", "cond"],
        output_names=["next_state"],
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    import onnx
    import onnxruntime as ort

    onnx.checker.check_model(onnx.load(onnx_path))
    onnx_bytes = os.path.getsize(onnx_path)
    sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])

    rng = np.random.default_rng(0)
    test_idx = int(np.searchsorted(time_arr, np.datetime64("2021-07-15T00:00:00").astype("datetime64[s]").astype(np.int64)))
    x0 = fields[test_idx : test_idx + 1]
    c0 = cond_batch(static6, time_arr[test_idx : test_idx + 1])
    with torch.no_grad():
        ref = model_cpu(torch.from_numpy(x0), torch.from_numpy(c0)).numpy()
    got = sess.run(None, {"state": x0, "cond": c0})[0]
    max_diff = float(np.abs(ref - got).max())
    print(f"ONNX exported: {onnx_bytes/1e6:.2f} MB, parity max|diff| = {max_diff:.2e}", flush=True)
    assert max_diff < 2e-3, "ONNX parity check failed"

    # 12-step (72 h) rollouts: CPU timing for ONNX, and full-rollout parity against PyTorch
    st_onnx = x0.copy()
    t0 = time.time()
    for k in range(12):
        ck_ = cond_batch(static6, time_arr[test_idx + k : test_idx + k + 1])
        st_onnx = sess.run(None, {"state": st_onnx.astype(np.float32), "cond": ck_})[0]
    onnx_rollout_s = time.time() - t0
    st_torch = x0.copy()
    with torch.no_grad():
        for k in range(12):
            ck_ = cond_batch(static6, time_arr[test_idx + k : test_idx + k + 1])
            st_torch = model_cpu(torch.from_numpy(st_torch), torch.from_numpy(ck_)).numpy()
    rollout_diff = float(np.abs(st_onnx - st_torch).max())
    print(f"CPU onnx 72h rollout: {onnx_rollout_s:.2f}s  torch-vs-onnx 72h rollout max diff: {rollout_diff:.2e}", flush=True)
    assert rollout_diff < 5e-2, "72 h ONNX rollout drifted from PyTorch"

    # ── model card ─────────────────────────────────────────────────────────
    log = {}
    log_path = os.path.join(os.path.dirname(args.ckpt), "log.json")
    if os.path.exists(log_path):
        log = json.load(open(log_path))
    train_args = log.get("args", {})
    epochs1 = train_args.get("epochs1", 0)
    epochs2 = train_args.get("epochs2", 0)
    card = {
        "name": "AETHER-GNN",
        "version": "1.0.0",
        "onnx": "models/aether_gnn.onnx",
        "onnx_bytes": onnx_bytes,
        "params": n_params,
        "arch": "GraphCast-inspired encoder–processor–decoder CNN on a 32×64 lat–lon mesh",
        "vars": VARS,
        "units": UNITS,
        "step_hours": 6,
        "max_lead_hours": 72,
        "norm": {"mean": mean.tolist(), "std": std.tolist()},
        "grid": {"lat": [float(v) for v in z["lat"]], "lon": [float(v) for v in z["lon"]]},
        "static": {
            "lsm": [round(float(v), 4) for v in static6[0].ravel()],
            "z_km": [round(float(v), 4) for v in static6[1].ravel()],
        },
        "metrics": {
            "eval_period": "Held-out 2020-01-01 → 2023-01-10 · daily 00Z initial states · ERA5 truth · cos(lat)-weighted RMSE",
            "rmse": rmse,
            "columns": ["aether_gnn", "persistence", "climatology"],
        },
        "training": {
            "data": "ERA5 reanalysis (WeatherBench 2, 6-hourly, 32×64 equiangular, 1989–2023) via public GCS bucket",
            "train": "1989-01-01 → 2017-12-31",
            "val": "2018-01-01 → 2019-12-31",
            "test": "2020-01-01 → 2023-01-10",
            "epochs": f"{epochs1} one-step + {epochs2} two-step pushforward",
            "batch": f"{train_args.get('batch1', '—')} / {train_args.get('batch2', '—')}",
            "lr": train_args.get("lr"),
            "best_val": ck.get("extra", {}),
            "device": "NVIDIA GTX 1650 (local run)" if torch.cuda.is_available() else "CPU",
            "params": n_params,
            "curve": [
                {"p": e.get("phase"), "e": e.get("epoch"), "train": e.get("train"), "val": e.get("val")}
                for e in log.get("log", [])
                if e.get("val") is not None
            ],
        },
        "onnx_rollout_cpu_s": round(onnx_rollout_s, 2),
    }
    card_path = os.path.join(PUBLIC, "models", "model_card.json")
    json.dump(card, open(card_path, "w"), indent=1)
    print("wrote", card_path, f"{os.path.getsize(card_path)/1e3:.1f} KB", flush=True)

    # ── replay cases ───────────────────────────────────────────────────────
    def enc(arr):
        """physical SI fields [6,32,64] → rounded flat lists (lat-major, 2048 values)."""
        flat = np.asarray(arr).reshape(6, -1)
        return {
            "t2m": [round(float(v), 1) for v in flat[0]],
            "msl": [round(float(v), 0) for v in flat[1]],
            "u10": [round(float(v), 2) for v in flat[2]],
            "v10": [round(float(v), 2) for v in flat[3]],
            "tcwv": [round(float(v), 1) for v in flat[4]],
            "tp6": [round(float(v), 5) for v in flat[5]],
        }

    index = []
    for rep in REPLAYS:
        t = np.datetime64(rep["time"].replace("Z", "")).astype("datetime64[s]").astype(np.int64)
        idx = int(np.searchsorted(time_arr, t))
        assert int(time_arr[idx]) == int(t), (rep["time"], idx)
        state = enc(fields_phys[idx])
        truth = {str(lead): enc(fields_phys[idx + lead // 6]) for lead in LEADS}
        obj = {
            "id": rep["id"],
            "name": rep["name"],
            "blurb": rep["blurb"],
            "valid_time": rep["time"],
            "source": "ERA5 reanalysis via WeatherBench 2",
            "state": state,
            "truth": truth,
        }
        fn = f"replay_{rep['id']}.json"
        with open(os.path.join(PUBLIC, "data", fn), "w") as f:
            json.dump(obj, f, separators=(",", ":"))
        index.append({**rep, "file": f"data/{fn}"})
        print("replay", rep["id"], f"{os.path.getsize(os.path.join(PUBLIC, 'data', fn))/1e3:.0f} KB", flush=True)
    json.dump(index, open(os.path.join(PUBLIC, "data", "replays.json"), "w"), indent=1)

    # save raw metrics for the README
    json.dump({"rmse": rmse, "onnx_bytes": onnx_bytes, "onnx_rollout_cpu_s": onnx_rollout_s, "params": n_params}, open(os.path.join(HERE, "eval_metrics.json"), "w"), indent=1)
    print("done", flush=True)


if __name__ == "__main__":
    main()
