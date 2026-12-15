/* Colour ramps + turning 32×64 model fields into Mercator-draped overlays. */

export const TEMP_RANGE = [-40, 42];
export const RAIN_RANGE = [0, 25];
export const WIND_RANGE = [0, 34];

/* [value, r, g, b, alpha] */
const TEMP_STOPS = [
  [-40, 30, 28, 104, 0.64],
  [-30, 58, 52, 168, 0.76],
  [-20, 72, 92, 214, 0.84],
  [-10, 62, 150, 232, 0.87],
  [0, 64, 196, 214, 0.88],
  [8, 86, 214, 170, 0.88],
  [16, 214, 220, 112, 0.88],
  [24, 252, 208, 88, 0.9],
  [32, 250, 140, 68, 0.92],
  [38, 236, 64, 84, 0.93],
  [44, 206, 36, 120, 0.94],
];

const RAIN_STOPS = [
  [0.01, 110, 235, 225, 0.0],
  [0.12, 72, 214, 206, 0.48],
  [0.6, 52, 152, 246, 0.7],
  [2.0, 92, 106, 252, 0.82],
  [5.0, 172, 96, 246, 0.88],
  [12.0, 250, 108, 180, 0.92],
  [25.0, 255, 214, 150, 0.95],
  [40.0, 255, 242, 214, 0.97],
];

/* tuned for light imagery: deep teal → cobalt → indigo → amber → red */
const WIND_STOPS = [
  [0, 12, 122, 134, 1],
  [3, 28, 61, 143, 1],
  [7, 72, 64, 186, 1],
  [12, 150, 82, 150, 1],
  [18, 214, 122, 8, 1],
  [26, 196, 58, 42, 1],
  [36, 110, 22, 28, 1],
];

function makeSampler(stops) {
  return (v) => {
    if (v <= stops[0][0]) return [stops[0][1], stops[0][2], stops[0][3], stops[0][4]];
    const last = stops[stops.length - 1];
    if (v >= last[0]) return [last[1], last[2], last[3], last[4]];
    let lo = 0;
    let hi = stops.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (stops[mid][0] <= v) lo = mid;
      else hi = mid;
    }
    const a = stops[lo];
    const b = stops[hi];
    const t = (v - a[0]) / (b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t];
  };
}

/* filled wind-speed map (m/s): calm → transparent, strong → magenta */
const WIND_HEAT_STOPS = [
  [0.0, 186, 226, 228, 0.0],
  [1.5, 150, 216, 220, 0.3],
  [4.0, 84, 178, 222, 0.5],
  [7.5, 62, 118, 226, 0.62],
  [11.0, 104, 84, 218, 0.7],
  [15.0, 168, 84, 178, 0.76],
  [20.0, 232, 126, 62, 0.8],
  [27.0, 214, 54, 60, 0.85],
  [36.0, 126, 26, 84, 0.9],
];

/* particle colours: deep teal (calm) → cobalt → indigo → brick → plum (gale) */
const WIND_PARTICLE_STOPS = [
  [0, 12, 111, 124, 1],
  [4, 28, 61, 143, 1],
  [9, 59, 47, 168, 1],
  [15, 176, 57, 47, 1],
  [26, 122, 27, 78, 1],
];

export const sampleTemp = makeSampler(TEMP_STOPS);
export const sampleRain = makeSampler(RAIN_STOPS);
export const sampleWind = makeSampler(WIND_STOPS);
export const sampleWindHeat = makeSampler(WIND_HEAT_STOPS);
const sampleWindParticle = makeSampler(WIND_PARTICLE_STOPS);

export const WIND_HEAT_RANGE = [0, 36];

