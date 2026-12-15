/* Weather + place data access. Every endpoint here is public and keyless. */

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const REVERSE = 'https://api.bigdatacloud.net/data/reverse-geocode-client';

/* WMO weather interpretation codes → label + glyph id */
const WMO = {
  0: ['Clear sky', 'clear'],
  1: ['Mainly clear', 'partly'],
  2: ['Partly cloudy', 'partly'],
  3: ['Overcast', 'cloud'],
  45: ['Fog', 'fog'],
  48: ['Rime fog', 'fog'],
  51: ['Light drizzle', 'drizzle'],
  53: ['Drizzle', 'drizzle'],
  55: ['Dense drizzle', 'drizzle'],
  56: ['Freezing drizzle', 'sleet'],
  57: ['Freezing drizzle', 'sleet'],
  61: ['Light rain', 'rain'],
  63: ['Rain', 'rain'],
  65: ['Heavy rain', 'heavy-rain'],
  66: ['Freezing rain', 'sleet'],
  67: ['Freezing rain', 'sleet'],
  71: ['Light snow', 'snow'],
  73: ['Snow', 'snow'],
  75: ['Heavy snow', 'snow'],
  77: ['Snow grains', 'snow'],
  80: ['Light showers', 'rain'],
  81: ['Rain showers', 'rain'],
  82: ['Violent showers', 'heavy-rain'],
  85: ['Snow showers', 'snow'],
  86: ['Heavy snow showers', 'snow'],
  95: ['Thunderstorm', 'thunder'],
  96: ['Thunderstorm, hail', 'thunder'],
  99: ['Thunderstorm, hail', 'thunder'],
};

export function describeCode(code, isDay = 1) {
  const entry = WMO[code] ?? ['—', 'cloud'];
  let glyph = entry[1];
  if (isDay === 0 && glyph === 'clear') glyph = 'clear-night';
  if (isDay === 0 && glyph === 'partly') glyph = 'partly-night';
  return { label: entry[0], glyph, code };
}

/* debounce-friendly rounded key for Open-Meteo's ~11 km grid */
export function cellKey(lat, lon) {
  const la = Math.round(lat * 2) / 2;
  let lo = Math.round(lon * 2) / 2;
  if (lo > 180) lo -= 360;
  if (lo < -180) lo += 360;
  return `${la.toFixed(1)},${lo.toFixed(1)}`;
}

export function preciseKey(lat, lon) {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

async function getJSON(url, { signal, timeout = 14000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), timeout);
  const onAbort = () => ctrl.abort('outer');
  if (signal) {
    if (signal.aborted) ctrl.abort('outer');
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

const probeCache = new Map();
const placeCache = new Map();

/**
 * Live conditions + next 24 h for a point.
 * Returns a compact, UI-ready object.
 */
export async function fetchProbe(lat, lon, { signal } = {}) {
  const key = cellKey(lat, lon);
  const hit = probeCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 60 * 1000) return hit.data;

  const q = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    current:
      'temperature_2m,relative_humidity_2m,dew_point_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    hourly: 'temperature_2m,precipitation_probability,precipitation,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min',
    forecast_days: '2',
    timezone: 'auto',
    wind_speed_unit: 'ms',
  });
  const j = await getJSON(`${FORECAST}?${q}`, { signal });
  const c = j.current;
  const offset = j.utc_offset_seconds ?? 0;
  const curEpoch = Math.floor(Date.parse(`${c.time}Z`) / 1000); // "Z" is a lie — it's local time; treat as wall-clock
  const nowUtc = Date.now() / 1000;
  // Local wall-clock "now" at the probed location = UTC now + offset
  const localNow = nowUtc + offset;
  // index of the hour containing localNow inside hourly.time (local wall-clock strings)
  const hourlyEpochs = j.hourly.time.map((t) => Date.parse(`${t}Z`) / 1000);
  let idx = hourlyEpochs.findIndex((e) => localNow < e + 3600);
  if (idx < 0) idx = 0;
  const next = [];
  for (let k = idx; k < Math.min(idx + 25, j.hourly.time.length); k++) {
    next.push({
      t: hourlyEpochs[k],
      temp: j.hourly.temperature_2m[k],
      rain: j.hourly.precipitation[k] ?? 0,
      pop: j.hourly.precipitation_probability?.[k] ?? 0,
      code: j.hourly.weather_code?.[k],
    });
  }
  const data = {
    current: {
      temp: c.temperature_2m,
      feels: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
      dew: c.dew_point_2m,
      precip: c.precipitation,
      code: c.weather_code,
      isDay: c.is_day,
      cloud: c.cloud_cover,
      pressure: c.pressure_msl,
      windSpeed: c.wind_speed_10m,
      windDir: c.wind_direction_10m,
      gusts: c.wind_gusts_10m,
      time: c.time,
    },
    today: { max: j.daily.temperature_2m_max[0], min: j.daily.temperature_2m_min[0] },
    hourly: next,
    utcOffset: offset,
    timezone: j.timezone,
    timezoneAbbr: j.timezone_abbreviation,
    fetchedAt: Date.now(),
    curEpoch,
    localNow,
  };
  probeCache.set(key, { at: Date.now(), data });
  if (probeCache.size > 400) probeCache.delete(probeCache.keys().next().value);
  return data;
}

