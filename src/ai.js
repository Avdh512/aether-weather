/* AETHER-GNN engine: loads the model card, bundled replay cases and the live
   analysis snapshot, drives the inference worker, and samples fields. */

export const VARS = ['t2m', 'msl', 'u10', 'v10', 'tcwv', 'tp6'];
export const ROWS = 32;
export const COLS = 64;
export const N = ROWS * COLS;

export class AiEngine {
  constructor({ onEvent } = {}) {
    this.onEvent = onEvent || (() => {});
    this.worker = null;
    this.card = null;
    this.ready = false;
    this.inits = []; // { id, kind, name, short, sub, url, meta? }
    this.initIdx = 0;
    this.init = null; // { meta, time, state: {var: Float32Array} }
    this.result = null; // { key, initTime, leads: Map(lead → { fields }), ms }
    this.truth = null; // Map(lead → { fields }) for replay cases
    this.runId = 0;
    this.running = false;
    this.error = null;
    this.compare = null; // { key, initTime, points: [{lead, validTime, aether:{temp,rain}, ecmwf:{temp,rain}, gfs:{temp,rain}}] }
  }

  base(path) {
    return new URL(path, document.baseURI).href;
  }

  async bootstrap() {
    const cardRes = await fetch(this.base('models/model_card.json'));
    if (!cardRes.ok) throw new Error(`model card ${cardRes.status}`);
    this.card = await cardRes.json();

    // index of initial states: live snapshot first, then replay cases
    const list = [];
    try {
      const icRes = await fetch(this.base('data/ic_latest.json'), { cache: 'no-store' });
      if (icRes.ok) {
        const ic = await icRes.json();
        const ageH = (Date.now() / 1000 - Date.parse(ic.valid_time) / 1000) / 3600;
        list.push({
          id: 'live',
          kind: 'live',
          name: 'Live snapshot',
          short: 'Live',
          ageHours: ageH,
          time: ic.valid_time,
          sub: `${fmtInitTime(ic.valid_time)} · ${ic.source || 'operational analysis'}`,
          url: this.base('data/ic_latest.json'),
          meta: ic,
        });
      }
    } catch (e) {
      /* offline or first deploy without a snapshot yet */
    }
    this.inits = list;
    this.onEvent({ type: 'inits', inits: this.inits });

    try {
      const repRes = await fetch(this.base('data/replays.json'));
      if (repRes.ok) {
        const reps = await repRes.json();
        const age = (t) => (Date.now() - Date.parse(t)) / 86400000;
        // newest live snapshot first; replays after
        for (const r of reps) {
          this.inits.push({
            id: r.id,
            kind: 'replay',
            name: r.name,
            short: r.short || r.name,
            sub: r.sub || '',
            time: r.time,
            ageDays: age(r.time),
            url: this.base(r.file),
            blurb: r.blurb || '',
          });
        }
      }
    } catch (e) {
      /* no replays bundled */
    }
    if (this.inits.length) {
      // pick default init: freshest live snapshot if < 36h old, else newest replay
      const live = this.inits.find((i) => i.kind === 'live');
      if (live && live.ageHours <= 36) this.initIdx = 0;
      else {
        const firstReplay = this.inits.findIndex((i) => i.kind === 'replay');
        // keep live if it exists (even if stale) as second option; default to replay when stale
        this.initIdx = firstReplay >= 0 ? firstReplay : 0;
      }
      this.onEvent({ type: 'inits', inits: this.inits, initIdx: this.initIdx });
    }
  }

  /**
   * Lazily boot the inference worker: downloads the WASM runtime (~15 MB, ~4 MB
   * gzipped) and the ONNX model. Called when the AI layers are first touched, or
   * during idle time after the page is interactive.
   */
  ensureWorker() {
    if (this._workerPromise) return this._workerPromise;
    this._workerPromise = new Promise((resolve, reject) => {
      this._resolveReady = resolve;
      this._rejectReady = reject;
      try {
        this.worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
      } catch (err) {
        reject(err);
        return;
      }
      this.worker.onmessage = (e) => this._onMessage(e.data);
      this.worker.onerror = (e) => {
        this.error = e.message || 'Inference worker failed';
        this._rejectReady?.(new Error(this.error));
        this.onEvent({ type: 'error', message: this.error });
      };
      // In dev the ORT bundle can't resolve its own wasm URL, so we serve a copy
      // from /ort/. Production builds let Vite fingerprint and bundle the wasm.
      const wasmPaths = import.meta.env.DEV ? new URL('ort/', document.baseURI).href : null;
      this.worker.postMessage({
        type: 'init',
        wasmPaths,
        modelUrl: this.base(this.card.onnx || 'models/aether_gnn.onnx'),
        cardUrl: this.base('models/model_card.json'),
      });
    });
    // avoid an unhandled rejection if nobody is awaiting the warm-up call
    this._workerPromise.catch(() => {});
    return this._workerPromise;
  }

