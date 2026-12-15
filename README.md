<div align="center">

<img src="docs/media/banner.png" alt="AETHER — See the sky before it happens. Hover the planet. Switch the atmosphere." width="100%" />

# AETHER

**An AI weather intelligence globe.** Hover the planet to read live weather at your cursor, switch the atmosphere between satellite, radar, a Windy-style wind map and three neural-forecast layers — and run a GraphCast-inspired weather model right inside your browser.

[![Live · Surge](https://img.shields.io/badge/LIVE-aether--globe.surge.sh-1c3d8f?style=flat-square)](https://aether-globe.surge.sh/)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-avdh512.github.io%2Faether--weather-1c3d8f?style=flat-square&logo=github&logoColor=white)](https://avdh512.github.io/aether-weather/)
[![License](https://img.shields.io/badge/license-MIT-0f1a30?style=flat-square)](LICENSE)
[![Model](https://img.shields.io/badge/AETHER--GNN-1.82M%20params-f6b51e?style=flat-square)](MODEL_CARD.md)
[![QA](https://img.shields.io/badge/Playwright-31%2F31%20checks%20pass-0f1a30?style=flat-square&logo=playwright&logoColor=white)](scripts/e2e.mjs)
[![Data](https://img.shields.io/badge/trained%20on-ERA5%20%C2%B7%20WeatherBench%202-f6b51e?style=flat-square)](training/)

**[▶ Open the live app](https://aether-globe.surge.sh/)** · [GitHub Pages mirror](https://avdh512.github.io/aether-weather/) · [Model card](MODEL_CARD.md) · [Design notes](DESIGN.md) · [Kaggle notebook](https://www.kaggle.com/code/demonislive/aether-gnn-training)

<img src="docs/media/hero.jpg" alt="AETHER — live weather globe with the hover probe reading Bilma, Niger" width="100%" />

<sub>Live hover probe · real Open-Meteo data · 1440 × 900</sub>

</div>

---

## What this is

This is a response to the **first project in [this ML-projects reel](https://www.instagram.com/p/Dg7u38VoAI_/)** — *“Forecast the weather with DeepMind’s AI.”* Instead of stopping at a notebook, it turns a real ERA5-trained neural network into a piece of weather intelligence you can drag, hover and interrogate on a 3D globe. It takes inspiration from [God’s Eye View](https://github.com/bilawalsidhu/gods-eye-view) for the live-planet feel, and its visual language from the **Observability (Tortuga)** world in the [Impeccable gallery](https://impeccable.style/gallery/) — warm paper, ink, cobalt and a single signal amber.

No API keys. No prediction server. Every number is real and every layer names its source.

---

## The 30-second tour

| Do this | What happens |
| --- | --- |
| **Move the mouse across the globe** | A reticle follows the cursor and the right-hand instrument fills with live conditions for that coordinate after a 150 ms settle: place name, local time, temperature, weather glyph, wind with a compass arrow, humidity + dew point, pressure, cloud cover, precipitation, feels-like, and a scrubable **Next 24 hours** chart. Click (or hit *Pin*) to lock a spot; `Esc` releases it. |
| **Hover the layer buttons, then click** | Hovering a dock button previews that atmosphere instantly; leaving reverts; clicking locks it. Keys `1`–`7` work too. |
| **Press `3` — Radar** | RainViewer’s last two hours in 10-minute frames over the satellite mosaic, with a radar timeline rail. Hover frames to scrub, click to lock, Space toggles play. Falls back to NASA GPM IMERG if RainViewer is unavailable. |
| **Press `4` — Wind** | A proper wind map: a filled 10 m wind-speed field with 4 m/s isotachs plus hundreds of Windy-style particles tracing the flow. A 390-point GFS grid behind it. |
| **Press `5` — AI Temp** | The globe washes into AETHER-GNN’s 72-hour 2 m temperature forecast with isotherms. The amber rail scrubs +0 … +72 h (hover = preview, click = lock). The panel shows the model readout at the hovered grid cell, six model metrics, a generated **AETHER-GNN briefing**, and a 72-hour chart comparing AETHER-GNN with **ECMWF IFS** and **GFS**. |
| **Press `6` — AI Rain** | The same rollout’s 6-hour precipitation field. Flip the chart toggle to Rain (or check the replay truth). |
| **Press `7` — AI Wind** | The same rollout’s predicted 10 m wind drives the wind-speed heat map **and** the particle engine, scrubbed by forecast lead instead of radar time. |
| **Click `Init: Live ⇄` on the rail** | Cycles the neural initial state: the live analysis snapshot ↔ three held-out 2022 ERA5 replay cases (*Heatwave*, *Hurricane Ian*, *Blizzard*). Replays carry verifying ERA5 analysis, so the probe and chart plot **AETHER against truth** at the hovered point. |
| **Press `/` and search “Kyoto”** | The globe flies to the city, pins it and reads its weather. |
| **Open `Method`** (or the `AETHER-GNN · …` status chip) | The full model card sheet: architecture, the training curve with the pushforward phase shaded, held-out RMSE tables against persistence and climatology, live layer sources and keyboard shortcuts. |

<div align="center">
<table>
<tr>
<td width="50%"><img src="docs/media/wind.jpg" alt="Wind map — filled wind-speed field with animated particles" /><br /><sub><b>Wind</b> · filled 10 m wind-speed map + particles · GFS, 390 points</sub></td>
<td width="50%"><img src="docs/media/ai-temp.jpg" alt="AETHER-GNN 72-hour temperature forecast on the globe" /><br /><sub><b>AI Temp</b> · AETHER-GNN +24 h vs ECMWF IFS and GFS at the hovered cell</sub></td>
</tr>
<tr>
<td><img src="docs/media/ai-wind.jpg" alt="AI Wind — the neural network's wind field driving the particle engine" /><br /><sub><b>AI Wind</b> · the model’s u/v wind at +24 h, same particle engine</sub></td>
<td><img src="docs/media/method.jpg" alt="Method sheet with held-out RMSE tables and training curve" /><br /><sub><b>Method</b> · real held-out RMSE tables and the training curve</sub></td>
</tr>
</table>
</div>

---

## Where the machine learning is

AETHER-GNN lives in [`training/`](training) and [`src/ai.js`](src/ai.js) + [`src/ai-worker.js`](src/ai-worker.js). Three amber layers, one rollout.

### The model

- **GraphCast-inspired encoder–processor–decoder** on a **32 × 64** equiangular latitude–longitude mesh (2 048 nodes, ≈ 5.6° cells). 3×3 convolutions with circular longitude padding act as learned neighbourhood message passing, so the mesh wraps around the planet.
- **Multi-scale processor** — residual blocks at 32×64 → 16×32 → 8×16, then nearest-neighbour upsampling with skip connections back to 32×64. 1.82 M parameters, 7.4 MB ONNX (fp32).
- **Six inputs** — 2 m temperature, mean sea-level pressure, 10 m u/v wind, total column water vapour, 6 h precipitation. **Ten conditioning planes** — land–sea mask, orography (km), sin/cos latitude, sin/cos longitude, day-of-year sin/cos, hour-of-day sin/cos.
- **Residual prediction** — the network outputs a normalised update; feeding it back in twelve times gives a 72-hour forecast at 6-hour steps.
- **Trained on real data** — **ERA5 reanalysis via WeatherBench 2** (public Google Cloud bucket; 1989–2017 train, 2018–2019 validation, 2020–2022 held-out test). Loss: cos(latitude)-weighted, variance-scaled MSE with extra weight on precipitation. Phase 1: one-step 6 h objective; Phase 2: two-step (12 h) pushforward fine-tune. AdamW, cosine schedule, EMA weights.
- **Served on-device** — exported to ONNX (opset 17, PyTorch↔ONNX parity 4 × 10⁻⁶ per step), loaded lazily in a Web Worker and executed with ONNX Runtime WebAssembly. A full 72-hour global rollout takes **~1.1–2.5 s** on a laptop.

### Held-out 2020–2022 results

ERA5 truth · 1 088 daily 00Z initial states · cos(lat)-weighted RMSE (lower is better, best in bold):

| Lead | 2 m temperature · AETHER / persistence / climatology (°C) | 6 h precipitation · AETHER / persistence / climatology (mm) |
| ---: | :---: | :---: |
| +6 h | **0.74** / 2.58 / 2.96 | **0.44** / 0.85 / 1.25 |
| +24 h | **1.32** / 1.73 / 2.77 | **0.90** / 1.56 / 1.31 |
| +48 h | **1.97** / 2.35 / 2.77 | **1.23** / 1.72 / 1.31 |
| +72 h | **2.50** / 2.63 / 2.77 | **1.40** / 1.75 / **1.31** |

AETHER-GNN beats both baselines at every lead for temperature, MSL pressure, both wind components and column water vapour; for rainfall it beats persistence everywhere and climatology out to +48 h (climatology edges ahead at +72 h). The full six-variable table, training details and limitations are in [MODEL_CARD.md](MODEL_CARD.md).

### More than a heat map

- **Compare with operational models** — hover any point in an AI layer to plot AETHER-GNN against **ECMWF IFS** and **GFS** point forecasts for the same 72 hours, for temperature or 6-hour rainfall.
- **Verified replays** — three 2022 extreme events (`Heatwave`, `Hurricane Ian`, `Blizzard`) ship with ERA5 initial states *and* verifying truth, so you can check the AI forecast against what actually happened at any hovered grid cell (e.g. `+24h lead · cell 14.1°N 28.1°E · ERA5 truth 25.6° (Δ +1.9)`).
- **AETHER-GNN briefing** — a deterministic, plain-language summary generated from the 72-hour trajectory at the probed cell: trend, peak, rain timing and the active lead’s numbers.
- **AI Wind** — the rollout’s predicted `u10`/`v10` drive the heat map **and** the Windy-style particle engine; switching lead scrubs the neural wind field from analysis to +72 h.
- **Training curve** — the Method sheet plots the actual train/validation loss per epoch (val 0.44 → 0.33) with the pushforward phase shaded.
- **Reproducible** — `training/train.py` locally, or the self-contained [Kaggle notebook](training/kaggle/aether_gnn_kaggle.ipynb) on a free GPU: [kaggle.com/code/demonislive/aether-gnn-training](https://www.kaggle.com/code/demonislive/aether-gnn-training).

> **Honest limits.** AETHER-GNN is *not* DeepMind’s GraphCast and is not affiliated with or endorsed by Google DeepMind. It is an independent teaching-scale reimplementation of the same ideas at ~5.6° resolution; MSE-style training smooths extremes and precipitation; live runs start from an Open-Meteo best-match analysis snapshot interpolated to the mesh, not ERA5. Not for aviation, marine or life-safety decisions.

---

## Data sources — all keyless

| Layer / feature | Source | Notes |
| --- | --- | --- |
| Base globe | Esri World Imagery + World Boundaries & Places | cloud-free satellite mosaic + labels |
| True Color (`2`) | NASA EOSDIS GIBS — VIIRS SNPP CorrectedReflectance | latest published daily swath, date resolved automatically; daylight-only, swath gaps are real |
| Radar (`3`) | RainViewer public weather-maps API | past 2 h in 10-minute frames; falls back to NASA GIBS GPM IMERG if unavailable |
| Wind (`4`) | NOAA GFS via Open-Meteo — 13 × 30 = 390 points, 12° grid | filled wind-speed field + canvas particles; interpolated, cached 25 min |
| Live probe, 24 h chart, ECMWF/GFS comparison | Open-Meteo forecast API | best-match blend; comparison uses `ecmwf_ifs025` and `gfs_seamless` |
| Place names / city search | BigDataCloud reverse geocode · Open-Meteo geocoding | cached |
| AI forecast | AETHER-GNN (this repo) | starts from `public/data/ic_latest.json` — a 6-hourly Open-Meteo best-match analysis snapshot refreshed by a GitHub Action — or a bundled ERA5 replay |
| Training | ERA5 reanalysis via WeatherBench 2 (Copernicus C3S) | 6-hourly, 32 × 64 equiangular, 1989–2023 |

---

## Run it locally

```bash
npm ci
npm run dev        # http://127.0.0.1:5173
npm run build      # static build → dist/
npm run preview    # serve the production build on :4173
```

Node 22+ (tested on 24). No `.env`, no keys. Refresh the live initial state by hand (≈ 4 min; politely paced under Open-Meteo’s free quota):

```bash
python scripts/fetch_ic.py
```

### Retrain from scratch

```bash
python -m venv .venv && .venv/Scripts/activate        # Windows; bin/ on macOS/Linux
pip install torch --index-url https://download.pytorch.org/whl/cu126
pip install -r training/requirements.txt

python training/download_era5.py --start 1989-01-01 --end 2023-01-11      # ~2.4 GB from WeatherBench 2
python training/train.py --epochs1 13 --epochs2 3 --batch1 48 --batch2 32 --lr 1.8e-3 --out training/runs/aether_gnn
python training/evaluate_export.py --ckpt training/runs/aether_gnn/final.pt
python scripts/write_model_card.py
```

The shipped model was trained locally on a GTX 1650 in 65 minutes; for a free GPU run, push the bundled notebook (`training/make_kaggle_notebook.py` regenerates it):

```bash
kaggle kernels push -p training/kaggle      # 24 one-step + 6 pushforward epochs on a T4/P100
```

### Deploy

| Target | How |
| --- | --- |
| **GitHub Pages** | Push to `main` — [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) builds and publishes `dist/` (relative asset paths, works from `/aether-weather/`). Live at [avdh512.github.io/aether-weather](https://avdh512.github.io/aether-weather/). |
| **Surge** | `npm run build && npx surge ./dist aether-globe.surge.sh` → live at [aether-globe.surge.sh](https://aether-globe.surge.sh/). |
| **Live snapshots** | [`.github/workflows/update-ic.yml`](.github/workflows/update-ic.yml) runs `scripts/fetch_ic.py` at 00:22 and 12:22 UTC and commits `public/data/ic_latest.json`; Pages redeploys automatically. |

### Quality checks

```bash
node scripts/e2e.mjs https://aether-globe.surge.sh/   # 31 Playwright checks on the live app
node scripts/shots.mjs ai                              # screenshot scenarios: home, hover, radar, wind, ai, aiwind, method, search, mobile
node scripts/banner.mjs                                # regenerate the README banner
```

The 31 checks cover: auto-probe + live chart, hover preview + revert, radar rail, 390-point wind field + painted particles, keyboard layer switching, on-device 72 h rollout, AI readout, ECMWF/GFS legend, 13 lead ticks, generated briefing, AI Wind + particles, lead preview/lock, chart tooltip, rain toggle, replay init cycling + ERA5 verification, pin/unpin, model-card tables + runtime stats, search fly-to + pin, and zero page/console errors.

---

## Repository map

<details open>
<summary><b>Click to expand the file tree</b></summary>

```text
├─ index.html                  app shell + inline SVG sprite
├─ src/
│  ├─ main.js                  orchestrator: hover probe, mode switching, rail, charts, briefing, sheet
│  ├─ globe.js                 MapLibre globe: layers, framing, wind heat + AI image overlays, pin
│  ├─ ai.js / ai-worker.js     AETHER-GNN engine + ONNX WebAssembly worker
│  ├─ windmap.js               bilinear wind field + Windy-style particle layer (canvas)
│  ├─ weather.js               Open-Meteo, RainViewer, GIBS, geocoding clients + caches
│  ├─ charts.js                SVG line/bar chart with pointer + keyboard scrubbing
│  ├─ color.js                 temperature / rain / wind ramps + Mercator field renderer
│  ├─ icons.js                 hand-drawn weather, AI and UI glyphs
│  └─ styles.css               design system (Impeccable world: Observability / Tortuga)
├─ public/
│  ├─ models/aether_gnn.onnx   trained model (ONNX fp32, 7.4 MB)
│  ├─ models/model_card.json   normalisation, static fields, metrics, training metadata + curve
│  ├─ data/ic_latest.json      live 6-hourly initial state (refreshed by Action)
│  ├─ data/replay_*.json       three 2022 replay cases with ERA5 truth
│  ├─ favicon.svg · og.png     icon + social preview
│  └─ ort/                     dev-only ONNX Runtime WASM loader (created by postinstall)
├─ scripts/
│  ├─ fetch_ic.py              snapshot latest analysis → public/data/ic_latest.json
│  ├─ write_model_card.py      render MODEL_CARD.md from model_card.json
│  ├─ qa.mjs · shots.mjs · e2e.mjs · og.mjs · banner.mjs   Playwright QA + media tools
│  └─ copy-ort.mjs             postinstall helper
├─ training/
│  ├─ download_era5.py         parallel ERA5 / WeatherBench 2 downloader
│  ├─ model.py · data.py · train.py
│  ├─ evaluate_export.py       test rollouts, ONNX export, model card, replay cases
│  ├─ make_kaggle_notebook.py  builds the self-contained Kaggle notebook
│  └─ kaggle/                  notebook + kernel metadata
├─ .github/workflows/          deploy.yml (GitHub Pages) · update-ic.yml (every 12 h)
├─ docs/media/                 README banner + screenshots
├─ DESIGN.md                   design direction, tokens, interaction & performance rules
├─ MODEL_CARD.md               model documentation & evaluation
└─ LICENSE                     MIT
```

</details>

---

## Design

The interface follows the **Observability (Tortuga)** world from the [Impeccable gallery](https://impeccable.style/gallery/): warm paper `#F2EFE7`, ink `#0F1A30`, cobalt `#1C3D8F`, one signal amber `#F6B51E`; Archivo for display, Instrument Sans for UI, Instrument Serif italic for one editorial lead, JetBrains Mono for telemetry; hairline rules, 1.5 px ink borders, hard offset shadows and honest captions. No dark cockpit, no fake terminal. Tokens, the interaction table (pointer · keyboard · touch) and the performance budget are in [DESIGN.md](DESIGN.md).

**Performance notes:** the ONNX Runtime + model load lazily in a Web Worker; the worker is a separate 77 KB (25 KB gzip) chunk; WASM is a fingerprinted asset (~3.9 MB gzipped on the wire); GIBS date probing runs in parallel batches; probes use stale-while-revalidate cached by 0.5° cell; the wind heat field is rendered once per field, particles run on one canvas with `prefers-reduced-motion` fallback.

---

## Credits & licences

- Code: **MIT** — see [LICENSE](LICENSE).
- ERA5 data © Copernicus Climate Change Service (C3S), via WeatherBench 2 (Google Research); Rasp et al., *WeatherBench 2* (2023/2024).
- Esri World Imagery & Reference layers © Esri, Maxar, Earthstar Geographics and contributors · NASA GIBS imagery courtesy NASA EOSDIS · radar © RainViewer · forecast data © Open-Meteo (CC-BY 4.0) · place names by BigDataCloud.
- GraphCast is a model by Google DeepMind. AETHER-GNN is an independent reimplementation of its ideas and is not affiliated with or endorsed by Google DeepMind.

<div align="center">
<sub>Built with Vite · MapLibre GL JS · ONNX Runtime Web · Three decades of weather, in a browser tab.</sub>
</div>
