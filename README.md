# AETHER — an AI weather intelligence globe

**Hover the planet. Switch the atmosphere. Run a GraphCast-inspired neural weather forecast in your browser.**

AETHER is a static, open-source weather instrument for the web, built as a response to the first project in [this ML-projects reel](https://www.instagram.com/p/Dg7u38VoAI_/): *forecast the weather with DeepMind-style AI*. Instead of a notebook that stops at a chart, it turns a real reanalysis-trained neural network into something you can drag, hover and scrutinise on a 3D globe.

<p align="center">
  <img src="docs/media/hero.jpg" alt="AETHER — live weather globe with the probe panel" width="100%" />
</p>

**Live:** [avdh512.github.io/aether-weather](https://avdh512.github.io/aether-weather/) · [aether-globe.surge.sh](https://aether-globe.surge.sh/) · **Source:** [github.com/Avdh512/aether-weather](https://github.com/Avdh512/aether-weather)

---

## What it does

| | |
| --- | --- |
| **Hover-probe** | Move the cursor anywhere on the globe. After a 150 ms settle the right-hand instrument reads live conditions for that coordinate — place name, local time, temperature, weather glyph, wind with a compass arrow, humidity, pressure, cloud cover, precipitation, feels-like, and a 24-hour temperature + rain chart you can scrub. Click to pin; `Esc` releases. |
| **Switch the atmosphere (hover = preview, click = lock)** | `Earth` (Esri satellite mosaic) · `True Color` (NASA GIBS / VIIRS daily swath) · `Radar` (RainViewer 10-minute frames, last 2 h, with a timeline rail) · `Wind` (Windy-style filled wind-speed map + dense animated particles from a 390-point GFS grid) · **`AI Temp` / `AI Rain` / `AI Wind`** (AETHER-GNN forecasts, +0 to +72 h). |
| **Neural forecast, on-device** | The three amber **AI forecast** layers run a 1.8 M-parameter neural weather model in a Web Worker using ONNX Runtime WebAssembly. It rolls the global atmosphere forward twelve 6-hour steps (+72 h) in 1–2 seconds on a laptop — no prediction server, no API key. `AI Wind` drives the same particle engine from the model's predicted u/v wind, and every AI view prints an **AETHER-GNN briefing**: a short forecast summary generated from the 72-hour trajectory at the probed cell. |
| **Compare with real operational models** | Hover any point in an AI layer: the chart plots AETHER-GNN against **ECMWF IFS** and **GFS** point forecasts (via Open-Meteo) for the same 72 hours, for temperature or 6-hour rainfall. |
| **Verified replay cases** | The `Init: Live ⇄` control on the forecast rail cycles between the live snapshot and three held-out 2022 ERA5 cases (UK heatwave, Hurricane Ian, North American blizzard). Replays carry verifying ERA5 analysis, so the probe and chart show AETHER-GNN against truth at the hovered point. |
| **Method sheet** | The top-bar chip (`AETHER-GNN · …`) or **Method** opens the model card: architecture, the training curve (train/val loss per epoch with the pushforward phase shaded), held-out RMSE tables vs persistence and climatology, live layer sources, keyboard reference. |
| **Search** | `/` or the search box flies the globe to any city (Open-Meteo geocoding), pins it and reads its weather. |
| **Mobile** | Two-row dock with all six layers, globe re-framed above a scrollable probe sheet, time rail that yields to the probe, 44 px targets. |

---

## Where the machine learning is

<p align="center">
  <img src="docs/media/ai-temp.jpg" alt="AETHER-GNN 72-hour temperature forecast draped on the globe" width="100%" />
</p>

**AETHER-GNN** lives in `training/` and `src/ai*.js`. It is a compact, GraphCast-*inspired* encoder–processor–decoder network:

* **Mesh** — 32 × 64 equiangular latitude–longitude grid (2 048 nodes, ~5.6° cells). Convolutions act as learned neighbourhood message passing with circular longitude padding, so the mesh wraps around the planet.
* **Processor** — three resolutions (32×64 → 16×32 → 8×16), residual blocks with GroupNorm + GELU. The coarsest level gives a near-global receptive field; skip connections carry local detail back up.
* **Inputs** — six surface fields: 2 m temperature, mean sea-level pressure, 10 m u/v wind, total column water vapour, 6-hour precipitation. Ten conditioning planes: land–sea mask, orography (km), sin/cos latitude, sin/cos longitude, day-of-year sin/cos, hour-of-day sin/cos.
* **Output** — a residual update on the normalised state. Feeding the prediction back in gives an autoregressive 72-hour forecast at 6-hour steps.
* **Training** — 1989–2017 ERA5 reanalysis (WeatherBench 2, public GCS bucket), validated on 2018–2019. Phase 1: one-step 6 h objective; Phase 2: two-step (12 h) pushforward fine-tuning. Loss: cos(latitude)-weighted, variance-scaled MSE with extra weight on precipitation. AdamW + EMA + cosine schedule.
* **Serving** — exported to ONNX (7.4 MB fp32); the browser loads it lazily in a worker and runs it with ORT WebAssembly (single-thread SIMD). Live runs start from a 6-hourly global analysis snapshot (`scripts/fetch_ic.py`, refreshed by a GitHub Action) or from bundled ERA5 replay states.
* **Three ML views from one rollout** — `AI Temp` (2 m temperature heat field with isotherms), `AI Rain` (6-hour precipitation), `AI Wind` (10 m wind-speed field + animated particles), each scrubbable over +0…+72 h and compared against ECMWF IFS and GFS on the probe chart. A local, template-generated **AETHER-GNN briefing** turns the 72-hour trajectory at the hovered cell into two plain-language sentences, and the Method sheet plots the actual training curve.

### Held-out 2020–2022 results (ERA5 truth, cos(lat)-weighted RMSE, 1 088 daily 00Z initial states)

| Lead | 2 m temperature · AETHER / persistence / climatology (°C) | 6 h precipitation · AETHER / persistence / climatology (mm) |
| ---: | :---: | :---: |
| +6 h | **0.74** / 2.58 / 2.96 | **0.44** / 0.85 / 1.25 |
| +24 h | **1.32** / 1.73 / 2.77 | **0.90** / 1.56 / 1.31 |
| +48 h | **1.97** / 2.35 / 2.77 | **1.23** / 1.72 / 1.31 |
| +72 h | **2.50** / 2.63 / 2.77 | **1.40** / 1.75 / 1.31 |

AETHER-GNN beats both baselines at every lead for temperature, wind (u10/v10), MSL pressure and column water vapour; for rainfall it beats persistence everywhere and climatology out to +48 h (climatology edges ahead at +72 h). The full six-variable table is in [MODEL_CARD.md](MODEL_CARD.md). Training ran locally on a GTX 1650 (65 min, 13 one-step + 3 pushforward epochs); the same code is packaged as a Kaggle notebook for a free GPU run with more epochs.

> **Wind map.** The `Wind` layer is a proper meteorological wind map: a filled 10 m wind-speed field (calm → transparent, gale → magenta) with 4 m/s isotachs, draped over the globe, plus 450–2600 Windy-style particles advected through the bilinearly interpolated wind field on a canvas synced to the globe's projection. `AI Wind` feeds the same engine from AETHER-GNN's predicted wind at the selected lead.

**Honest limits.** AETHER-GNN is *not* DeepMind's GraphCast and is not affiliated with or endorsed by Google DeepMind. It is an independent teaching-scale reimplementation of the same ideas at ~5.6° resolution; forecasts are smoothed by the MSE-style objective, precipitation is a conditional mean, and the live initial state is an Open-Meteo best-match analysis interpolated to the mesh, not ERA5. It is not for aviation, marine or life-safety decisions.

📄 Full [MODEL_CARD.md](MODEL_CARD.md) · notebook: [`training/kaggle/aether_gnn_kaggle.ipynb`](training/kaggle/aether_gnn_kaggle.ipynb) (runs on a free Kaggle GPU: [kaggle.com/code/demonislive/aether-gnn-training](https://www.kaggle.com/code/demonislive/aether-gnn-training))

---

## Data sources (all keyless)

| Layer / feature | Source | Notes |
| --- | --- | --- |
| Base globe | Esri World Imagery + World Boundaries & Places | cloud-free satellite mosaic, labels |
| True Color | NASA EOSDIS GIBS — VIIRS SNPP CorrectedReflectance | latest published daily swath (date resolved automatically; daylight-only, swath gaps are real) |
| Radar | RainViewer public weather-maps API | past 2 h in 10-minute frames; falls back to NASA GIBS GPM IMERG if RainViewer is unavailable |
| Wind map | NOAA GFS via Open-Meteo (13 × 30 = 390 points, 12° grid) | filled wind-speed field + canvas particles; interpolated, cached 25 min. AI Wind uses AETHER-GNN's 32 × 64 predicted wind instead |
| Live probe + 24 h chart + ECMWF/GFS comparison | Open-Meteo forecast API | best-match blend; comparison uses `ecmwf_ifs025` and `gfs_seamless` |
| Place names / city search | BigDataCloud reverse geocode, Open-Meteo geocoding | cached |
| AETHER-GNN training | ERA5 reanalysis via WeatherBench 2 (Copernicus C3S) | 6-hourly, 32 × 64 equiangular, 1989–2023 |

---

## Repository layout

```
├─ index.html                  app shell + inline SVG sprite
├─ src/
│  ├─ main.js                  orchestrator: hover probe, mode switching, rail, charts, sheet
│  ├─ globe.js                 MapLibre globe: layers, framing, AI image overlay, wind
│  ├─ ai.js / ai-worker.js     AETHER-GNN engine + ONNX WebAssembly worker
│  ├─ weather.js               Open-Meteo, RainViewer, GIBS, geocoding clients + caches
│  ├─ charts.js                SVG line/bar chart with pointer + keyboard scrubbing
│  ├─ color.js                 temperature/rain/wind ramps + Mercator field renderer
│  ├─ windmap.js               bilinear wind field + Windy-style particle layer (canvas)
│  ├─ icons.js                 hand-drawn weather / AI glyphs
│  └─ styles.css               design system (Impeccable world: Observability / Tortuga)
├─ public/
│  ├─ models/aether_gnn.onnx   trained model (ONNX, fp32)
│  ├─ models/model_card.json   normalisation, static fields, metrics, training metadata
│  ├─ data/ic_latest.json      live 6-hourly initial state (refreshed by Action)
│  ├─ data/replay_*.json       three 2022 replay cases with ERA5 truth
│  └─ ort/                     dev-only copy of ORT's WASM loader
├─ scripts/
│  ├─ fetch_ic.py              snapshot latest analysis → public/data/ic_latest.json
│  └─ qa.mjs / shots.mjs       Playwright visual QA helpers
├─ training/
│  ├─ download_era5.py         parallel ERA5 / WeatherBench 2 downloader
│  ├─ model.py data.py train.py
│  ├─ evaluate_export.py       test rollouts, ONNX export, model card, replay cases
│  ├─ make_kaggle_notebook.py  builds the self-contained Kaggle notebook
│  └─ kaggle/                  notebook + kernel metadata
├─ .github/workflows/          deploy.yml (GitHub Pages) · update-ic.yml (every 12 h)
├─ DESIGN.md                   design direction, tokens, interaction & performance rules
└─ MODEL_CARD.md               model documentation & evaluation
```

---

## Run it locally

```bash
npm ci
npm run dev        # http://127.0.0.1:5173
npm run build      # static build → dist/
npm run preview    # serve the production build on :4173
```

Requirements: Node 22+ (tested on 24). No API keys or `.env` needed.

Refresh the live initial state by hand (takes ~4 min because it politely paces 2 048 locations under Open-Meteo's free limits):

```bash
python scripts/fetch_ic.py
```

## Retrain from scratch

```bash
python -m venv .venv && .venv/Scripts/activate      # Windows; use bin/ on macOS/Linux
pip install torch --index-url https://download.pytorch.org/whl/cu126
pip install -r training/requirements.txt

python training/download_era5.py --start 1989-01-01 --end 2023-01-11   # ~2.4 GB
python training/train.py --epochs1 13 --epochs2 3 --batch1 48 --batch2 32 --lr 1.8e-3 --out training/runs/aether_gnn
python training/evaluate_export.py --ckpt training/runs/aether_gnn/final.pt
```

On a bigger GPU (or a free Kaggle T4) use the bundled notebook instead — `training/make_kaggle_notebook.py` regenerates it from the same sources:

```bash
kaggle kernels push -p training/kaggle
```

## Deploy

* **GitHub Pages** — push to `main`; `.github/workflows/deploy.yml` builds and publishes `dist/` (relative asset URLs, so it works from a project sub-path).
* **Surge** — `npm run build && npx surge ./dist <your-domain>.surge.sh` (this repo is mirrored at [aether-globe.surge.sh](https://aether-globe.surge.sh/))
* **Live analysis snapshots** — `.github/workflows/update-ic.yml` runs `scripts/fetch_ic.py` at 00:22 and 12:22 UTC and commits `public/data/ic_latest.json`; Pages redeploys automatically.
* **Previews at unusual zoom** — some embedded preview panes render pages at a tiny device-pixel-ratio (e.g. 31%). AETHER detects this and shows a notice pointing to a normal browser tab; external browsers and phones render full size.
* **QA** — `node scripts/e2e.mjs <url>` runs 31 Playwright checks (hover preview, wind map + particles, keyboard mode switch, on-device rollout, AI briefing, AI Wind, replay verification, pin/unpin, search, model card, console errors); `node scripts/shots.mjs <scenario>` captures screenshots.

---

## Design

The interface follows the **Observability (Tortuga)** world from the [Impeccable gallery](https://impeccable.style/gallery/): warm paper, ink, cobalt and a single signal amber; Archivo display type; mono telemetry; hairline rules; honest captions. No dark cockpit, no fake terminal. Tokens, interaction table and the performance budget are documented in [DESIGN.md](DESIGN.md).

## Credits & licences

* Code: MIT — see [LICENSE](LICENSE).
* ERA5 data © Copernicus Climate Change Service (C3S), distributed through WeatherBench 2 (Google Research).
* Esri World Imagery & Reference layers © Esri, Maxar, Earthstar Geographics and contributors; NASA GIBS imagery courtesy NASA EOSDIS; radar © RainViewer; Open-Meteo forecast data under CC-BY 4.0; place names by BigDataCloud.
* GraphCast is a model by Google DeepMind. AETHER-GNN is an independent reimplementation of its ideas and is not affiliated with or endorsed by Google DeepMind.
