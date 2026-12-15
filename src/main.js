/* AETHER — application orchestrator: globe + hover probe + layer switching +
   browser-side neural forecast + all UI bindings. */

import '@fontsource-variable/archivo';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';

import { createGlobe } from './globe.js';
import * as W from './weather.js';
import { describeCode, cellKey, fmtLat, fmtLon } from './weather.js';
import { AiEngine, nearestCell, fmtInitTime, ROWS, COLS, N } from './ai.js';
import { Chart } from './charts.js';
import { fieldToPng, windSpeedToPng } from './color.js';
import { ParticleLayer, fieldFromOpenMeteo, fieldFromAi } from './windmap.js';
import { weatherGlyph, aiGlyph, uiGlyph } from './icons.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const LEADS = [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72];
const AI_MODES = new Set(['ai-temp', 'ai-rain', 'ai-wind']);
const MODE_KEYS = ['earth', 'truecolor', 'radar', 'wind', 'ai-temp', 'ai-rain', 'ai-wind'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const MODE_META = {
  earth: { name: 'Earth', attrib: 'Satellite imagery © Esri, Maxar, Earthstar Geographics' },
  truecolor: { name: 'True Color', attrib: 'NASA EOSDIS GIBS · VIIRS SNPP true colour' },
  radar: { name: 'Radar', attrib: 'Radar © RainViewer · base imagery © Esri' },
  wind: { name: 'Wind', attrib: '10 m wind: NOAA GFS via Open-Meteo · 13 × 30 grid, particles interpolated' },
  'ai-temp': { name: 'AI Temp', attrib: 'AETHER-GNN · trained on ERA5 / WeatherBench 2 (Copernicus) · base © Esri' },
  'ai-rain': { name: 'AI Rain', attrib: 'AETHER-GNN · trained on ERA5 / WeatherBench 2 (Copernicus) · base © Esri' },
  'ai-wind': { name: 'AI Wind', attrib: 'AETHER-GNN 10 m wind · ERA5 / WeatherBench 2 (Copernicus) · base © Esri' },
};

/* ───────────────────────── state ───────────────────────── */

const S = {
  mode: 'earth',
  preview: null,
  lead: 24,
  previewLead: null,
  rainFrames: [],
  rainHost: '',
  rainIdx: 0,
  rainPreview: null,
  rainLocked: false,
  rainPlaying: true,
  rainSource: 'radar', // 'radar' | 'imerg' | 'none'
  rainDate: null,
  trueColor: { status: 'idle', date: null },
  wind: { status: 'idle', time: null, count: 0, field: null },
  pinned: null, // { lat, lon }
  probe: { key: null, lat: 0, lon: 0, data: null, place: null, status: 'idle', token: 0 },
  chartMetric: 'temp',
  ai: { engine: 'idle', run: 'idle', error: null, progress: null, shown: null, ms: 0, particleField: null },
  hasInteracted: false,
};

const el = {
  app: $('#app'),
  boot: $('#boot'),
  bootBar: $('#boot-bar'),
  bootSub: $('#boot-sub'),
  reticle: $('#reticle'),
  dock: $('#dock'),
  rail: $('#rail'),
  railTrack: $('#rail-track'),
  railLabel: $('#rail-label'),
  railValue: $('#rail-value'),
  railFoot: $('#rail-foot'),
  probe: $('#probe'),
  toast: $('#toast'),
  hint: $('#hint'),
  sheet: $('#sheet'),
  search: $('#search'),
  searchInput: $('#search-input'),
  searchResults: $('#search-results'),
  clock: $('#clock'),
  statusText: $('#status-text'),
  coordsLat: $('#coords-lat'),
  coordsLon: $('#coords-lon'),
  attribText: $('#attrib-text'),
  windArrow: $('#m-wind-viz .wind-arrow'),
  probeIcon: $('#probe-icon'),
};

let globe = null;
let chart = null;
let particles = null;
let aiRunToken = 0;
let aiPendingRun = false;
const aiFieldCache = new Map(); // key → { promise, url }
const createdUrls = new Set();
let radarTimer = 0;
let bootDone = false;

const activeMode = () => S.preview || S.mode;
const isAi = (m) => AI_MODES.has(m);
const activeLead = () => S.previewLead ?? S.lead;
const activeRainIdx = () => {
  if (!S.rainFrames.length) return 0;
  return (S.rainPreview ?? S.rainIdx) % S.rainFrames.length;
};
const normLon = (lon) => {
  let l = lon;
  while (l > 180) l -= 360;
  while (l < -180) l += 360;
  return l;
};
const clampLat = (lat) => Math.max(-85.05, Math.min(85.05, lat));

/* ───────────────────────── formatting helpers ───────────────────────── */

function setBoot(pct, text) {
  if (el.bootBar) el.bootBar.style.width = `${pct}%`;
  if (text && el.bootSub) el.bootSub.textContent = text;
}

function signed(v, digits = 1) {
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}` : s.replace('-', '−');
}

function dirName(deg) {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

function fmtUtcClock(unix) {
  const d = new Date(unix * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

function fmtUtcFull(unix) {
  const d = new Date(unix * 1000);
  return `${DAYS[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

function fmtUtcShort(unix) {
  const d = new Date(unix * 1000);
  return `${DAYS[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function fmtDayMonth(unix) {
  const d = new Date(unix * 1000);
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]}`;
}

function cloudWord(pct) {
  if (pct < 12) return 'clear skies';
  if (pct < 40) return 'scattered';
  if (pct < 80) return 'broken';
  return 'overcast';
}

function toast(msg, ms = 3000) {
  if (!el.toast) return;
  el.toast.textContent = msg;
  el.toast.classList.add('is-on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.toast.classList.remove('is-on'), ms);
}

/* Some embedded preview panes render pages zoomed out (devicePixelRatio far
   below 1), which makes every icon look tiny. That's the pane, not the site —
   say so, at a readable size, and point to a normal browser tab. */
function showLowDprNotice() {
  const dpr = window.devicePixelRatio || 1;
  if (dpr >= 0.75) return;
  try {
    if (sessionStorage.getItem('aether-zoom-notice') === 'off') return;
  } catch (e) {
    /* private mode */
  }
  const paneW = Math.round(window.innerWidth * dpr);
  const width = Math.max(280, Math.min(680, Math.round(paneW * 0.92)));
  const z = 1 / dpr;
  const box = document.createElement('div');
  box.id = 'zoom-notice';
  box.setAttribute('role', 'status');
  box.style.cssText =
    `position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:300;width:${width}px;box-sizing:border-box;display:flex;gap:14px;align-items:center;justify-content:space-between;padding:14px 16px;border:1.5px solid #101b33;border-radius:14px;background:#fdfcf8;box-shadow:5px 5px 0 rgba(16,27,51,.14),0 22px 44px -22px rgba(16,27,51,.5);font-family:'Instrument Sans Variable',system-ui,sans-serif;color:#0f1a30;zoom:${z};`;
  const href = location.href.split('#')[0];
  box.innerHTML =
    `<div style="font-size:13.5px;line-height:1.45"><strong style="display:block;font-family:'Archivo Variable',sans-serif;font-weight:800;font-size:15px;letter-spacing:-.01em;margin-bottom:2px">This preview pane is zoomed out to ${Math.max(1, Math.round(dpr * 100))}%</strong>` +
    `That is why icons and text look tiny here. Open <a href="${href}" target="_blank" rel="noopener" style="color:#1c3d8f;font-weight:650;text-decoration:underline;text-underline-offset:2px">${location.host} ↗</a> in a normal browser tab for the full-size version.</div>` +
    `<button type="button" style="flex:none;height:34px;padding:0 14px;border:1.5px solid #101b33;border-radius:9px;background:#1c3d8f;color:#fff;font:600 13px 'Instrument Sans Variable',system-ui,sans-serif;cursor:pointer">Got it</button>`;
  document.body.appendChild(box);
  box.querySelector('button').addEventListener('click', () => {
    box.remove();
    try {
      sessionStorage.setItem('aether-zoom-notice', 'off');
    } catch (e) {
      /* ignore */
    }
  });
}

function updateAiChip() {
  const chip = $('#ai-chip');
  const text = $('#ai-chip-text');
  if (!chip || !text) return;
  let state = 'loading';
  let label = 'AETHER-GNN · loading';
  if (S.ai.engine === 'error' || S.ai.run === 'error') {
    state = 'error';
    label = 'AETHER-GNN · offline';
  } else if (S.ai.run === 'running') {
    state = 'loading';
    label = `AETHER-GNN · computing +${Math.max(0, ai.result ? ai.maxLead() : 0)}h`;
  } else if (S.ai.engine === 'ready') {
    state = 'ready';
    label = S.ai.run === 'done' && S.ai.ms ? `AETHER-GNN · 72h in ${(S.ai.ms / 1000).toFixed(1)} s` : 'AETHER-GNN · ready in browser';
  } else if (S.ai.engine === 'meta' || S.ai.engine === 'loading') {
    state = 'loading';
    label = 'AETHER-GNN · loading';
  }
  chip.dataset.state = state;
  text.textContent = label;
}

/* ───────────────────────── globe events ───────────────────────── */

let spinning = false;
let spinRaf = 0;
let spinLng = 12;
let lastFrame = 0;

function startIdleSpin() {
  if (reducedMotion || S.hasInteracted || spinning) return;
  spinning = true;
  lastFrame = 0;
  spinRaf = requestAnimationFrame(spinTick);
}

function spinTick(now) {
  if (!spinning || !globe || !globe.ready()) {
    spinRaf = 0;
    return;
  }
  const dt = lastFrame ? Math.min(0.06, (now - lastFrame) / 1000) : 0;
  lastFrame = now;
  spinLng += dt * 2.1;
  globe.map.jumpTo({ center: [normLon(spinLng), 20] });
  spinRaf = requestAnimationFrame(spinTick);
}

function stopSpin() {
  spinning = false;
  if (spinRaf) cancelAnimationFrame(spinRaf);
  spinRaf = 0;
}

function hideHint() {
  if (el.hint && !el.hint.classList.contains('is-hidden')) el.hint.classList.add('is-hidden');
}

function markInteraction() {
  S.hasInteracted = true;
  stopSpin();
  hideHint();
}

function onGlobeMove(e) {
  if (e.originalEvent && e.originalEvent.pointerType === 'touch') return;
  markInteraction();
  const lat = clampLat(e.lngLat.lat);
  const lon = normLon(e.lngLat.lng);
  if (globe) {
    const p = e.point;
    el.reticle.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
    if (!S.pinned) el.reticle.classList.add('is-on');
  }
  updateCoords(lat, lon);
  scheduleProbe(lat, lon);
}

function updateCoords(lat, lon) {
  if (el.coordsLat) el.coordsLat.textContent = fmtLat(lat);
  if (el.coordsLon) el.coordsLon.textContent = fmtLon(lon);
}

function onGlobeClick(e) {
  if (e.originalEvent && e.originalEvent.target && !e.originalEvent.target.closest('#map')) return;
  markInteraction();
  if (el.sheet && !el.sheet.hidden) return;
  const lat = clampLat(e.lngLat.lat);
  const lon = normLon(e.lngLat.lng);
  pinTo(lat, lon);
}

function pinTo(lat, lon) {
  S.pinned = { lat, lon };
  el.reticle.classList.remove('is-on');
  globe.setPin(lon, lat);
  S.probe.key = null;
  S.probe.token += 1;
  requestProbe(lat, lon, { force: true });
  renderProbe();
}

function unpin() {
  if (!S.pinned) return;
  S.pinned = null;
  if (globe) globe.setPin(null);
  S.probe.key = null;
  S.probe.token += 1;
  renderProbe();
  // re-probe wherever the cursor last was
  if (S.probe.lat || S.probe.lon) requestProbe(S.probe.lat, S.probe.lon, { force: true });
}

/* ───────────────────────── probe fetching ───────────────────────── */

let probeTimer = 0;

function scheduleProbe(lat, lon) {
  if (S.pinned) return;
  S.probe.lat = lat;
  S.probe.lon = lon;
  const key = cellKey(lat, lon);
  if (S.probe.key === key && S.probe.status !== 'error') return; // already showing this cell
  clearTimeout(probeTimer);
  probeTimer = setTimeout(() => requestProbe(lat, lon), 150);
}

async function requestProbe(lat, lon, { force = false } = {}) {
  const key = cellKey(lat, lon);
  const prevKey = S.probe.key;
  if (!force && prevKey === key && S.probe.status !== 'error') return;
  S.probe.key = key;
  S.probe.lat = lat;
  S.probe.lon = lon;
  S.probe.status = 'loading';
  const token = ++S.probe.token;
  // stale-while-revalidate: keep the previous reading on screen while the next
  // one loads, so the panel never flashes empty as the cursor travels.
  if (force && prevKey !== key) {
    S.probe.data = null;
    S.probe.place = null;
    S.pinned = S.pinned || null;
  }
  renderProbe();

  W.reverseGeocode(lat, lon).then((place) => {
    if (token !== S.probe.token) return;
    S.probe.place = place;
    renderPlace();
  });

  try {
    const data = await W.fetchProbe(lat, lon);
    if (token !== S.probe.token) return;
    S.probe.data = data;
    S.probe.status = 'ready';
    renderProbe();
    if (isAi(activeMode())) ensureCompare(lat, lon);
  } catch (err) {
    if (token !== S.probe.token) return;
    S.probe.status = 'error';
    renderProbe();
  }
}

/* ───────────────────────── AI engine ───────────────────────── */

const ai = new AiEngine({ onEvent: onAiEvent });

function clearAiFieldCache() {
  for (const u of createdUrls) URL.revokeObjectURL(u);
  createdUrls.clear();
  aiFieldCache.clear();
}

async function initAi() {
  S.ai.engine = 'loading';
  updateAiChip();
  try {
    await ai.bootstrap();
    // metadata is in; the WASM runtime + model are fetched only when idle or needed
    S.ai.engine = 'meta';
    refreshMethodSheet();
    updateRail();
    renderProbe();
    updateAiChip();
    const warm = () => {
      if (S.ai.engine === 'meta') ai.ensureWorker().catch(() => {});
    };
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3500 });
    else setTimeout(warm, 1800);
  } catch (err) {
    S.ai.engine = 'error';
    S.ai.error = String(err?.message || err);
    toast('The neural model could not load — live layers still work');
    updateAiChip();
    renderProbe();
  }
}

function onAiEvent(ev) {
  switch (ev.type) {
    case 'ready':
      S.ai.engine = 'ready';
      S.ai.error = null;
      refreshMethodSheet();
      updateRail();
      if (isAi(activeMode())) maybeRunAi();
      renderProbe();
      break;
    case 'loaderror':
      S.ai.engine = 'error';
      S.ai.run = 'error';
      S.ai.error = ev.message || 'Model failed to load';
      aiPendingRun = false;
      refreshMethodSheet();
      toast('The neural model could not load — live layers still work');
      updateRail();
      renderProbe();
      break;
    case 'inits':
      updateRail();
      break;
    case 'start':
      S.ai.run = 'running';
      S.ai.progress = { lead: 0, step: 0 };
      updateRail();
      renderProbe();
      break;
    case 'step':
      S.ai.progress = ev;
      onAiStep(ev);
      break;
    case 'done':
      S.ai.run = 'done';
      S.ai.ms = ev.ms;
      refreshMethodSheet();
      refreshAiViews();
      if (aiPendingRun) {
        aiPendingRun = false;
        maybeRunAi(true, true);
      }
      break;
    case 'error':
      S.ai.run = 'error';
      S.ai.error = ev.message || 'Inference failed';
      aiPendingRun = false;
      toast('AI forecast failed: ' + S.ai.error);
      updateRail();
      renderProbe();
      break;
    default:
      break;
  }
  updateAiChip();
}

function onAiStep(ev) {
  if (!isAi(activeMode())) return;
  refreshAiViews();
}

async function maybeRunAi(force = false) {
  if (S.ai.engine === 'error' || S.ai.engine === 'idle' || !ai.inits.length) return;
  if (S.ai.engine === 'meta') {
    // worker is not up yet: start (or join) its boot; the 'ready' event re-enters here
    ai.ensureWorker().catch(() => {});
    return;
  }
  if (S.ai.engine !== 'ready') return;
  if (S.ai.run === 'running') {
    if (force) aiPendingRun = true;
    return;
  }
  if (!force && S.ai.run === 'done' && ai.result && ai.result.initKey === ai.initKey) return;

  const token = ++aiRunToken;
  clearAiFieldCache();
  S.ai.run = 'running';
  S.ai.error = null;
  S.ai.ms = 0;
  S.ai.shown = null;
  S.ai.particleField = null;
  if (particles) particles.stop();
  ai.compare = null;
  updateRail();
  renderProbe();
  updateAiChip();

  try {
    await ai.run();
    if (token !== aiRunToken) return;
    if (S.ai.run === 'running' && !ai.result) S.ai.run = 'running';
    refreshAiViews(true);
  } catch (err) {
    if (token !== aiRunToken) return;
    S.ai.run = 'error';
    S.ai.error = String(err?.message || err);
    S.ai.engine = 'error'; // no inits or similar fatal issue
    toast('AI forecast unavailable: ' + S.ai.error);
    updateRail();
    renderProbe();
  }
}

function refreshAiViews(force = false) {
  const m = activeMode();
  if (isAi(m)) showAiField(m, activeLead(), force);
  updateRail();
  renderProbe();
}

function showAiField(mode, lead, force = false) {
  if (!ai.card || !ai.result) return;
  const kind = mode === 'ai-temp' ? 'temp' : mode === 'ai-rain' ? 'rain' : 'wind';
  const f = ai.fieldAt(lead);
  if (!f) return;
  const key = `${ai.initKey}|${kind}|${f.lead}`;
  let entry = aiFieldCache.get(key);
  if (!entry) {
    const values = new Float32Array(N);
    if (kind === 'temp') for (let i = 0; i < N; i++) values[i] = f.fields.t2m[i] - 273.15;
    else if (kind === 'rain') for (let i = 0; i < N; i++) values[i] = Math.max(0, f.fields.tp6[i] * 1000);
    else for (let i = 0; i < N; i++) values[i] = Math.hypot(f.fields.u10[i], f.fields.v10[i]);
    const promise = fieldToPng(values, { kind, contours: kind !== 'rain' });
    entry = { promise, url: null };
    promise.then((url) => {
      entry.url = url;
      createdUrls.add(url);
    });
    aiFieldCache.set(key, entry);
  }
  const shown = S.ai.shown;
  if (!force && shown && shown.key === key) {
    if (kind === 'wind') syncParticles();
    return;
  }
  const myInit = ai.initKey;
  entry.promise.then((url) => {
    if (ai.initKey !== myInit) return;
    if (activeMode() !== mode) return;
    globe.setAiImage(url);
    if (kind === 'wind') S.ai.particleField = fieldFromAi(f.fields, ai.card.grid);
    S.ai.shown = { key, kind, lead: f.lead, requested: lead, exact: f.exact };
    syncParticles();
    updateRailDynamic();
  });
}

/* Drive the Windy-style particle layer from whichever wind field is active:
   observed GFS in `Wind`, or AETHER-GNN's predicted u/v wind in `AI Wind`. */
function syncParticles() {
  if (!particles) return;
  const m = activeMode();
  let field = null;
  if (m === 'wind' && S.wind.status === 'ready') field = S.wind.field;
  else if (m === 'ai-wind' && S.ai.particleField) field = S.ai.particleField;
  if (!field) {
    particles.stop();
    return;
  }
  if (particles.field !== field) particles.setField(field);
  particles.start();
}

async function ensureCompare(lat, lon) {
  if (!ai.init) return;
  if (ai.init.kind !== 'live') return;
  if (Date.now() / 1000 - ai.init.time > 30 * 3600) return;
  const key = cellKey(lat, lon);
  if (ai.compare && ai.compare.key === key && ai.compare.initKey === ai.initKey) return;
  const cmpInitKey = ai.initKey;
  try {
    const data = await W.fetchCompare(lat, lon);
    if (ai.initKey !== cmpInitKey) return;
    if (S.probe.key !== key) return;
    ai.compare = { key, initKey: cmpInitKey, initTime: ai.init.time, data };
    if (isAi(activeMode())) renderChart();
  } catch (e) {
    /* comparison is optional */
  }
}

function cycleInit() {
  if (!ai.inits.length) return;
  if (!ai.selectInit(ai.initIdx + 1)) return;
  const meta = ai.currentInitMeta;
  toast(`Initial state → ${meta.name} · ${fmtInitTime(meta.time)}`, 2600);
  // prefetch quickly? just start a fresh run (queued if one is in flight)
  if (S.ai.run === 'running') aiPendingRun = true;
  else {
    S.ai.run = 'idle';
    maybeRunAi(true);
  }
  updateRail();
  renderProbe();
}

/* ───────────────────────── mode switching ───────────────────────── */

let appliedMode = null;

function setPreview(mode) {
  if (!mode || !MODE_META[mode]) return;
  if (isAi(mode) && S.mode === mode) return;
  if (S.preview === mode) return;
  S.preview = mode;
  syncDock();
  syncGlobe();
}

function clearPreview() {
  if (S.preview === null) return;
  S.preview = null;
  syncDock();
  syncGlobe();
}

function lockMode(mode) {
  if (!MODE_META[mode]) return;
  markInteraction();
  S.mode = mode;
  S.preview = null;
  // keep lead in range; rain defaults to latest frame + autoplay
  if (mode === 'radar') {
    S.rainPlaying = true;
    S.rainLocked = false;
  }
  syncDock();
  syncGlobe();
  if (isAi(mode)) {
    const meta = ai.currentInitMeta;
    if (meta) toast(`${MODE_META[mode].name} · AETHER-GNN runs locally from ${meta.name.toLowerCase()} (${fmtInitTime(meta.time)})`, 2800);
  }
}

function syncDock() {
  const active = activeMode();
  $$('.mode', el.dock).forEach((b) => {
    const m = b.dataset.mode;
    const isLocked = m === S.mode;
    const isPrev = S.preview === m && S.preview !== S.mode;
    b.classList.toggle('is-active', m === active);
    b.classList.toggle('is-preview', isPrev);
    b.setAttribute('aria-pressed', String(isLocked));
  });
  el.app.dataset.mode = active;
}

function syncGlobe() {
  if (!globe) return;
  const m = activeMode();
  if (m !== appliedMode) {
    appliedMode = m;
    globe.applyMode(m);
    el.attribText.textContent = attributionFor(m);
    if (m === 'wind' && S.wind.status === 'idle') loadWind();
  }
  if (m === 'wind') {
    if (S.wind.status === 'ready') globe.applyMode('wind');
  }
  if (isAi(m)) {
    maybeRunAi();
    showAiField(m, activeLead());
    if (S.probe.status === 'ready') ensureCompare(S.probe.lat, S.probe.lon);
  }
  syncParticles();
  syncRadarAutoplay();
  if (m === 'radar' && S.rainSource === 'radar' && S.rainFrames.length) applyRainFrame();
  updateRail();
  renderProbe();
}

function attributionFor(m) {
  if (m === 'truecolor') {
    const d = S.trueColor.date;
    return d
      ? `NASA EOSDIS GIBS · VIIRS SNPP true colour · ${fmtDayMonth(Date.parse(`${d}T12:00:00Z`) / 1000)}`
      : 'NASA EOSDIS GIBS · VIIRS SNPP true colour';
  }
  if (m === 'radar') {
    if (S.rainSource === 'imerg') return `NASA GIBS · GPM IMERG precipitation${S.rainDate ? ' · ' + S.rainDate : ''} · radar unavailable`;
    return 'Radar © RainViewer · base imagery © Esri';
  }
  return MODE_META[m].attrib;
}

/* ───────────────────────── rail (timeline) ───────────────────────── */

let railKind = null;
let railSig = null;

function railInfo() {
  const m = activeMode();
  if (m === 'radar' && S.rainSource === 'radar' && S.rainFrames.length > 1) return 'radar';
  if (isAi(m)) return 'ai';
  return null;
}

function updateRail() {
  const kind = railInfo();
  el.app.dataset.rail = kind ? 'on' : 'off';
  if (!kind) {
    el.rail.hidden = true;
    railKind = null;
    railSig = null;
    return;
  }
  el.rail.hidden = false;
  const sig =
    kind === 'ai'
      ? `ai|${ai.initKey || ai.init?.validTime || 'none'}|${S.ai.engine}`
      : `radar|${S.rainFrames.length}|${S.rainFrames[0]?.time}|${S.rainFrames[S.rainFrames.length - 1]?.time}`;
  if (sig !== railSig || kind !== railKind) {
    railSig = sig;
    railKind = kind;
    buildRail(kind);
  }
  updateRailDynamic();
}

function buildRail(kind) {
  let html = '';
  if (kind === 'ai') {
    el.railLabel.textContent = 'Forecast lead';
    html = LEADS.map((lead) => {
      const label = lead % 24 === 0 ? `+${lead}h` : '';
      return `<button class="rail__tick" type="button" tabindex="-1" data-lead="${lead}" aria-label="Lead +${lead} hours"><span>${label}</span></button>`;
    }).join('');
    el.railFoot.innerHTML = `<span><b>Hover</b> to preview · click to lock</span><button class="rail__play" id="rail-init" type="button" title="Switch initial state: live snapshot or replay case"></button>`;
  } else {
    el.railLabel.textContent = 'Radar timeline';
    const frames = S.rainFrames;
    const lastPastIdx = Math.max(0, frames.findIndex((f) => f.nowcast) === -1 ? frames.length - 1 : frames.findIndex((f) => f.nowcast) - 1);
    const ref = frames[lastPastIdx].time;
    html = frames
      .map((f, i) => {
        const rel = Math.round((f.time - ref) / 60);
        const label = i % 4 === 0 || i === frames.length - 1 ? (rel === 0 ? 'now' : rel > 0 ? `+${rel}m` : `${rel}m`) : '';
        return `<button class="rail__tick" type="button" tabindex="-1" data-frame="${i}" aria-label="${rel === 0 ? 'Latest frame' : rel > 0 ? `Forecast +${rel} minutes` : `${-rel} minutes ago`}"><span>${label}</span></button>`;
      })
      .join('');
    el.railFoot.innerHTML = `<button class="rail__play" id="rail-play" type="button"></button><span><b>Hover</b> a frame · click to lock</span>`;
  }
  el.railTrack.innerHTML = html;
}

function updateRailDynamic() {
  if (el.rail.hidden) return;
  if (railKind === 'ai') {
    const lead = activeLead();
    const shownLead = S.ai.shown?.lead;
    const avail = ai.result?.leads;
    const initTime = ai.init?.time ?? null;
    const exact = !!avail?.has(lead);
    let value = `<b>+${lead}h</b>`;
    if (S.previewLead != null && S.previewLead !== S.lead) value += ' · preview';
    if (initTime) value += ` · ${fmtUtcFull(initTime + lead * 3600)}`;
    if (S.ai.engine === 'loading' || S.ai.engine === 'idle' || S.ai.engine === 'meta') value += ' · engine loading';
    else if (S.ai.run === 'running' && !exact) value += ' · computing';
    else if (S.ai.run === 'error') value += ' · unavailable';
    else if (!exact && shownLead != null) value += ` · showing +${shownLead}h`;
    el.railValue.innerHTML = value;
    $$('.rail__tick', el.railTrack).forEach((b) => {
      const l = Number(b.dataset.lead);
      const availTick = !avail || avail.has(l);
      b.classList.toggle('is-active', l === lead);
      b.classList.toggle('is-preview', S.previewLead === l && l !== S.lead);
      b.style.opacity = availTick ? '' : '0.38';
      b.classList.toggle('is-done', availTick);
    });
    el.railTrack.style.setProperty('--fill', `${(lead / 72).toFixed(4)}`);
    el.railTrack.setAttribute('aria-valuemin', '0');
    el.railTrack.setAttribute('aria-valuemax', '72');
    el.railTrack.setAttribute('aria-valuenow', String(lead));
    el.railTrack.setAttribute('aria-valuetext', `Lead +${lead} hours${initTime ? ', valid ' + fmtUtcFull(initTime + lead * 3600) : ''}`);
    const btn = $('#rail-init', el.railFoot);
    if (btn) {
      const meta = ai.currentInitMeta;
      let label = 'Init';
      if (meta) label = `Init: ${meta.kind === 'live' ? 'Live' : meta.short}${meta.kind === 'live' && meta.ageHours > 36 ? ' (stale)' : ''}`;
      btn.textContent = `${label} ⇄`;
      btn.setAttribute('aria-pressed', meta && meta.kind === 'replay' ? 'true' : 'false');
    }
  } else {
    const frames = S.rainFrames;
    if (!frames.length) return;
    const idx = activeRainIdx();
    const f = frames[idx];
    const lastPastIdx = frames.findIndex((x) => x.nowcast) === -1 ? frames.length - 1 : frames.findIndex((x) => x.nowcast) - 1;
    const rel = Math.round((f.time - frames[Math.max(0, lastPastIdx)].time) / 60);
    const relTxt = rel === 0 ? 'latest' : rel > 0 ? `forecast +${rel} min` : `${-rel} min ago`;
    let value = `<b>${fmtUtcClock(f.time)}</b> · ${relTxt}`;
    if (S.rainPreview != null && S.rainPreview !== S.rainIdx) value += ' · preview';
    else if (S.rainLocked) value += ' · locked';
    el.railValue.innerHTML = value;
    $$('.rail__tick', el.railTrack).forEach((b) => {
      const i = Number(b.dataset.frame);
      b.classList.toggle('is-active', i === idx);
      b.classList.toggle('is-preview', S.rainPreview === i && i !== S.rainIdx);
    });
    el.railTrack.style.setProperty('--fill', `${(idx / Math.max(1, frames.length - 1)).toFixed(4)}`);
    el.railTrack.setAttribute('aria-valuemin', '0');
    el.railTrack.setAttribute('aria-valuemax', String(frames.length - 1));
    el.railTrack.setAttribute('aria-valuenow', String(idx));
    el.railTrack.setAttribute('aria-valuetext', `${fmtUtcClock(f.time)}, ${relTxt}`);
    const play = $('#rail-play', el.railFoot);
    if (play) {
      const playing = S.rainPlaying && !S.rainLocked;
      play.textContent = playing ? '❙❙ Pause' : '▶ Play';
      play.setAttribute('aria-pressed', String(playing));
    }
  }
}

function stepLead(delta) {
  const idx = LEADS.indexOf(activeLead());
  const next = LEADS[Math.max(0, Math.min(LEADS.length - 1, (idx < 0 ? 4 : idx) + delta))];
  if (next === S.lead) return;
  S.lead = next;
  S.previewLead = null;
  refreshAiViews();
}

function stepRain(delta) {
  if (!S.rainFrames.length) return;
  const n = S.rainFrames.length;
  S.rainIdx = (S.rainIdx + delta + n) % n;
  S.rainLocked = true;
  S.rainPlaying = false;
  S.rainPreview = null;
  applyRainFrame();
  syncRadarAutoplay();
  updateRailDynamic();
  renderProbe();
}

function applyRainFrame() {
  if (S.rainSource !== 'radar' || !S.rainFrames.length || !globe) return;
  const f = S.rainFrames[activeRainIdx()];
  globe.setRadar(`${S.rainHost}${f.path}/256/{z}/{x}/{y}/4/1_1.png`);
}

function syncRadarAutoplay() {
  const on = activeMode() === 'radar' && S.rainSource === 'radar' && S.rainFrames.length > 1 && S.rainPlaying && !S.rainLocked && S.rainPreview == null;
  if (on && !radarTimer) {
    radarTimer = setInterval(() => {
      S.rainIdx = (S.rainIdx + 1) % S.rainFrames.length;
      applyRainFrame();
      updateRailDynamic();
    }, 720);
  } else if (!on && radarTimer) {
    clearInterval(radarTimer);
    radarTimer = 0;
  }
}

/* ───────────────────────── background data sources ───────────────────────── */

async function loadRainViewer() {
  try {
    const rv = await W.fetchRainViewer();
    if (!rv.frames.length) throw new Error('no frames');
    S.rainHost = rv.host;
    S.rainFrames = rv.frames;
    const lastPastIdx = rv.frames.findIndex((f) => f.nowcast) === -1 ? rv.frames.length - 1 : rv.frames.findIndex((f) => f.nowcast) - 1;
    S.rainIdx = Math.max(0, lastPastIdx);
    S.rainSource = 'radar';
    if (globe) {
      applyRainFrame();
      updateRail();
      if (activeMode() === 'radar') syncGlobe();
    }
  } catch (e) {
    // fall back to NASA GPM IMERG satellite precipitation (daily composite)
    try {
      const g = await W.resolveGibsDate({ layer: 'IMERG_Precipitation_Rate', tileMatrixSet: 'GoogleMapsCompatible_Level6', ext: 'png' });
      if (g && globe) {
        S.rainSource = 'imerg';
        S.rainDate = g.date;
        globe.setImerg(`${GIBS}/IMERG_Precipitation_Rate/default/${g.date}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`);
        el.attribText.textContent = attributionFor(activeMode());
      }
    } catch (e2) {
      S.rainSource = 'none';
    }
    updateRail();
    if (activeMode() === 'radar') {
      syncGlobe();
      toast('Live radar is unavailable — showing satellite precipitation instead');
    }
  }
}

async function loadTrueColor() {
  S.trueColor.status = 'loading';
  try {
    const g = await W.resolveGibsDate({
      layer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor',
      tileMatrixSet: 'GoogleMapsCompatible_Level9',
      ext: 'jpeg',
    });
    if (!g) throw new Error('no date');
    S.trueColor.status = 'ready';
    S.trueColor.date = g.date;
    globe.setTrueColor(`${GIBS}/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${g.date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpeg`);
    if (activeMode() === 'truecolor') el.attribText.textContent = attributionFor('truecolor');
  } catch (e) {
    S.trueColor.status = 'error';
    if (activeMode() === 'truecolor') toast('NASA true-colour imagery is unavailable right now — showing Earth');
  }
  renderProbe();
}

async function loadWind() {
  if (S.wind.status === 'loading' || S.wind.status === 'ready') return;
  S.wind.status = 'loading';
  renderProbe();
  try {
    const grid = await W.fetchWindGrid();
    const field = fieldFromOpenMeteo(grid);
    const png = await windSpeedToPng(field);
    globe.setWindHeat(png);
    S.wind.field = field;
    S.wind.status = 'ready';
    S.wind.time = grid.time;
    S.wind.count = grid.count;
    if (activeMode() === 'wind') {
      globe.applyMode('wind');
      syncParticles();
      renderProbe();
    }
  } catch (e) {
    S.wind.status = 'error';
    if (activeMode() === 'wind') toast('Wind field is unavailable right now');
    renderProbe();
  }
}

/* ───────────────────────── probe rendering ───────────────────────── */

function renderPlace() {
  const place = S.probe.place;
  const cityEl = $('#probe-city');
  if (S.probe.key === null) return;
  if (place) {
    cityEl.textContent = place.name || 'Open waters';
    if (!place.name && S.probe.data) cityEl.textContent = 'Open waters';
  } else if (S.probe.status === 'loading') {
    cityEl.textContent = 'Locating…';
  }
  renderProbeMeta();
}

function placeLabel() {
  const p = S.probe.place;
  if (!p) return null;
  if (p.name) return { title: p.name, sub: p.region && p.region !== p.name ? p.region : p.country || '' };
  if (p.country) return { title: 'Open waters', sub: p.country };
  return { title: 'Open waters', sub: 'no land nearby' };
}

function renderProbeMeta() {
  const lat = S.pinned ? S.pinned.lat : S.probe.lat;
  const lon = S.pinned ? S.pinned.lon : S.probe.lon;
  const hasSpot = S.pinned || S.probe.key !== null;
  el.probeLat = el.probeLat || $('#probe-lat');
  el.probeLon = el.probeLon || $('#probe-lon');
  el.probeLocal = el.probeLocal || $('#probe-local');
  el.probeLat.textContent = hasSpot ? fmtLat(lat) : '—';
  el.probeLon.textContent = hasSpot ? fmtLon(lon) : '—';
  const d = S.probe.data;
  if (hasSpot && d) {
    const localMs = Date.now() + d.utcOffset * 1000;
    const t = new Date(localMs);
    el.probeLocal.textContent = `local ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
  } else {
    el.probeLocal.textContent = hasSpot ? 'local time —' : 'local time —';
  }
}

let metricLabels = null;
const LIVE_LABELS = ['Wind', 'Humidity', 'Pressure', 'Cloud cover', 'Precipitation', 'Feels like'];
const AI_LABELS = ['Wind', 'Column water', 'Pressure', '6h rain', 'Change vs now', 'Live now'];

function setMetricLabels(labels) {
  if (!metricLabels) metricLabels = $$('#probe-metrics dt');
  labels.forEach((t, i) => {
    if (metricLabels[i] && metricLabels[i].textContent !== t) metricLabels[i].textContent = t;
  });
}

function setMetric(i, value, sub = '') {
  const dds = $$('#probe-metrics dd');
  const subs = $$('#probe-metrics .metric__sub');
  if (dds[i]) dds[i].innerHTML = value;
  if (subs[i]) subs[i].textContent = sub;
}

function setWindArrow(deg) {
  if (el.windArrow) el.windArrow.style.transform = `rotate(${deg.toFixed(0)}deg)`;
}

function liveSampleValue(fields, metric, idx) {
  if (!fields) return null;
  if (metric === 'temp') return fields.t2m[idx] - 273.15;
  return Math.max(0, fields.tp6[idx] * 1000);
}

function renderProbe() {
  if (!el.probe) return;
  const m = activeMode();
  const aiMode = isAi(m);
  const pinned = !!S.pinned;
  const pr = S.probe;
  const data = pr.data;
  const idle = pr.key === null && pr.status === 'idle';
  const loading = pr.status === 'loading';
  el.probe.classList.toggle('is-loading', loading && !!data);
  el.probe.classList.toggle('is-idle', idle);

  // ── mode line + tone
  let modeText = 'LIVE · NOW';
  let tone = '';
  if (aiMode) {
    const lead = activeLead();
    const f = ai.result ? ai.fieldAt(lead) : null;
    modeText = `AI FORECAST · ${lead === 0 ? 'ANALYSIS' : `+${lead}H LEAD`}`;
    if (S.ai.run === 'running' && f && !f.exact) modeText += ' · COMPUTING';
    if (S.ai.run === 'error' || S.ai.engine === 'error') modeText = 'AI FORECAST · OFFLINE';
    else if (S.ai.engine === 'loading' || S.ai.engine === 'idle' || S.ai.engine === 'meta') modeText = 'AI FORECAST · LOADING';
    tone = 'ai';
  } else if (m === 'radar') modeText = pinned ? 'PINNED · LIVE RADAR' : 'LIVE · RADAR';
  else if (m === 'truecolor') modeText = pinned ? 'PINNED · OBSERVED' : 'OBSERVED · SATELLITE';
  else if (m === 'wind') modeText = pinned ? 'PINNED · LIVE WIND' : 'LIVE · WIND FIELD';
  else modeText = pinned ? 'PINNED · LIVE NOW' : 'LIVE · NOW';
  if (pinned && tone !== 'ai') tone = 'pin';
  $('#probe-mode').textContent = modeText;
  el.probe.dataset.tone = tone;

  const pinBtn = $('#probe-pin');
  pinBtn.setAttribute('aria-pressed', String(pinned));
  $('#probe-pin-label').textContent = pinned ? 'Unpin' : 'Pin';

  // ── place
  const cityEl = $('#probe-city');
  if (idle) {
    cityEl.textContent = 'Move across the planet';
  } else {
    const pl = placeLabel();
    const spotLat = S.pinned ? S.pinned.lat : pr.lat;
    const spotLon = S.pinned ? S.pinned.lon : pr.lon;
    if (pl) cityEl.textContent = pl.title;
    else if (loading && !data) cityEl.textContent = 'Locating…';
    else cityEl.textContent = `${fmtLat(spotLat)} · ${fmtLon(spotLon)}`;
    renderProbeMeta();
  }

  renderProbeReadout(idle, loading, aiMode, m, data);

  // ── footer
  const src = $('#probe-source');
  const stamp = $('#probe-stamp');
  if (aiMode) {
    src.textContent = 'AETHER-GNN v1 · ONNX WASM';
    if (S.ai.run === 'done') stamp.textContent = `12 steps · ${(S.ai.ms / 1000).toFixed(1)} s on device`;
    else if (S.ai.run === 'running') stamp.textContent = `computing +${Math.max(0, ai.maxLead())}h…`;
    else if (S.ai.error) stamp.textContent = 'model unavailable';
    else stamp.textContent = 'warming up…';
  } else if (m === 'radar') {
    src.textContent = S.rainSource === 'imerg' ? 'NASA GIBS · GPM IMERG (satellite)' : 'RainViewer · live radar composite';
    stamp.textContent = S.rainSource === 'imerg' && S.rainDate ? `daily composite · ${S.rainDate}` : '10-minute frames · last 2 h';
  } else if (m === 'wind') {
    src.textContent = 'NOAA GFS 10 m wind · Open-Meteo';
    stamp.textContent = S.wind.status === 'ready' ? `${S.wind.count}-point field${S.wind.time ? ' · ' + S.wind.time.slice(11, 16) + 'Z' : ''}` : S.wind.status === 'error' ? 'unavailable' : 'loading field…';
  } else if (m === 'truecolor') {
    src.textContent = 'NASA GIBS · VIIRS SNPP true colour';
    stamp.textContent = S.trueColor.date ? `swath · ${S.trueColor.date}` : S.trueColor.status === 'error' ? 'unavailable' : 'resolving latest swath…';
  } else {
    src.textContent = 'Open-Meteo · best match';
    stamp.textContent = data ? `observed ${data.current.time.slice(11, 16)} local` : '';
  }

  renderChart();
}

function renderProbeReadout(idle, loading, aiMode, m, data) {
  const iconEl = el.probeIcon;
  const valEl = $('#probe-value');
  const unitEl = $('#probe-unit');
  const condEl = $('#probe-cond');
  const noteEl = $('#probe-note');

  const spotLat = S.pinned ? S.pinned.lat : S.probe.lat;
  const spotLon = S.pinned ? S.pinned.lon : S.probe.lon;

  // AI readout if fields are available
  let aiFields = null;
  let aiCell = null;
  let aiRes = null;
  if (aiMode && ai.card && ai.result && (S.probe.key !== null || S.pinned)) {
    aiRes = ai.fieldAt(activeLead());
    if (aiRes) {
      aiCell = nearestCell(spotLat, spotLon, ai.card.grid);
      aiFields = aiRes.fields;
    }
  }

  if (idle) {
    iconEl.innerHTML = uiGlyph('crosshair');
    valEl.textContent = '';
    unitEl.textContent = '';
    condEl.textContent = 'Hover anywhere to read the sky';
    noteEl.innerHTML = 'Hover to probe · click to pin a place';
    setMetricLabels(LIVE_LABELS);
    for (let i = 0; i < 6; i++) setMetric(i, '—', '—');
    setWindArrow(0);
    return;
  }

  const briefEl = $('#brief');
  const kindOf = (mode) => (mode === 'ai-temp' ? 'temp' : mode === 'ai-rain' ? 'rain' : 'wind');
  const kind = kindOf(m);
  if (briefEl) briefEl.hidden = true;

  if (aiMode) {
    if (S.ai.engine === 'error' || S.ai.run === 'error') {
      if (briefEl) briefEl.hidden = true;
      iconEl.innerHTML = aiGlyph(kind, true);
      valEl.textContent = '';
      unitEl.textContent = '';
      condEl.textContent = 'AI forecast unavailable';
      noteEl.textContent = S.ai.error || 'The model could not be loaded on this device';
      setMetricLabels(LIVE_LABELS);
      applyLiveMetrics(data);
      return;
    }
    if (!aiFields) {
      if (briefEl) briefEl.hidden = true;
      iconEl.innerHTML = aiGlyph(kind, true);
      valEl.textContent = '';
      unitEl.textContent = '';
      const booting = S.ai.engine === 'meta' || S.ai.engine === 'loading' || S.ai.engine === 'idle';
      condEl.textContent = booting ? 'Waking the neural core…' : S.ai.run === 'running' ? 'Rolling out the global forecast…' : 'Waiting for the initial state';
      noteEl.innerHTML = S.ai.run === 'running' ? `computed to <b>+${ai.maxLead()}h</b> of +72h` : booting ? 'Loading AETHER-GNN · ONNX WebAssembly' : 'AETHER-GNN runs locally in your browser';
      setMetricLabels(LIVE_LABELS);
      applyLiveMetrics(data);
      return;
    }

    const idx = aiCell.idx;
    const lead = aiRes.lead;
    iconEl.innerHTML = aiGlyph(kind);
    const cellLon = normLon(aiCell.lon);
    const cellShort = `${Math.abs(aiCell.lat).toFixed(1)}°${aiCell.lat >= 0 ? 'N' : 'S'} ${Math.abs(cellLon).toFixed(1)}°${cellLon >= 0 ? 'E' : 'W'}`;

    if (kind === 'temp') {
      const tc = aiFields.t2m[idx] - 273.15;
      valEl.textContent = tc.toFixed(1);
      unitEl.textContent = '°C';
      condEl.textContent = 'AETHER-GNN · 2 m temperature';
      let note = `${lead === 0 ? 'analysis' : `+${lead}h lead`} · cell ${cellShort}`;
      if (!aiRes.exact) note += ` <span class="up">· showing +${lead}h while +${activeLead()}h computes</span>`;
      const truth = ai.truth?.get(lead);
      if (truth) {
        const tv = truth.fields.t2m[idx] - 273.15;
        note += ` · ERA5 truth ${tv.toFixed(1)}° (Δ ${signed(tc - tv)})`;
      }
      noteEl.innerHTML = note;
    } else if (kind === 'rain') {
      const mm = Math.max(0, aiFields.tp6[idx] * 1000);
      valEl.textContent = mm >= 10 ? mm.toFixed(0) : mm.toFixed(1);
      unitEl.textContent = 'mm';
      condEl.textContent = 'AETHER-GNN · precipitation over 6 h';
      let note = `${lead === 0 ? 'past 6h analysis' : `6h ending +${lead}h`} · cell ${cellShort}`;
      if (!aiRes.exact) note += ' · computing requested lead';
      const truth = ai.truth?.get(lead);
      if (truth) {
        const tv = Math.max(0, truth.fields.tp6[idx] * 1000);
        note += ` · ERA5 truth ${tv.toFixed(1)} mm`;
      }
      noteEl.innerHTML = note;
    } else {
      // AI Wind — 10 m wind speed from the model's predicted u/v components
      const uu = aiFields.u10[idx];
      const vv = aiFields.v10[idx];
      const spKmh = Math.hypot(uu, vv) * 3.6;
      const dirTo = ((Math.atan2(uu, vv) * 180) / Math.PI + 360) % 360; // direction the wind blows toward
      valEl.textContent = `${Math.round(spKmh)}`;
      unitEl.textContent = 'km/h';
      condEl.textContent = `AETHER-GNN · 10 m wind blowing ${dirName(dirTo)}`;
      let note = `${lead === 0 ? 'analysis' : `+${lead}h lead`} · cell ${cellShort}`;
      if (!aiRes.exact) note += ' · computing requested lead';
      const truth = ai.truth?.get(lead);
      if (truth) {
        const ts = Math.hypot(truth.fields.u10[idx], truth.fields.v10[idx]) * 3.6;
        note += ` · ERA5 truth ${Math.round(ts)} km/h (Δ ${signed(spKmh - ts, 0)})`;
      }
      noteEl.innerHTML = note;
    }

    // AI metric grid
    setMetricLabels(AI_LABELS);
    const u = aiFields.u10[idx];
    const v = aiFields.v10[idx];
    const sp = Math.hypot(u, v) * 3.6;
    const dir = ((Math.atan2(u, v) * 180) / Math.PI + 360) % 360; // direction wind blows toward
    setMetric(0, `${Math.round(sp)}<small>km/h</small>`, `${dirName(dir)} · +${lead}h wind`);
    setWindArrow(dir);
    setMetric(1, `${aiFields.tcwv[idx].toFixed(1)}<small>kg/m²</small>`, 'total column vapour');
    setMetric(2, `${Math.round(aiFields.msl[idx] / 100)}<small>hPa</small>`, `mean sea level · +${lead}h`);
    const rainMM = Math.max(0, aiFields.tp6[idx] * 1000);
    setMetric(3, `${rainMM >= 10 ? rainMM.toFixed(0) : rainMM.toFixed(1)}<small>mm</small>`, 'AETHER-GNN · 6 h total');
    const liveT = data ? data.current.temp : null;
    const aiT = aiFields.t2m[idx] - 273.15;
    if (liveT != null) {
      const d = aiT - liveT;
      setMetric(4, `${signed(d)}<small>°C</small>`, `AI +${lead}h vs now (${Math.round(liveT)}°)`);
      setMetric(5, `${Math.round(liveT)}<small>°C</small>`, `live · ${describeCode(data.current.code, data.current.isDay).label.toLowerCase()}`);
    } else {
      setMetric(4, '—', 'no live reading yet');
      setMetric(5, '—', 'hover again / wait');
    }
    renderBriefing(idx);
    return;
  }

  // ── live modes
  if (!data) {
    if (S.probe.status === 'error') {
      iconEl.innerHTML = uiGlyph('cloud');
      valEl.textContent = '';
      unitEl.textContent = '';
      condEl.textContent = 'Weather feed unreachable';
      noteEl.textContent = 'Move the cursor to try again';
      setMetricLabels(LIVE_LABELS);
      for (let i = 0; i < 6; i++) setMetric(i, '—', '—');
    } else {
      iconEl.innerHTML = uiGlyph('crosshair');
      valEl.textContent = '';
      unitEl.textContent = '';
      condEl.textContent = 'Reading the sky…';
      noteEl.textContent = 'Open-Meteo · 11 km model grid';
      setMetricLabels(LIVE_LABELS);
      for (let i = 0; i < 6; i++) setMetric(i, '—', '—');
    }
    return;
  }

  const c = data.current;
  const desc = describeCode(c.code, c.isDay);
  iconEl.innerHTML = weatherGlyph(desc.glyph);
  valEl.textContent = `${Math.round(c.temp)}`;
  unitEl.textContent = '°C';
  condEl.textContent = desc.label;
  noteEl.innerHTML = `Today <b>${Math.round(data.today.max)}°</b> / ${Math.round(data.today.min)}° · updated ${c.time.slice(11, 16)} local`;
  setMetricLabels(LIVE_LABELS);
  applyLiveMetrics(data);
}

/* A short, deterministic natural-language summary of AETHER-GNN's 72-hour
   trajectory at the probed grid cell — generated from the model fields. */
function renderBriefing(idx) {
  const box = $('#brief');
  const textEl = $('#brief-text');
  if (!box || !textEl) return;
  const res = ai.result;
  if (!res || !ai.init) {
    box.hidden = true;
    return;
  }
  const fld = (lead) => res.leads.get(lead)?.fields || null;
  const t0 = ai.init.state.t2m[idx] - 273.15;
  let maxT = -1e9;
  let maxTLead = 0;
  let endT = t0;
  let maxRain = 0;
  let maxRainLead = 0;
  let any = false;
  for (const l of LEADS) {
    if (l === 0) continue;
    const f = fld(l);
    if (!f) continue;
    any = true;
    const t = f.t2m[idx] - 273.15;
    if (t > maxT) {
      maxT = t;
      maxTLead = l;
    }
    if (l === 72) endT = t;
    const r = Math.max(0, f.tp6[idx] * 1000);
    if (r > maxRain) {
      maxRain = r;
      maxRainLead = l;
    }
  }
  if (!any) {
    box.hidden = true;
    return;
  }
  const delta = endT - t0;
  let trend;
  if (delta > 1.2) trend = `warms <b>${signed(delta, 1)}°</b> to about ${Math.round(endT)}° by +72 h`;
  else if (delta < -1.2) trend = `cools <b>${signed(delta, 1)}°</b> to about ${Math.round(endT)}° by +72 h`;
  else trend = `holds near <b>${Math.round((t0 + endT) / 2)}°</b> through +72 h`;
  const peak = maxTLead > 0 && maxT > Math.min(t0, endT) + 1.2 ? `, peaking near ${Math.round(maxT)}° around +${maxTLead} h` : '';
  let rain;
  if (maxRain >= 0.4) rain = `rain peaks at <b>${maxRain.toFixed(1)} mm / 6 h</b> near +${maxRainLead} h`;
  else if (maxRain >= 0.08) rain = `only light rain (up to ${maxRain.toFixed(1)} mm / 6 h)`;
  else rain = 'stays largely dry';
  const leadNow = activeLead();
  const fNow = fld(leadNow);
  let activeTxt = '';
  if (fNow) {
    const uu = fNow.u10[idx];
    const vv = fNow.v10[idx];
    const spKmh = Math.hypot(uu, vv) * 3.6;
    const from = ((Math.atan2(-uu, -vv) * 180) / Math.PI + 360) % 360;
    activeTxt = ` At +${leadNow} h the model reads <b>${(fNow.t2m[idx] - 273.15).toFixed(1)}°</b>, wind from the ${dirName(from)} at ${Math.round(spKmh)} km/h, ${Math.round(fNow.msl[idx] / 100)} hPa.`;
  }
  const initWord = ai.initMeta?.kind === 'replay' ? 'ERA5 replay' : 'live analysis';
  textEl.innerHTML = `From the ${initWord} initial state, this cell ${trend}${peak}; ${rain}.${activeTxt}`;
  box.hidden = false;
}

function applyLiveMetrics(data) {
  if (!data) {
    for (let i = 0; i < 6; i++) setMetric(i, '—', '—');
    setWindArrow(0);
    return;
  }
  const c = data.current;
  setMetric(0, `${Math.round(c.windSpeed * 3.6)}<small>km/h</small>`, `${dirName(c.windDir)} ${Math.round(c.windDir)}° · gust\u00A0${Math.round(c.gusts * 3.6)}`);
  setWindArrow(c.windDir + 180);
  setMetric(
    1,
    `${Math.round(c.humidity)}<small>%</small>`,
    c.dew != null ? `dew point ${Math.round(c.dew)}°C` : 'relative humidity'
  );
  const p = c.pressure;
  setMetric(2, `${Math.round(p)}<small>hPa</small>`, 'mean sea level');
  setMetric(3, `${Math.round(c.cloud)}<small>%</small>`, cloudWord(c.cloud));
  setMetric(4, `${c.precip.toFixed(1)}<small>mm</small>`, 'last hour');
  const d = c.feels - c.temp;
  setMetric(5, `${Math.round(c.feels)}<small>°C</small>`, Math.abs(d) < 0.5 ? 'same as actual' : `${signed(d)}° vs actual`);
}

/* ───────────────────────── charts ───────────────────────── */

function renderChart() {
  if (!chart) return;
  const aiMode = isAi(activeMode());
  const seg = $('#chart-seg');
  const title = $('#chart-title');
  const legend = $('#chart-legend');

  if (aiMode) {
    seg.hidden = false;
    $$('button', seg).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.metric === S.chartMetric)));
    title.textContent = S.chartMetric === 'temp' ? '72-hour temperature' : '72-hour rain';
    renderAiChart(legend);
    return;
  }
  seg.hidden = true;
  title.textContent = 'Next 24 hours';
  const data = S.probe.data;
  if (!data || !data.hourly.length) {
    legend.innerHTML = '';
    chart.clear(S.probe.status === 'loading' ? 'Loading the next 24 hours…' : 'Hover the globe to load the next 24 hours');
    return;
  }
  const h = data.hourly;
  legend.innerHTML = `<span><i></i>Temp</span><span><i class="l2"></i>Rain</span>`;
  const xLabels = h.map((p) => {
    const d = new Date(p.t * 1000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:00`;
  });
  const tipLabels = h.map((p, i) => {
    const d = new Date(p.t * 1000);
    return `<div>${String(d.getUTCHours()).padStart(2, '0')}:00 local${i === 0 ? ' · now' : ''}</div><div>Temp <b>${p.temp.toFixed(1)}°C</b></div><div>Rain ${p.rain.toFixed(1)} mm · ${Math.round(p.pop)}% chance</div>`;
  });
  const vals = h.map((p) => p.temp);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  chart.render({
    xLabels,
    tipLabels,
    series: [{ id: 'temp', label: 'Temp', values: vals, color: '#1c3d8f', width: 2.3, area: true, glow: false }],
    barSeries: { values: h.map((p) => p.rain), color: '#f0ad1a' },
    fmt: (v) => `${Math.round(v)}°`,
    tickEvery: 6,
    ariaLabel: `Next 24 hours at ${S.probe.place?.name || 'this location'}: temperature from ${Math.round(lo)} to ${Math.round(hi)} degrees Celsius, rain up to ${Math.max(...h.map((p) => p.rain)).toFixed(1)} millimetres per hour.`,
  });
}

function renderAiChart(legend) {
  if (!ai.card || (S.probe.key === null && !S.pinned)) {
    legend.innerHTML = '';
    chart.clear('Hover the globe to compare the 72-hour forecast at a point');
    return;
  }
  const grid = ai.card.grid;
  const cell = nearestCell(S.pinned ? S.pinned.lat : S.probe.lat, S.pinned ? S.pinned.lon : S.probe.lon, grid);
  const metric = S.chartMetric;
  const leads = LEADS;
  const initTime = ai.init?.time ?? null;
  const isReplay = ai.init?.kind === 'replay';

  const series = { aether: [], truth: [], ecmwf: [], gfs: [] };
  let maxLeadComputed = -1;
  for (const lead of leads) {
    const entry = ai.result?.leads.get(lead);
    if (entry) maxLeadComputed = lead;
    series.aether.push(entry ? liveSampleValue(entry.fields, metric, cell.idx) : null);
    const t = ai.truth?.get(lead);
    series.truth.push(t ? liveSampleValue(t.fields, metric, cell.idx) : null);
    if (ai.compare?.data && initTime) {
      const epoch = initTime + lead * 3600;
      const acc = metric === 'rain' ? { accumulateHours: 6 } : {};
      series.ecmwf.push(W.seriesAt(ai.compare.data.ecmwf[metric], epoch, acc));
      series.gfs.push(W.seriesAt(ai.compare.data.gfs[metric], epoch, acc));
    } else {
      series.ecmwf.push(null);
      series.gfs.push(null);
    }
  }

  const hasAny = series.aether.some((v) => v != null);
  const unit = metric === 'temp' ? '°C' : 'mm / 6h';
  const fmt = metric === 'temp' ? (v) => `${Math.round(v)}°` : (v) => (v >= 10 ? `${Math.round(v)}` : `${v.toFixed(1)}`);
  const fmtVal = (v) => (v == null ? '—' : metric === 'temp' ? `${v.toFixed(1)}°C` : `${v.toFixed(1)} mm`);

  let leg = `<span><i></i>AETHER-GNN</span>`;
  if (isReplay) leg += `<span><i style="background:#e09600"></i>ERA5 truth</span>`;
  if (!isReplay) leg += `<span><i style="background:#111827"></i>ECMWF IFS</span><span><i class="l3"></i>GFS</span>`;
  legend.innerHTML = leg;

  if (!hasAny && !(ai.compare?.data)) {
    chart.clear(S.ai.run === 'running' ? 'Rolling out the forecast…' : 'The forecast is not available yet');
    return;
  }

  const xLabels = leads.map((lead) => {
    if (!initTime) return `+${lead}h`;
    const d = new Date((initTime + lead * 3600) * 1000);
    return `${DAYS[d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, '0')}h`;
  });
  const tipLabels = leads.map((lead, i) => {
    const head = `<div>${initTime ? fmtUtcFull(initTime + lead * 3600) : ''} <b>+${lead}h</b></div>`;
    const a = series.aether[i];
    const t = series.truth[i];
    const e = series.ecmwf[i];
    const g = series.gfs[i];
    let out = head + `<div>AETHER-GNN <b>${fmtVal(a)}</b></div>`;
    if (isReplay) out += `<div>ERA5 truth ${fmtVal(t)}</div>`;
    else out += `<div>ECMWF IFS ${fmtVal(e)}</div><div>GFS ${fmtVal(g)}</div>`;
    return out;
  });

  const lineSeries = [{ id: 'aether', label: 'AETHER-GNN', values: series.aether, color: '#1c3d8f', width: 2.5, glow: false, area: true }];
  if (isReplay) lineSeries.push({ id: 'truth', label: 'ERA5 truth', values: series.truth, color: '#e09600', width: 1.9, dash: '1 5' });
  else {
    lineSeries.push({ id: 'ecmwf', label: 'ECMWF IFS', values: series.ecmwf, color: '#111827', width: 1.6, opacity: 0.85 });
    lineSeries.push({ id: 'gfs', label: 'GFS', values: series.gfs, color: '#8e99ab', width: 1.5, dash: '4 4' });
  }

  const validAether = series.aether.filter((v) => v != null);
  const lo = validAether.length ? Math.min(...validAether) : 0;
  const hi = validAether.length ? Math.max(...validAether) : 1;
  chart.render({
    xLabels,
    tipLabels,
    series: lineSeries,
    fmt,
    tickEvery: 2,
    nonNegative: metric === 'rain',
    ariaLabel: `${metric === 'temp' ? 'Temperature' : '6-hour precipitation'} forecast from ${S.probe.place?.name || 'the pinned location'} over 72 hours: AETHER-GNN from ${fmt(lo)} to ${fmt(hi)} ${unit}.`,
  });
}

/* ───────────────────────── method sheet ───────────────────────── */

function openSheet() {
  el.sheet.hidden = false;
  $('#btn-method').setAttribute('aria-expanded', 'true');
  refreshMethodSheet();
  const close = $('.iconbtn', el.sheet);
  close?.focus();
}

function closeSheet() {
  if (el.sheet.hidden) return;
  el.sheet.hidden = true;
  $('#btn-method').setAttribute('aria-expanded', 'false');
  $('#btn-method').focus();
}

function refreshMethodSheet() {
  const metricBox = $('#sheet-metrics');
  const infBox = $('#sheet-inference');
  if (!metricBox) return;
  const card = ai.card;
  if (!card) {
    metricBox.innerHTML = '<p class="sheet__fine">Model card is loading…</p>';
    infBox.innerHTML = '';
    return;
  }
  const rm = card.metrics?.rmse || {};
  const rowLeads = ['6', '24', '48', '72'];

  function table(varKey, unit, digits = 2) {
    const v = rm[varKey];
    if (!v) return '';
    let h = `<table class="mtable"><thead><tr><th>Lead</th><th class="col-ours">AETHER-GNN</th><th>Persistence</th><th>Climatology</th></tr></thead><tbody>`;
    for (const lead of rowLeads) {
      const r = v[lead];
      if (!r) continue;
      const [ours, pers, clim] = r;
      const best = ours <= Math.min(pers, clim) + 1e-9;
      h += `<tr><td>+${lead} h</td><td class="col-ours">${ours.toFixed(digits)}</td><td class="${pers < ours ? 'best' : 'persist'}">${pers.toFixed(digits)}</td><td class="${clim < ours ? 'best' : 'persist'}">${clim.toFixed(digits)}</td></tr>`;
    }
    return (h += '</tbody></table>');
  }

  metricBox.innerHTML =
    `<p class="sheet__fine" style="margin-bottom:6px">2 m temperature · RMSE in ${rm.t2m?.unit || '°C'}</p>` +
    table('t2m', '°C', 2) +
    `<p class="sheet__fine" style="margin:10px 0 6px">6 h precipitation · RMSE in ${rm.tp6?.unit || 'mm'}</p>` +
    table('tp6', 'mm', 2) +
    `<p class="sheet__fine">${card.metrics?.eval_period || ''}</p>`;

  const params = card.params ? `${(card.params / 1e6).toFixed(2)} M` : '—';
  const size = card.onnx_bytes ? `${(card.onnx_bytes / 1e6).toFixed(1)} MB` : '—';
  const browserMs = S.ai.run === 'done' && S.ai.ms ? `${(S.ai.ms / 1000).toFixed(1)} s for the 72 h rollout (this device)` : 'runs after you open an AI layer';
  infBox.innerHTML = `<ul class="sheet__list" style="margin-top:4px">
    <li><span>Parameters</span>${params} · ${card.arch || 'encoder–processor–decoder CNN'} · 32 × 64 mesh</li>
    <li><span>Model file</span>${size} ONNX (fp32) · ${card.training?.epochs ? `${card.training.epochs} training epochs` : 'trained on ERA5'}</li>
    <li><span>In-browser</span>${browserMs} · single-thread WebAssembly</li>
    <li><span>AI layers</span>AI Temp (2 m temperature) · AI Rain (6 h precipitation) · AI Wind (10 m wind speed + animated particles) — all decoded from one rollout</li>
  </ul>`;

  const curveBox = $('#sheet-curve');
  if (curveBox) {
    const curve = card.training?.curve;
    curveBox.innerHTML = Array.isArray(curve) && curve.length > 1 ? renderCurveSvg(curve) : '<p class="sheet__fine" style="padding:8px 6px;margin:0">Training curve is not bundled with this build.</p>';
  }
}

/* Inline SVG of train / validation loss per epoch, with the pushforward phase shaded. */
function renderCurveSvg(curve) {
  const W = 330;
  const H = 96;
  const padL = 32;
  const padR = 8;
  const padT = 16;
  const padB = 16;
  const n = curve.length;
  const xs = (i) => padL + (i / Math.max(1, n - 1)) * (W - padL - padR);
  const vals = curve.flatMap((c) => [c.train, c.val]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = (hi - lo) * 0.14 || 0.05;
  lo -= pad;
  hi += pad;
  const ys = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const path = (key) => curve.map((c, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(c[key]).toFixed(1)}`).join('');
  const p2 = curve.findIndex((c) => c.p === 2 || c.phase === 2);
  let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Training and validation loss per epoch; validation falls from ${curve[0].val.toFixed(2)} to ${curve[n - 1].val.toFixed(2)}">`;
  for (const t of [0.15, 0.5, 0.85]) {
    const v = lo + (hi - lo) * (1 - t);
    const y = ys(v).toFixed(1);
    out += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" stroke="rgba(15,26,48,.1)" stroke-width="1"/><text x="${padL - 6}" y="${(ys(v) + 3).toFixed(1)}" text-anchor="end">${v.toFixed(2)}</text>`;
  }
  if (p2 > 0) {
    const x = xs(p2 - 0.5);
    out += `<rect x="${x.toFixed(1)}" y="${padT}" width="${(W - padR - x).toFixed(1)}" height="${H - padT - padB}" fill="rgba(246,181,30,.16)"/>`;
    out += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${padT}" y2="${H - padB}" stroke="rgba(122,80,0,.5)" stroke-width="1" stroke-dasharray="3 3"/>`;
    out += `<text x="${(W - padR - 3).toFixed(1)}" y="${(padT + 9).toFixed(1)}" text-anchor="end" style="fill:#7a5000">phase 2 · pushforward</text>`;
  }
  out += `<path d="${path('train')}" fill="none" stroke="#8e99ab" stroke-width="1.6" stroke-dasharray="4 3" stroke-linejoin="round"/>`;
  out += `<path d="${path('val')}" fill="none" stroke="#1c3d8f" stroke-width="2.2" stroke-linejoin="round"/>`;
  out += `<circle cx="${xs(n - 1).toFixed(1)}" cy="${ys(curve[n - 1].val).toFixed(1)}" r="3" fill="#fdfcf8" stroke="#1c3d8f" stroke-width="2"/>`;
  out += `<text x="${padL}" y="${H - 4}">epoch 1</text><text x="${(W - padR).toFixed(1)}" y="${H - 4}" text-anchor="end">epoch ${n}</text>`;
  out += `<line x1="${padL + 62}" x2="${padL + 76}" y1="8" y2="8" stroke="#1c3d8f" stroke-width="2.2"/><text x="${padL + 80}" y="11">val (EMA)</text>`;
  out += `<line x1="${padL + 140}" x2="${padL + 154}" y1="8" y2="8" stroke="#8e99ab" stroke-width="1.6" stroke-dasharray="4 3"/><text x="${padL + 158}" y="11">train</text>`;
  return out + '</svg>';
}

/* ───────────────────────── search ───────────────────────── */

let searchTimer = 0;
let searchToken = 0;
let searchItems = [];
let searchCursor = -1;

function openSearch() {
  el.search.classList.add('is-open');
  el.searchInput.focus();
  el.searchInput.select?.();
}

function closeSearch({ clear = false } = {}) {
  el.searchResults.hidden = true;
  el.searchInput.setAttribute('aria-expanded', 'false');
  if (!el.searchInput.value.trim()) el.search.classList.remove('is-open');
  if (clear) {
    el.searchInput.value = '';
    el.search.classList.remove('is-open');
  }
}

function renderSearchResults(items, msg) {
  searchItems = items;
  searchCursor = -1;
  if (!items.length) {
    el.searchResults.innerHTML = `<li><div class="search__msg">${msg || 'No places found'}</div></li>`;
  } else {
    el.searchResults.innerHTML = items
      .map(
        (r, i) =>
          `<li role="option" aria-selected="false"><button type="button" data-i="${i}"><span class="res__name">${escapeHtml(r.name)}</span><span class="res__meta">${escapeHtml([r.admin1, r.country].filter(Boolean).join(', '))}</span></button></li>`
      )
      .join('');
  }
  el.searchResults.hidden = false;
  el.searchInput.setAttribute('aria-expanded', 'true');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function onSearchInput() {
  const q = el.searchInput.value.trim();
  clearTimeout(searchTimer);
  if (q.length < 2) {
    searchItems = [];
    el.searchResults.hidden = true;
    el.searchInput.setAttribute('aria-expanded', 'false');
    return;
  }
  const token = ++searchToken;
  searchTimer = setTimeout(async () => {
    try {
      const items = await W.searchPlaces(q);
      if (token !== searchToken) return;
      renderSearchResults(items);
    } catch (e) {
      if (token !== searchToken) return;
      renderSearchResults([], 'Search is unavailable right now');
    }
  }, 220);
}

function selectSearchResult(r) {
  if (!r) return;
  markInteraction();
  globe.flyTo(normLon(r.lon), clampLat(r.lat), 4.1);
  closeSearch({ clear: true });
  el.searchInput.blur();
  pinTo(r.lat, normLon(r.lon));
  S.probe.place = { name: r.name, region: [r.admin1, r.country].filter(Boolean).join(', '), country: r.country, countryCode: r.countryCode };
  renderPlace();
  toast(`${r.name}${r.country ? ', ' + r.country : ''} · pinned`, 2200);
}

/* ───────────────────────── UI bindings ───────────────────────── */

function bindUI() {
  // dock
  el.dock.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const b = e.target.closest('.mode');
    if (b) setPreview(b.dataset.mode);
  });
  el.dock.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    clearPreview();
  });
  el.dock.addEventListener('focusin', (e) => {
    const b = e.target.closest('.mode');
    if (b) setPreview(b.dataset.mode);
  });
  el.dock.addEventListener('focusout', (e) => {
    if (!el.dock.contains(e.relatedTarget)) clearPreview();
  });
  el.dock.addEventListener('click', (e) => {
    const b = e.target.closest('.mode');
    if (b) {
      lockMode(b.dataset.mode);
      if (e.detail === 0) clearPreview(); // keyboard activation: don't leave preview stuck
    }
  });
  // let touch taps on modes avoid sticky preview
  el.dock.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') clearPreview();
  });

  // rail: hover preview + click lock
  el.railTrack.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const t = e.target.closest('.rail__tick');
    if (!t) return;
    railPreview(t);
  });
  el.railTrack.addEventListener('pointerleave', () => railClearPreview());
  el.railTrack.addEventListener('click', (e) => {
    const t = e.target.closest('.rail__tick');
    if (!t) return;
    railLock(t);
  });
  el.railTrack.addEventListener('keydown', (e) => {
    if (railKind === 'ai') {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); stepLead(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); stepLead(-1); }
      else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); S.lead = 0; S.previewLead = null; refreshAiViews(); }
      else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); S.lead = 72; S.previewLead = null; refreshAiViews(); }
    } else if (railKind === 'radar') {
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepRain(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepRain(-1); }
      else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleRainPlay(); }
    }
  });
  el.railFoot.addEventListener('click', (e) => {
    const initBtn = e.target.closest('#rail-init');
    if (initBtn) {
      e.stopPropagation();
      cycleInit();
      return;
    }
    const play = e.target.closest('#rail-play');
    if (play) {
      e.stopPropagation();
      toggleRainPlay();
    }
  });
  el.railTrack.tabIndex = 0;

  // probe pin button
  $('#probe-pin').addEventListener('click', () => {
    if (S.pinned) unpin();
    else if (S.probe.key !== null || S.probe.status === 'ready') {
      pinTo(S.probe.lat, S.probe.lon);
      toast('Probe pinned · Esc to release', 2000);
    } else {
      toast('Hover a place first, then pin it — or simply click the globe');
    }
  });

  // chart seg toggle
  $('#chart-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-metric]');
    if (!b) return;
    S.chartMetric = b.dataset.metric;
    renderChart();
  });

  // method sheet
  $('#btn-method').addEventListener('click', () => {
    if (el.sheet.hidden) openSheet();
    else closeSheet();
  });
  $('#ai-chip')?.addEventListener('click', () => openSheet());
  el.sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-sheet]')) closeSheet();
  });

  // search
  el.search.addEventListener('click', (e) => {
    if (window.matchMedia('(max-width: 860px)').matches && !el.search.classList.contains('is-open')) {
      e.preventDefault();
      openSearch();
    }
  });
  el.searchInput.addEventListener('focus', () => el.search.classList.add('is-open'));
  el.searchInput.addEventListener('input', onSearchInput);
  el.searchInput.addEventListener('blur', () => {
    setTimeout(() => {
      if (!el.search.contains(document.activeElement)) closeSearch();
    }, 140);
  });
  el.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!searchItems.length) return;
      e.preventDefault();
      searchCursor = (searchCursor + (e.key === 'ArrowDown' ? 1 : -1) + searchItems.length) % searchItems.length;
      $$('button', el.searchResults).forEach((b, i) => {
        b.classList.toggle('is-cursor', i === searchCursor);
        b.parentElement.setAttribute('aria-selected', String(i === searchCursor));
        if (i === searchCursor) b.scrollIntoView({ block: 'nearest' });
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = searchItems[searchCursor >= 0 ? searchCursor : 0];
      if (pick) selectSearchResult(pick);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearch({ clear: true });
      el.searchInput.blur();
    }
  });
  el.searchResults.addEventListener('mousedown', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    e.preventDefault();
    selectSearchResult(searchItems[Number(b.dataset.i)]);
  });

  // document-level: reticle visibility, keys
  document.addEventListener('pointermove', (e) => {
    if (!globe) return;
    const onCanvas = e.target instanceof Element && e.target.closest('#map') && e.target.tagName === 'CANVAS';
    if (!onCanvas) el.reticle.classList.remove('is-on');
  });
  document.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && e.target.closest('#map') && e.target.tagName === 'CANVAS') {
      el.reticle.classList.add('is-down');
    }
  });
  document.addEventListener('pointerup', () => el.reticle.classList.remove('is-down'));

  document.addEventListener('keydown', (e) => {
    const typing = e.target instanceof HTMLElement && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable);
    if (e.key === 'Escape') {
      if (!el.sheet.hidden) {
        closeSheet();
        return;
      }
      if (typing) return;
      if (S.pinned) {
        unpin();
        return;
      }
      if (S.preview) {
        clearPreview();
        return;
      }
      return;
    }
    if (typing) return;
    if (!el.sheet.hidden) return;
    if (e.key === '/') {
      e.preventDefault();
      openSearch();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key >= '1' && e.key <= '7') {
      const idx = Number(e.key) - 1;
      const btn = $$('.mode', el.dock)[idx];
      if (btn) lockMode(btn.dataset.mode);
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !el.rail.hidden) {
      // only when not focused inside the rail (rail handles its own keys)
      if (el.rail.contains(e.target)) return;
      e.preventDefault();
      if (railKind === 'ai') stepLead(e.key === 'ArrowRight' ? 1 : -1);
      else if (railKind === 'radar') stepRain(e.key === 'ArrowRight' ? 1 : -1);
    }
    if (e.key === ' ' && railKind === 'radar' && !el.rail.hidden) {
      if (el.rail.contains(e.target)) return;
      e.preventDefault();
      toggleRainPlay();
    }
    if (e.key === 'm' || e.key === 'M') {
      if (el.sheet.hidden) openSheet();
      else closeSheet();
    }
  });

  // clock
  const tickClock = () => {
    const d = new Date();
    el.clock.textContent = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} UTC`;
  };
  tickClock();
  setInterval(tickClock, 1000);

  // touch hint copy
  if (window.matchMedia('(pointer: coarse)').matches) {
    const strong = $('.hint__text strong', el.hint);
    const span = $('.hint__text span', el.hint);
    if (strong) strong.textContent = 'Tap the planet';
    if (span) span.textContent = 'Tap anywhere to read the sky. Switch layers in the dock below.';
  }
  $('#dock-hint').textContent = window.matchMedia('(pointer: coarse)').matches ? 'Tap to switch · layers preview on first tap' : 'Hover to preview · click to switch';
}

function railPreview(tick) {
  if (railKind === 'ai') {
    if (S.previewLead === Number(tick.dataset.lead)) return;
    S.previewLead = Number(tick.dataset.lead);
    refreshAiViews();
  } else {
    const i = Number(tick.dataset.frame);
    if (S.rainPreview === i) return;
    S.rainPreview = i;
    applyRainFrame();
    updateRailDynamic();
    renderProbe();
  }
}

function railClearPreview() {
  if (railKind === 'ai') {
    if (S.previewLead === null) return;
    S.previewLead = null;
    refreshAiViews();
  } else if (railKind === 'radar') {
    if (S.rainPreview === null) return;
    S.rainPreview = null;
    applyRainFrame();
    syncRadarAutoplay();
    updateRailDynamic();
  }
}

function railLock(tick) {
  if (railKind === 'ai') {
    const lead = Number(tick.dataset.lead);
    S.lead = lead;
    S.previewLead = null;
    syncRadarAutoplay();
    refreshAiViews();
  } else {
    const i = Number(tick.dataset.frame);
    S.rainIdx = i;
    S.rainPreview = null;
    S.rainLocked = true;
    S.rainPlaying = false;
    applyRainFrame();
    syncRadarAutoplay();
    updateRailDynamic();
    renderProbe();
  }
}

function toggleRainPlay() {
  if (railKind !== 'radar') return;
  if (S.rainLocked || !S.rainPlaying) {
    S.rainLocked = false;
    S.rainPlaying = true;
  } else {
    S.rainPlaying = false;
  }
  syncRadarAutoplay();
  updateRailDynamic();
}

/* ───────────────────────── boot ───────────────────────── */

function finishBoot() {
  if (bootDone) return;
  bootDone = true;
  setBoot(100, 'Ready');
  el.app.dataset.ready = 'true';
  setTimeout(() => el.boot.classList.add('is-done'), 220);
  startIdleSpin();
  // populate the probe with live weather at the globe's opening view so the
  // panel reads as a weather instrument from the very first frame
  const effectiveW = window.innerWidth * Math.min(1, window.devicePixelRatio || 1);
  if (effectiveW > 860) {
    S.probe.lat = 20;
    S.probe.lon = 12;
    requestProbe(20, 12);
  }
  // load background feeds once the globe is on screen
  loadRainViewer();
  loadTrueColor();
  initAi();
}

function handleGlobeError(err) {
  setBoot(100, 'WebGL is required to render the globe — try a recent desktop or mobile browser.');
  console.error('Globe error', err);
}

function boot() {
  showLowDprNotice();
  setBoot(8, 'Calibrating instruments');
  chart = new Chart({
    root: $('#chart'),
    svg: $('#chart-svg'),
    tip: $('#chart-tip'),
    empty: $('#chart-empty'),
  });
  bindUI();
  try {
    globe = createGlobe($('#map'), {
      onLoad: () => {
        setBoot(62, 'Listening to the atmosphere');
        appliedMode = null;
        globe.applyMode(activeMode());
        appliedMode = activeMode();
        if (window.matchMedia('(pointer: coarse)').matches) globe.map.touchZoomRotate.enableRotation?.();
        // wait a beat so the first tiles are painted before lifting the veil
        setTimeout(finishBoot, 420);
      },
      onError: handleGlobeError,
    });
  } catch (err) {
    handleGlobeError(err);
    return;
  }
  globe.setPin(null);
  const map = globe.map;
  particles = new ParticleLayer($('#wind-canvas'), map);
  map.on('mousemove', onGlobeMove);
  map.on('mouseout', () => el.reticle.classList.remove('is-on'));
  map.on('click', onGlobeClick);
  map.on('touchstart', () => markInteraction());
  map.on('dragstart', () => {
    markInteraction();
    el.reticle.classList.remove('is-on');
  });
  map.on('zoomstart', (e) => {
    if (e.originalEvent) markInteraction();
  });
  map.on('wheel', () => {
    markInteraction();
    el.reticle.classList.remove('is-on');
  });
  map.on('contextmenu', (e) => e.preventDefault());
  setBoot(26, 'Waking the satellites');
  syncDock();
  updateRail();
  renderProbe();
  setTimeout(() => setBoot(44, 'Waking the satellites'), 350);
  // safety net: never trap the user behind the boot veil
  setTimeout(() => {
    if (!bootDone) finishBoot();
  }, 9000);
}

boot();
