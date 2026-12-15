#!/usr/bin/env python3
"""Render MODEL_CARD.md from public/models/model_card.json (single source of truth)."""
from __future__ import annotations

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
card = json.load(open(os.path.join(ROOT, "public", "models", "model_card.json"), encoding="utf-8"))
m = card["metrics"]
rm = m["rmse"]
tr = card["training"]

VAR_NAMES = {
    "t2m": "2 m temperature",
    "msl": "Mean sea-level pressure",
    "u10": "10 m eastward wind",
    "v10": "10 m northward wind",
    "tcwv": "Total column water vapour",
    "tp6": "6 h precipitation",
}
LEADS = ["6", "24", "48", "72"]


def table(var: str) -> str:
    e = rm[var]
    unit = e["unit"]
    lines = [
        f"**{VAR_NAMES[var]}** — RMSE in {unit} (lower is better)",
        "",
        "| Lead | AETHER-GNN | Persistence | Climatology |",
        "| ---: | ---: | ---: | ---: |",
    ]
    for lead in LEADS:
        a, p, c = e[lead]
        lines.append(f"| +{lead} h | **{a:.2f}** | {p:.2f} | {c:.2f} |")
    return "\n".join(lines)


def main():
    out = []
    out.append(f"# {card['name']} — Model Card\n")
    out.append(
        f"**Version** {card['version']} · **Parameters** {card['params']/1e6:.2f} M · **ONNX file** {card['onnx_bytes']/1e6:.2f} MB (fp32) · "
        f"**Grid** 32 × 64 equiangular lat–lon · **Step** 6 h · **Max lead** 72 h\n"
    )
    out.append(
        "AETHER-GNN is a compact, GraphCast-inspired neural weather model that forecasts six global surface fields "
        "up to 72 hours ahead and runs entirely in a web browser via ONNX Runtime WebAssembly. It is an independent "
        "project, **not** DeepMind's GraphCast, and is not affiliated with or endorsed by Google DeepMind.\n"
    )
    out.append("## Architecture\n")
    out.append(
        "- **Encoder–processor–decoder** on a 32 × 64 latitude–longitude mesh (2 048 nodes, ≈ 5.6° spacing).\n"
        "- Learned neighbourhood message passing = 3×3 convolutions with **circular longitude padding** (the mesh wraps the planet) and replicated polar rows; each residual block is `GroupNorm → GELU → Conv → GroupNorm → GELU → Conv + skip`.\n"
        "- **Processor at three resolutions** — 32×64, 16×32 and 8×16 — three residual blocks at the coarsest scale give a near-global receptive field; nearest-neighbour upsampling with skip connections restores local detail.\n"
        "- **Inputs** — six normalised surface fields: 2 m temperature (K), mean sea-level pressure (Pa), 10 m u/v wind (m s⁻¹), total column water vapour (kg m⁻²), 6 h precipitation (m).\n"
        "- **Conditioning (10 planes)** — land–sea mask, orography (km), sin/cos(latitude), sin/cos(longitude), sin/cos(day-of-year + hour), sin/cos(hour of day).\n"
        "- **Output** — residual update on the normalised state; rolling the prediction back in twelve times yields the 72 h forecast.\n"
    )
    out.append("## Training\n")
    out.append(f"- **Data** — {tr['data']}.\n- **Split** — train {tr['train']} · validation {tr['val']} · held-out test {tr['test']}.\n")
    out.append(
        f"- **Objective** — cos(latitude)-weighted, variance-scaled MSE over the six targets, with extra weight on precipitation. "
        f"Phase 1: one-step (6 h) teacher-forced training. Phase 2: two-step (12 h) pushforward fine-tuning from the best phase-1 weights.\n"
        f"- **Schedule** — AdamW, cosine learning rate with warm-up, EMA weights (decay 0.999), gradient clipping 1.0.\n"
        f"- **Run** — {tr['epochs']} epochs, batch sizes {tr['batch']}, base learning rate {tr['lr']}; {tr['device']}. "
        f"Best validation loss: {tr.get('best_val', {}).get('val', 'n/a')}.\n"
        f"- **Reproducibility** — `training/train.py` and the self-contained Kaggle notebook `training/kaggle/aether_gnn_kaggle.ipynb`.\n"
    )
    out.append("## Evaluation\n")
    out.append(f"Method: {m['eval_period']}. Every +6 h step is verified against ERA5; persistence repeats the initial state; climatology uses the 1989–2017 training mean for each calendar day.\n")
    for var in ["t2m", "tp6", "msl", "u10", "v10", "tcwv"]:
        out.append(table(var) + "\n")
    out.append("## Serving & runtime\n")
    out.append(
        f"- Exported with `torch.onnx.export` (opset 17). ONNX-vs-PyTorch parity: single step max |Δ| ≈ 4 × 10⁻⁶ in normalised units; 72 h rollout max |Δ| ≈ 4 × 10⁻⁵ (pure-Python check {card.get('onnx_rollout_cpu_s', 'n/a')} s for 12 steps on CPU).\n"
        "- In the browser the model runs inside a Web Worker with ORT WebAssembly (single-thread SIMD). Typical 72 h rollout on a laptop: ~1.5–3 s. The model and runtime load lazily (idle prefetch or first AI-layer intent).\n"
        "- **Initial state** — live runs start from `public/data/ic_latest.json`: a 6-hourly Open-Meteo best-match analysis (IFS · GFS · ICON blend) interpolated to the mesh by `scripts/fetch_ic.py` (GitHub Action, every 12 h). Replay runs start from ERA5 analysis states bundled with verifying ERA5 truth.\n"
    )
    out.append("## Intended use & limitations\n")
    out.append(
        "- **Intended** — exploration, education and demonstration of neural weather forecasting at global scale; research on browser-side inference.\n"
        "- **Not intended** — operational forecasting, aviation, marine, agriculture or any life-safety decision. Public inputs have latencies and outages.\n"
        "- **Resolution** — 5.625° cells (~600 km at the equator); coastlines, mountains and cities are not resolved. The probe shows the model grid cell used for every AI value.\n"
        "- **Smoothing** — MSE-style training yields conditional-mean fields: extremes are damped, precipitation is spatially smooth and drizzle tends to be under-predicted at long leads.\n"
        "- **Initial-state mismatch** — live snapshots mix operational analyses, not ERA5; skill metrics were measured with ERA5 initial states. Treat live AI values as indicative.\n"
        "- **Not GraphCast** — GraphCast uses an icosahedral multi-mesh, 0.25° data, 13 pressure levels and 36 M+ parameters. AETHER-GNN borrows the encode–process–decode idea at teaching scale.\n"
        "- **Polar regions** — the grid ends at ±87.19° and has no explicit sea-ice or snow inputs.\n"
    )
    out.append("## Data provenance\n")
    out.append(
        "- ERA5 reanalysis © Copernicus Climate Change Service (C3S), accessed via the public WeatherBench 2 ERA5 Zarr store (`gs://weatherbench2/datasets/era5/1959-2023_01_10-6h-64x32_equiangular_conservative.zarr`).\n"
        "- WeatherBench 2: Rasp et al., *WeatherBench 2: A benchmark for the next generation of data-driven global weather models* (2023/2024).\n"
        "- Live initial states and probe data: Open-Meteo (CC-BY 4.0).\n"
    )
    open(os.path.join(ROOT, "MODEL_CARD.md"), "w", encoding="utf-8").write("\n".join(out))
    print("wrote MODEL_CARD.md")


if __name__ == "__main__":
    main()
