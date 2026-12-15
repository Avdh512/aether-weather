/* AETHER-GNN inference worker. Runs the ONNX model with ORT WebAssembly and
   rolls the global state forward in 6-hour steps. No network calls except
   loading the model, card and WASM runtime from this site's own origin. */

import * as ort from 'onnxruntime-web/wasm';

const ROWS = 32;
const COLS = 64;
const N = ROWS * COLS;
const VARS = ['t2m', 'msl', 'u10', 'v10', 'tcwv', 'tp6'];
const DT = 21600; // 6 h

let session = null;
let card = null;
let staticCond = null; // 6 × 2048 planes: lsm, z_km, sinlat, coslat, sinlon, coslon
let mean = null;
let std = null;

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

async function init({ wasmPaths, modelUrl, cardUrl }) {
  if (wasmPaths) ort.env.wasm.wasmPaths = wasmPaths;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.logLevel = 'error';

  const [cardRes, modelRes] = await Promise.all([fetch(cardUrl), fetch(modelUrl)]);
  if (!cardRes.ok) throw new Error(`model card ${cardRes.status}`);
  if (!modelRes.ok) throw new Error(`model ${modelRes.status}`);
  card = await cardRes.json();
  mean = card.norm.mean;
  std = card.norm.std;

  const lat = card.grid.lat;
  const lon = card.grid.lon;
  staticCond = new Float32Array(6 * N);
  for (let j = 0; j < ROWS; j++) {
    const latR = (lat[j] * Math.PI) / 180;
    for (let i = 0; i < COLS; i++) {
      const lonR = (lon[i] * Math.PI) / 180;
      const idx = j * COLS + i;
      staticCond[idx] = card.static.lsm[idx];
      staticCond[N + idx] = card.static.z_km[idx];
      staticCond[2 * N + idx] = Math.sin(latR);
      staticCond[3 * N + idx] = Math.cos(latR);
      staticCond[4 * N + idx] = Math.sin(lonR);
      staticCond[5 * N + idx] = Math.cos(lonR);
    }
  }

  const bytes = new Uint8Array(await modelRes.arrayBuffer());
  session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
}

function condAt(unix) {
  const cond = new Float32Array(10 * N);
  cond.set(staticCond, 0);
  const d = new Date(unix * 1000);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const doy = Math.floor((unix * 1000 - yearStart) / 86400000) + 1;
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60;
  const da = (2 * Math.PI * ((doy - 1) + hour / 24)) / 365.25;
  const ha = (2 * Math.PI * hour) / 24;
  const sd = Math.sin(da);
  const cd = Math.cos(da);
  const sh = Math.sin(ha);
  const ch = Math.cos(ha);
  for (let i = 0; i < N; i++) {
    cond[6 * N + i] = sd;
    cond[7 * N + i] = cd;
    cond[8 * N + i] = sh;
    cond[9 * N + i] = ch;
  }
  return cond;
}

async function run({ runId, time, state, steps }) {
  const t0 = performance.now();
  // normalise input state
  let norm = new Float32Array(6 * N);
  for (let c = 0; c < 6; c++) {
    const src = state[VARS[c]];
    const m = mean[c];
    const s = std[c];
    for (let i = 0; i < N; i++) norm[c * N + i] = (src[i] - m) / s;
  }

  let t = time;
  for (let k = 1; k <= steps; k++) {
    const cond = condAt(t);
    const feeds = {
      state: new ort.Tensor('float32', norm, [1, 6, ROWS, COLS]),
      cond: new ort.Tensor('float32', cond, [1, 10, ROWS, COLS]),
    };
    const out = await session.run(feeds);
    const y = out[session.outputNames[0]].data;
    const next = new Float32Array(6 * N);
    next.set(y.subarray(0, 6 * N));
    norm = next;

    // denormalise for the UI
    const phys = {};
    for (let c = 0; c < 6; c++) {
      const arr = new Float32Array(N);
      const m = mean[c];
      const s = std[c];
      for (let i = 0; i < N; i++) arr[i] = norm[c * N + i] * s + m;
      if (VARS[c] === 'tp6') for (let i = 0; i < N; i++) if (arr[i] < 0) arr[i] = 0;
      if (VARS[c] === 'tcwv') for (let i = 0; i < N; i++) if (arr[i] < 0.05) arr[i] = 0.05;
      phys[VARS[c]] = arr;
    }
    t += DT;
    post(
      { type: 'step', runId, step: k, lead: k * 6, validTime: t, state: phys, ms: Math.round(performance.now() - t0) },
      VARS.map((v) => phys[v].buffer)
    );
  }
  post({ type: 'done', runId, ms: Math.round(performance.now() - t0) });
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      await init(msg);
      post({ type: 'ready' });
    } else if (msg.type === 'run') {
      await run(msg);
    }
  } catch (err) {
    post({ type: 'error', runId: msg.runId, message: String(err?.message || err) });
  }
};