export function windParticleCss(speed, alpha = 1) {
  const [r, g, b] = sampleWindParticle(speed);
  return `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
}

export function rgbCss([r, g, b], alpha = 1) {
  return alpha >= 1 ? `rgb(${r | 0} ${g | 0} ${b | 0})` : `rgb(${r | 0} ${g | 0} ${b | 0} / ${alpha})`;
}

export function windCss(speed) {
  const c = sampleWind(speed);
  return rgbCss(c, 1);
}

/* ── field → Mercator image ─────────────────────────────────────────── */

const COORDS = [
  [-180, 85.051129],
  [180, 85.051129],
  [180, -85.051129],
  [-180, -85.051129],
];
export const MERCATOR_COORDS = COORDS;

/**
 * Resample a lat-ascending field (row-major, longitude from 0° eastward, wrapping)
 * onto a Web-Mercator 2:1 canvas so MapLibre can drape it on the globe without
 * distorting latitude. Defaults to the model's 32×64 mesh; wind grids pass their
 * own geometry via opts.
 *
 * opts: {
 *   kind: 'temp' | 'rain' | 'wind', contours?: boolean, width?, height?,
 *   extent?: [min,max], rows?, cols?, lat0?, dlat?, dlon?
 * }
 */
export function fieldToPng(values, opts = {}) {
  const { kind = 'temp', width: W = 1024, height: H = 512, extent } = opts;
  const rows = opts.rows ?? 32;
  const cols = opts.cols ?? 64;
  const lat0 = opts.lat0 ?? -87.1875;
  const dlat = opts.dlat ?? 5.625;
  const dlon = opts.dlon ?? 5.625;
  const contours = opts.contours ?? kind !== 'rain';
  const sampler = kind === 'temp' ? sampleTemp : kind === 'rain' ? sampleRain : sampleWindHeat;
  const [min, max] = extent || (kind === 'temp' ? TEMP_RANGE : kind === 'rain' ? RAIN_RANGE : WIND_HEAT_RANGE);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  // Precompute row → grid-y mapping (lat via inverse Mercator)
  const gy = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / H))) * 180) / Math.PI;
    gy[y] = (lat - lat0) / dlat;
  }

  // Precompute bilinear corner weights along x (same for every row)
  const fx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const lon = ((x + 0.5) / W) * 360 - 180;
    fx[x] = ((lon + 360) % 360) / dlon;
  }

  const sample = (latF, fi, out, o) => {
    let y0 = Math.floor(latF);
    const ty = latF - y0;
    let y1 = y0 + 1;
    if (y0 < 0) { y0 = 0; y1 = 0; }
    if (y1 > rows - 1) { y1 = rows - 1; y0 = Math.min(y0, rows - 1); }
    if (y0 > rows - 1) y0 = rows - 1;
    let x0 = Math.floor(fi) % cols;
    let tx = fi - Math.floor(fi);
    const x1 = (x0 + 1) % cols;
    if (x0 < 0) x0 += cols;
    const a = values[y0 * cols + x0];
    const b = values[y0 * cols + x1];
    const c = values[y1 * cols + x0];
    const d = values[y1 * cols + x1];
    const top = a + (b - a) * tx;
    const bot = c + (d - c) * tx;
    out[o] = top + (bot - top) * ty;
  };

  // Working buffers of grid values for optional contour lines
  const tmp = new Float32Array(1);
  const contourStep = kind === 'temp' ? 5 : kind === 'wind' ? 4 : 4;
  const contourLift = kind === 'temp' ? 0.22 : kind === 'wind' ? 0.2 : 0.12;
  const gamma = kind === 'rain' ? 0.62 : 1;
  let prevRow = contours ? new Float32Array(W) : null;
  let curRow = contours ? new Float32Array(W) : null;

  for (let y = 0; y < H; y++) {
    const latF = gy[y];
    for (let x = 0; x < W; x++) {
      sample(latF, fx[x], tmp, 0);
      const v = tmp[0];
      let t = (v - min) / (max - min);
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const rampVal = gamma !== 1 ? min + (max - min) * Math.pow(t, 1 / gamma) : min + (max - min) * t;
      let [r, g, b, a] = sampler(rampVal);
      if (contours) {
        curRow[x] = v;
        const above = y > 0 && Math.floor(v / contourStep) !== Math.floor(prevRow[x] / contourStep);
        const left = x > 0 && Math.floor(v / contourStep) !== Math.floor(curRow[x - 1] / contourStep);
        if ((above || left) && a > 0.16) {
          r += (255 - r) * contourLift;
          g += (255 - g) * contourLift;
          b += (255 - b) * contourLift;
          a = Math.min(1, a + 0.06);
        }
      }
      const o = (y * W + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a * 255;
    }
    if (contours) {
      const swap = prevRow;
      prevRow = curRow;
      curRow = swap;
    }
  }

  ctx.putImageData(img, 0, 0);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(URL.createObjectURL(blob)), 'image/png');
  });
}

/** Wind-speed heat image for a WindField (imported lazily to avoid a cycle). */
export function windSpeedToPng(field) {
  const nLat = field.nLat;
  const nLon = field.nLon;
  const vals = new Float32Array(nLat * nLon);
  for (let i = 0; i < vals.length; i++) vals[i] = Math.hypot(field.u[i], field.v[i]);
  return fieldToPng(vals, {
    kind: 'wind',
    rows: nLat,
    cols: nLon,
    lat0: field.lats[0],
    dlat: nLat > 1 ? field.lats[1] - field.lats[0] : 1,
    dlon: field.dlon,
  });
}
