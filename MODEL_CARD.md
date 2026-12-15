# AETHER-GNN — Model Card

**Version** 1.0.0 · **Parameters** 1.82 M · **ONNX file** 7.43 MB (fp32) · **Grid** 32 × 64 equiangular lat–lon · **Step** 6 h · **Max lead** 72 h

AETHER-GNN is a compact, GraphCast-inspired neural weather model that forecasts six global surface fields up to 72 hours ahead and runs entirely in a web browser via ONNX Runtime WebAssembly. It is an independent project, **not** DeepMind's GraphCast, and is not affiliated with or endorsed by Google DeepMind.

## Architecture

- **Encoder–processor–decoder** on a 32 × 64 latitude–longitude mesh (2 048 nodes, ≈ 5.6° spacing).
- Learned neighbourhood message passing = 3×3 convolutions with **circular longitude padding** (the mesh wraps the planet) and replicated polar rows; each residual block is `GroupNorm → GELU → Conv → GroupNorm → GELU → Conv + skip`.
- **Processor at three resolutions** — 32×64, 16×32 and 8×16 — three residual blocks at the coarsest scale give a near-global receptive field; nearest-neighbour upsampling with skip connections restores local detail.
- **Inputs** — six normalised surface fields: 2 m temperature (K), mean sea-level pressure (Pa), 10 m u/v wind (m s⁻¹), total column water vapour (kg m⁻²), 6 h precipitation (m).
- **Conditioning (10 planes)** — land–sea mask, orography (km), sin/cos(latitude), sin/cos(longitude), sin/cos(day-of-year + hour), sin/cos(hour of day).
- **Output** — residual update on the normalised state; rolling the prediction back in twelve times yields the 72 h forecast.

## Training

- **Data** — ERA5 reanalysis (WeatherBench 2, 6-hourly, 32×64 equiangular, 1989–2023) via public GCS bucket.
- **Split** — train 1989-01-01 → 2017-12-31 · validation 2018-01-01 → 2019-12-31 · held-out test 2020-01-01 → 2023-01-10.

- **Objective** — cos(latitude)-weighted, variance-scaled MSE over the six targets, with extra weight on precipitation. Phase 1: one-step (6 h) teacher-forced training. Phase 2: two-step (12 h) pushforward fine-tuning from the best phase-1 weights.
- **Schedule** — AdamW, cosine learning rate with warm-up, EMA weights (decay 0.999), gradient clipping 1.0.
- **Run** — 13 one-step + 3 two-step pushforward epochs, batch sizes 48 / 32, base learning rate 0.0018; NVIDIA GTX 1650 (local run). Best validation loss: 0.3258821591734886.
- **Reproducibility** — `training/train.py` and the self-contained Kaggle notebook `training/kaggle/aether_gnn_kaggle.ipynb`.

## Evaluation

Method: Held-out 2020-01-01 → 2023-01-10 · daily 00Z initial states · ERA5 truth · cos(lat)-weighted RMSE. Every +6 h step is verified against ERA5; persistence repeats the initial state; climatology uses the 1989–2017 training mean for each calendar day.

**2 m temperature** — RMSE in °C (lower is better)

| Lead | AETHER-GNN | Persistence | Climatology |
| ---: | ---: | ---: | ---: |
| +6 h | **0.74** | 2.58 | 2.96 |
| +24 h | **1.32** | 1.73 | 2.77 |
| +48 h | **1.97** | 2.35 | 2.77 |
| +72 h | **2.50** | 2.63 | 2.77 |

**6 h precipitation** — RMSE in mm (lower is better)

| Lead | AETHER-GNN | Persistence | Climatology |
| ---: | ---: | ---: | ---: |
| +6 h | **0.44** | 0.85 | 1.25 |
| +24 h | **0.90** | 1.56 | 1.31 |
| +48 h | **1.23** | 1.72 | 1.31 |
| +72 h | **1.40** | 1.75 | 1.31 |

**Mean sea-level pressure** — RMSE in hPa (lower is better)