  _onMessage(msg) {
    if (msg.type === 'ready') {
      this.ready = true;
      this.error = null;
      this._resolveReady?.(true);
      this.onEvent({ type: 'ready' });
    } else if (msg.type === 'step') {
      if (msg.runId !== this.runId) return;
      const leads = new Map(this.result?.leads || []);
      leads.set(msg.lead, { fields: msg.state, validTime: msg.validTime });
      this.result = { ...(this.result || {}), initKey: this.initKey, leads };
      this.onEvent({ type: 'step', lead: msg.lead, step: msg.step, ms: msg.ms, validTime: msg.validTime });
    } else if (msg.type === 'done') {
      if (msg.runId !== this.runId) return;
      this.running = false;
      this.result.ms = msg.ms;
      this.onEvent({ type: 'done', ms: msg.ms });
    } else if (msg.type === 'error') {
      this.running = false;
      this.error = msg.message || 'Inference error';
      if (!msg.runId) {
        this._rejectReady?.(new Error(this.error));
        this.onEvent({ type: 'loaderror', message: this.error });
      } else {
        this.onEvent({ type: 'error', message: this.error });
      }
    }
  }

  get currentInitMeta() {
    return this.inits[this.initIdx] || null;
  }

  /** Fetch + flatten an initial-state file. */
  async loadInit(idx = this.initIdx) {
    const meta = this.inits[idx];
    if (!meta) throw new Error('No initial state available');
    const res = await fetch(meta.url);
    if (!res.ok) throw new Error(`init ${res.status}`);
    const raw = await res.json();
    const state = {};
    for (const v of VARS) state[v] = Float32Array.from(raw.state[v]);
    const out = {
      id: meta.id,
      kind: meta.kind,
      name: meta.name,
      time: Math.floor(Date.parse(raw.valid_time) / 1000),
      validTime: raw.valid_time,
      source: raw.source || meta.sub,
      state,
      raw,
    };
    return out;
  }

  /** Run the rollout for the currently selected initial state. */
  async run() {
    if (!this.ready) throw new Error(this.error || 'Model is still loading');
    const idx = this.initIdx;
    const meta = this.inits[idx];
    const ic = await this.loadInit(idx);
    this.init = ic;
    this.initMeta = meta;
    this.initKey = `${meta.id}@${ic.validTime}`;

    // replay truth (verification) if present
    this.truth = null;
    if (ic.raw.truth) {
      const truth = new Map();
      const zero = { fields: ic.state, validTime: ic.time };
      truth.set(0, zero);
      for (const [lead, obj] of Object.entries(ic.raw.truth)) {
        const fields = {};
        for (const v of VARS) fields[v] = Float32Array.from(obj[v]);
        truth.set(Number(lead), { fields, validTime: ic.time + Number(lead) * 3600 });
      }
      this.truth = truth;
    }
    this.compare = null;

    this.runId += 1;
    this.running = true;
    this.result = { initKey: this.initKey, leads: new Map([[0, { fields: ic.state, validTime: ic.time }]]), ms: 0 };
    const initPayload = { time: ic.time, state: ic.state, steps: 12 };
    const runId = this.runId;
    this.worker.postMessage({ type: 'run', runId, ...initPayload }, VARS.map((v) => ic.state[v].buffer.slice(0)));
    this.onEvent({ type: 'start', init: ic, initMeta: meta });
    return runId;
  }

  selectInit(idx) {
    if (idx === this.initIdx) return false;
    this.initIdx = ((idx % this.inits.length) + this.inits.length) % this.inits.length;
    return true;
  }

  maxLead() {
    if (!this.result?.leads) return 0;
    let m = 0;
    for (const k of this.result.leads.keys()) if (k > m) m = k;
    return m;
  }

  /** Fields for a lead hour; falls back to the highest computed lead ≤ requested. */
  fieldAt(lead, source = 'aether') {
    const map = source === 'truth' ? this.truth : this.result?.leads;
    if (!map) return null;
    if (map.has(lead)) return { lead, fields: map.get(lead).fields, exact: true };
    let best = -1;
    for (const k of map.keys()) if (k <= lead && k > best) best = k;
    if (best < 0) return null;
    return { lead: best, fields: map.get(best).fields, exact: false };
  }
}

/* nearest grid cell for a coordinate */
export function nearestCell(lat, lon, grid) {
  const latArr = grid.lat;
  let li = 0;
  let best = Infinity;
  for (let i = 0; i < latArr.length; i++) {
    const d = Math.abs(latArr[i] - lat);
    if (d < best) {
      best = d;
      li = i;
    }
  }
  const nLon = grid.lon.length;
  const lonN = ((lon % 360) + 360) % 360;
  const ci = Math.round(lonN / (360 / nLon)) % nLon;
  return { li, ci, idx: li * nLon + ci, lat: latArr[li], lon: grid.lon[ci] };
}

export function fmtInitTime(iso) {
  const d = new Date(iso);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${String(d.getUTCDate()).padStart(2, '0')} ${mon} ${String(d.getUTCHours()).padStart(2, '0')}:00 UTC`;
}