/** Human place name for a coordinate (BigDataCloud, keyless). */
export async function reverseGeocode(lat, lon, { signal } = {}) {
  const key = preciseKey(lat, lon);
  if (placeCache.has(key)) return placeCache.get(key);
  try {
    const q = new URLSearchParams({
      latitude: lat.toFixed(3),
      longitude: lon.toFixed(3),
      localityLanguage: 'en',
    });
    const j = await getJSON(`${REVERSE}?${q}`, { signal, timeout: 7000 });
    const tidy = (s) => {
      if (!s) return '';
      const parts = String(s).trim().split(/\s+/);
      return parts.filter((p, i) => i === 0 || p.toLowerCase() !== parts[i - 1].toLowerCase()).join(' ');
    };
    const name = tidy(j.city) || tidy(j.locality) || tidy(j.principalSubdivision) || tidy(j.countryName) || '';
    const sub = tidy(j.principalSubdivision);
    const country = tidy(j.countryName);
    const region = [sub && sub.toLowerCase() !== name.toLowerCase() ? sub : '', country].filter(Boolean).join(', ');
    const place = { name, region, country, countryCode: j.countryCode || '' };
    placeCache.set(key, place);
    if (placeCache.size > 500) placeCache.delete(placeCache.keys().next().value);
    return place;
  } catch {
    return { name: '', region: '', country: '', countryCode: '' };
  }
}

/** City search (Open-Meteo geocoding). */
export async function searchPlaces(query, { signal } = {}) {
  const q = new URLSearchParams({ name: query, count: '6', language: 'en', format: 'json' });
  const j = await getJSON(`${GEOCODE}?${q}`, { signal, timeout: 8000 });
  return (j.results || []).map((r) => ({
    id: r.id,
    name: r.name,
    admin1: r.admin1 || '',
    country: r.country || '',
    countryCode: r.country_code || '',
    lat: r.latitude,
    lon: r.longitude,
    population: r.population || 0,
  }));
}

/**
 * Operational model comparison at a point: ECMWF IFS vs GFS (Open-Meteo).
 * Hourly values from 00Z of the current UTC day. Cached briefly.
 */
const compareCache = new Map();
export async function fetchCompare(lat, lon, { signal } = {}) {
  const key = cellKey(lat, lon);
  const hit = compareCache.get(key);
  if (hit && Date.now() - hit.at < 20 * 60 * 1000) return hit.data;
  const q = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    hourly: 'temperature_2m,precipitation',
    models: 'ecmwf_ifs025,gfs_seamless',
    forecast_days: '5',
    past_days: '1',
    timezone: 'GMT',
    wind_speed_unit: 'ms',
  });
  const j = await getJSON(`${FORECAST}?${q}`, { signal });
  const h = j.hourly;
  const epochs = h.time.map((t) => Date.parse(`${t}Z`) / 1000);
  const pick = (name) => {
    const arr = h[name];
    if (!Array.isArray(arr)) return null;
    return { epochs, values: arr };
  };
  const data = {
    ecmwf: {
      temp: pick('temperature_2m_ecmwf_ifs025'),
      rain: pick('precipitation_ecmwf_ifs025'),
    },
    gfs: {
      temp: pick('temperature_2m_gfs_seamless'),
      rain: pick('precipitation_gfs_seamless'),
    },
  };
  compareCache.set(key, { at: Date.now(), data });
  if (compareCache.size > 200) compareCache.delete(compareCache.keys().next().value);
  return data;
}

/** Value of a model series at a unix time, optionally accumulated over `hours`. */
export function seriesAt(series, epoch, { accumulateHours = 0 } = {}) {
  if (!series) return null;
  const step = 3600;
  const i = series.epochs.indexOf(epoch);
  if (accumulateHours && accumulateHours > 1) {
    const j = i - (accumulateHours - 1);
    if (i < 0 || j < 0) return null;
    let s = 0;
    for (let k = j; k <= i; k++) {
      const v = series.values[k];
      if (v == null) return null;
      s += v;
    }
    return s;
  }
  return i >= 0 ? series.values[i] : null;
}

/* ───────────── RainViewer radar ───────────── */

export async function fetchRainViewer({ signal } = {}) {
  const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json', { signal, timeout: 9000 });
  const past = j.radar?.past || [];
  const nowcast = j.radar?.nowcast || [];
  const frames = [...past, ...nowcast].map((f, i) => ({
    time: f.time,
    path: f.path,
    nowcast: i >= past.length,
  }));
  return { host: j.host, frames, generated: j.generated };
}

/* ───────────── NASA GIBS date resolution ───────────── */

