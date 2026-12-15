# AETHER — Design Direction

**Impeccable world: Observability (Tortuga)** — from the [Impeccable gallery](https://impeccable.style/gallery/), transposed from a tracing landing page onto a live weather instrument.

---

## Why Tortuga, and what we borrowed

Tortuga is the closest world in the gallery to what AETHER is: a technical instrument that explains a complex system through evidence, not hype. Its voice is blunt, precise and quietly confident; its surface is a warm paper "report", not a dark cockpit. The first dark build of AETHER read as generic sci-fi and buried the data — so the whole chrome was rebuilt in the Tortuga language while the globe kept its own cinematic satellite imagery.

**Borrowed:**

| Tortuga trait | How it appears in AETHER |
| --- | --- |
| Warm paper canvas (`#F2EFE7`) | Page ground, sheet, top-bar fades, card surfaces |
| Ink + one deep blue + one signal amber | Ink `#0F1A30`, Cobalt `#1C3D8F`, Amber `#F6B51E` |
| Poster-weight grotesque display | Archivo 800 for the probe city, temperature, sheet titles, wordmark |
| Mono telemetry labels | JetBrains Mono for coordinates, lead times, metric labels, units, footnotes |
| Hairline rules and honest captions | Metric table dividers, data-source footer, "observed 17:15 local", "12 steps · 2.5 s on device" |
| Crisp bordered cards with hard offset shadows | Probe panel, dock, rail, hint, method sheet (1.5 px ink border + `5px 5px 0` shadow) |
| Colour-blocked states | Observed layers = cobalt active pill · AI forecast = amber block with ink text |
| Editorial serif accent | Instrument Serif italic for the one leading paragraph in Method |

**Left behind:** the fake terminal, the install CTA, the marketing hero, and any dark-mode default.

---

## Design tokens

```
--paper      #F2EFE7   page ground
--paper-2    #FAF8F2   chart / recessed surfaces
--card       #FDFCF8   panels
--card-2     #F5F1E7   metric cells
--ink        #0F1A30   primary text, borders (#101B33)
--ink-2      #2C3B58   secondary text
--ink-3      #5D6C85   labels, captions
--ink-4      #8E99AB   faintest text
--cobalt     #1C3D8F   observed-active, charts, links
--cobalt-soft#E3EAF8   hovers, glyph tiles, highlight columns
--amber      #F6B51E   AI / signal accent, pin, rain bars
--amber-ink  #7A5000   amber text on light
--amber-soft #FCF0D2   AI group background
--red        #D0483B   pinned indicator only
```

**Type:** Archivo Variable (display 750–800) · Instrument Sans Variable (UI 450–650) · Instrument Serif italic (one editorial lead) · JetBrains Mono Variable (telemetry 500–700).

**Shape:** cards 18–20 px radius · buttons/inputs 8–11 px · chips 8 px. Borders are always 1.5 px solid ink; shadows are hard offset on paper, never blurred glass.

**Motion:** 180–260 ms, `cubic-bezier(.22,.61,.36,1)`. Hover previews are instant state changes, not animations. Globe idle spin stops on first interaction. `prefers-reduced-motion` disables spinning, pings and tweens.

---

## Interaction model (hover-first, with parity)

| Action | Pointer | Keyboard | Touch |
| --- | --- | --- | --- |
| Read weather at a point | Move across the globe; probe updates after 150 ms settle (stale-while-revalidate) | — | Tap → pin + probe |
| Pin / lock a place | Click the globe, the Pin chip or a search result | `/` search, Enter to pin | Tap globe / result |
| Switch atmosphere | **Hover** a dock mode = live preview; click = lock | Focus = preview; Enter/Space or `1–7` = lock | Tap once = preview, tap again = lock |
| Scrub time | **Hover** rail ticks = preview lead / radar frame; click = lock | `←` `→`, Home/End on the rail; Space toggles radar play | Drag / tap ticks |
| Compare models | Hover the chart; Temp/Rain segmented toggle | Chart is focusable, arrows scrub hours | Tap chart |
| Initial state | "Init: Live ⇄" cycles live snapshot ↔ replay cases | Tab + Enter | Tap |
| Wind map | `Wind` = observed GFS field + particles; `AI Wind` = AETHER-GNN predicted wind + particles; both follow every lead tick | `4` / `7` | Tap the amber AI Wind button |
| Method & model card | Method button, the `AETHER-GNN · …` status chip, or `M` | Esc closes | Info button |

The reticle (white ring + amber inner ring + amber dot) replaces the cursor on the canvas; coordinates readout lives bottom-left; the probe panel never shows an empty flash while data loads.

---

## Copy rules

- Claims stay literal: "AETHER-GNN runs locally from live snapshot (15 Dec 12:00 UTC)", "12 steps · 2.5 s on device", "streamlines interpolated".
- Model provenance is stated plainly: *GraphCast-inspired, independent, not affiliated with Google DeepMind.*
- Every layer names its source in the footer/attribution line.
- No exclamation marks, no "magic", no fake precision.

---

## Performance decisions

- **Lazy neural runtime** — the 15 MB ONNX Runtime WASM and 7.4 MB model are fetched in a Web Worker only on idle or on first AI-layer intent; first paint never waits for them.
- **Code-split worker** — worker is a separate 77 KB (25 KB gzip) ES module chunk; main bundle stays at ~300 KB gzip (MapLibre GL is the bulk).
- **WASM transfer** — fingerprinted asset, gzip/brotli-served (~3.9 MB on the wire), long-cache hashed; dev copy stripped from the production build.
- **Parallel GIBS date probing** — 8 concurrent probes per batch instead of 43 sequential 404s.
- **Stale-while-revalidate probing** — cached by rounded 0.5° cell for 6 minutes; compare table cached 20 minutes; reverse geocode keyed at 0.01°.
- **Rendering budget** — `pixelRatio` clamped to [1, 2]; radar tiles load only when the radar layer is visible; AI overlays are rendered lazily per lead and cached as object URLs; hidden layers cost nothing.
- **Wind map** — 390-point GFS grid fetched in three paced requests and cached 25 min in `sessionStorage`; heat field rendered once per field into a single image layer; particles run on one DOM canvas (450–2600 points, adaptive) with `destination-out` trail fading, one `map.project` per particle per frame, and a static-streak fallback under `prefers-reduced-motion`. The old sparse streamlines and pulse layer were removed entirely.
- **AI layers** — AI Wind reuses the already-computed rollout (`u10`/`v10`), so adding it costs zero extra inference; the briefing is pure string templating over the existing fields.

---

## Pre-delivery checklist

- [x] No emoji as icons — all icons are hand-drawn inline SVG symbols.
- [x] Visible `:focus-visible` ring (cobalt 2.5 px) on every interactive control.
- [x] Touch targets ≥ 44 px in the mobile dock, chips and buttons.
- [x] Contrast ≥ 4.5:1 for body text on paper, cards, ink tooltip and cobalt/amber active states.
- [x] No horizontal overflow at 375 / 390 / 768 / 1024 / 1440 / 1920.
- [x] `prefers-reduced-motion` respected (no idle spin, no pings, no tweens).
- [x] Mobile: two-row dock with all six modes visible; probe becomes a scrollable sheet above the dock and yields to the time rail; globe refits to the free area.
- [x] Charts have keyboard scrubbing and descriptive `aria-label`s; dock uses `aria-pressed`; rail is a labelled slider.
- [x] No layout shift from loading states (min-heights reserved; stale content dimmed while refreshing).