| Lead | AETHER-GNN | Persistence | Climatology |
| ---: | ---: | ---: | ---: |
| +6 h | **0.78** | 2.47 | 7.18 |
| +24 h | **2.34** | 5.69 | 7.15 |
| +48 h | **4.35** | 7.70 | 7.15 |
| +72 h | **6.00** | 8.51 | 7.15 |

**10 m eastward wind** — RMSE in m/s (lower is better)

| Lead | AETHER-GNN | Persistence | Climatology |
| ---: | ---: | ---: | ---: |
| +6 h | **0.61** | 1.47 | 3.50 |
| +24 h | **1.47** | 3.27 | 3.48 |
| +48 h | **2.52** | 4.04 | 3.48 |
| +72 h | **3.30** | 4.34 | 3.48 |

**10 m northward wind** — RMSE in m/s (lower is better)

| Lead | AETHER-GNN | Persistence | Climatology |
| ---: | ---: | ---: | ---: |
| +6 h | **0.62** | 1.80 | 3.65 |
| +24 h | **1.55** | 4.06 | 3.62 |
| +48 h | **2.66** | 4.75 | 3.62 |
| +72 h | **3.48** | 4.91 | 3.62 |

**Total column water vapour** — RMSE in kg/m² (lower is better)

| Lead | AETHER-GNN | Persistence | Climatology |
| ---: | ---: | ---: | ---: |
| +6 h | **0.96** | 1.79 | 5.54 |
| +24 h | **2.61** | 4.67 | 5.53 |
| +48 h | **4.11** | 6.09 | 5.53 |
| +72 h | **5.19** | 6.63 | 5.53 |

## Serving & runtime

- Exported with `torch.onnx.export` (opset 17). ONNX-vs-PyTorch parity: single step max |Δ| ≈ 4 × 10⁻⁶ in normalised units; 72 h rollout max |Δ| ≈ 4 × 10⁻⁵ (pure-Python check 0.21 s for 12 steps on CPU).
- In the browser the model runs inside a Web Worker with ORT WebAssembly (single-thread SIMD). Typical 72 h rollout on a laptop: ~1.5–3 s. The model and runtime load lazily (idle prefetch or first AI-layer intent).
- **Initial state** — live runs start from `public/data/ic_latest.json`: a 6-hourly Open-Meteo best-match analysis (IFS · GFS · ICON blend) interpolated to the mesh by `scripts/fetch_ic.py` (GitHub Action, every 12 h). Replay runs start from ERA5 analysis states bundled with verifying ERA5 truth.

## Intended use & limitations

- **Intended** — exploration, education and demonstration of neural weather forecasting at global scale; research on browser-side inference.
- **Not intended** — operational forecasting, aviation, marine, agriculture or any life-safety decision. Public inputs have latencies and outages.
- **Resolution** — 5.625° cells (~600 km at the equator); coastlines, mountains and cities are not resolved. The probe shows the model grid cell used for every AI value.
- **Smoothing** — MSE-style training yields conditional-mean fields: extremes are damped, precipitation is spatially smooth and drizzle tends to be under-predicted at long leads.
- **Initial-state mismatch** — live snapshots mix operational analyses, not ERA5; skill metrics were measured with ERA5 initial states. Treat live AI values as indicative.
- **Not GraphCast** — GraphCast uses an icosahedral multi-mesh, 0.25° data, 13 pressure levels and 36 M+ parameters. AETHER-GNN borrows the encode–process–decode idea at teaching scale.
- **Polar regions** — the grid ends at ±87.19° and has no explicit sea-ice or snow inputs.

## Data provenance

- ERA5 reanalysis © Copernicus Climate Change Service (C3S), accessed via the public WeatherBench 2 ERA5 Zarr store (`gs://weatherbench2/datasets/era5/1959-2023_01_10-6h-64x32_equiangular_conservative.zarr`).
- WeatherBench 2: Rasp et al., *WeatherBench 2: A benchmark for the next generation of data-driven global weather models* (2023/2024).
- Live initial states and probe data: Open-Meteo (CC-BY 4.0).