const gibsCache = new Map();
/**
 * GIBS publishes imagery with a lag. Probe the newest available date for a
 * layer by requesting the tiny zoom-0 tile; step back day by day.
 */
export async function resolveGibsDate({ layer, tileMatrixSet, ext, maxBack = 45, signal } = {}) {
  const key = `${layer}|${tileMatrixSet}|${ext}`;
  if (gibsCache.has(key)) return gibsCache.get(key);
  const day = 86400000;
  const start = Date.now();
  const probe = async (i) => {
    const d = new Date(start - i * day).toISOString().slice(0, 10);
    const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${d}/${tileMatrixSet}/0/0/0.${ext}`;
    try {
      const res = await fetch(url, { signal, cache: 'force-cache' });
      if (res.ok) {
        await res.arrayBuffer();
        return { date: d, ageDays: i };
      }
      res.body?.cancel?.().catch?.(() => {});
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    return null;
  };
  // probe in parallel batches so a long publishing lag costs a handful of round-trips
  const BATCH = 8;
  for (let base = 0; base <= maxBack; base += BATCH) {
    const idxs = [];
    for (let i = base; i < Math.min(base + BATCH, maxBack + 1); i++) idxs.push(i);
    const results = await Promise.all(idxs.map(probe));
    const hit = results.find(Boolean);
    if (hit) {
      gibsCache.set(key, hit);
      return hit;
    }
  }
  return null;
}

/* ───────────── live wind field (GFS via Open-Meteo) ───────────── */

/* 13 × 30 = 390-point global grid (12° spacing) — enough for a smooth filled
   wind-speed map plus Windy-style particles. Fetched in three paced batches so
   the free Open-Meteo quota (600 location-calls / minute) is respected. */
export const WIND_LATS = [-72, -60, -48, -36, -24, -12, 0, 12, 24, 36, 48, 60, 72];
export const WIND_LONS = Array.from({ length: 30 }, (_, i) => i * 12);
const WIND_CACHE_KEY = 'aether-wind-v2';
const WIND_TTL = 25 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let windPromise = null;
export function fetchWindGrid({ signal, force = false } = {}) {
  if (windPromise) return windPromise;
  windPromise = (async () => {
    if (!force) {
      try {
        const cached = JSON.parse(sessionStorage.getItem(WIND_CACHE_KEY) || 'null');
        if (cached && Date.now() - cached.at < WIND_TTL && cached.lats?.length === WIND_LATS.length) return cached.data;
      } catch (e) {
        /* ignore cache errors */
      }
    }
    const rows = WIND_LATS.length;
    const cols = WIND_LONS.length;
    const u = Array.from({ length: rows }, () => new Float32Array(cols));
    const v = Array.from({ length: rows }, () => new Float32Array(cols));
    let speedMax = 0;
    let stamp = null;
    const points = [];
    for (const la of WIND_LATS) for (const lo of WIND_LONS) points.push([la, lo > 180 ? lo - 360 : lo]);
    const BATCH = 130; // 3 requests for 390 points
    for (let b = 0; b < points.length; b += BATCH) {
      const chunk = points.slice(b, b + BATCH);
      const q = new URLSearchParams({
        latitude: chunk.map((p) => p[0]).join(','),
        longitude: chunk.map((p) => p[1]).join(','),
        current: 'wind_speed_10m,wind_direction_10m',
        wind_speed_unit: 'ms',
        models: 'gfs_seamless',
        timezone: 'GMT',
      });
      const j = await getJSON(`${FORECAST}?${q}`, { signal, timeout: 25000 });
      const arr = Array.isArray(j) ? j : [j];
      arr.forEach((p, k) => {
        const gi = b + k;
        const r = Math.floor(gi / cols);
        const c = gi % cols;
        const sp = p.current?.wind_speed_10m ?? 0;
        const dir = ((p.current?.wind_direction_10m ?? 0) * Math.PI) / 180; // meteorological: from
        if (r < rows) {
          u[r][c] = -sp * Math.sin(dir);
          v[r][c] = -sp * Math.cos(dir);
          speedMax = Math.max(speedMax, sp);
        }
        if (!stamp && p.current?.time) stamp = p.current.time;
      });
      if (b + BATCH < points.length) await sleep(900);
    }
    const data = { lats: WIND_LATS, lons: WIND_LONS, u, v, speedMax, time: stamp, count: rows * cols };
    try {
      sessionStorage.setItem(WIND_CACHE_KEY, JSON.stringify({ at: Date.now(), lats: WIND_LATS, data }));
    } catch (e) {
      /* storage full / disabled */
    }
    return data;
  })();
  windPromise.catch(() => { windPromise = null; });
  return windPromise;
}

export function fmtLat(lat) {
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}`;
}
export function fmtLon(lon) {
  let lo = lon;
  if (lo > 180) lo -= 360;
  if (lo < -180) lo += 360;
  return `${Math.abs(lo).toFixed(2)}° ${lo >= 0 ? 'E' : 'W'}`;
}
