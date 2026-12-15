/* Wind map engine: a bilinear wind field on a uniform lat–lon grid plus a
   Windy-style animated particle layer drawn on a canvas above the globe. */

import { windParticleCss } from './color.js';

export class WindField {
  /**
   * @param {object} o
   * @param {number[]} o.lats ascending latitudes (rows)
   * @param {number[]} o.lons longitudes starting near 0, uniform spacing, wrapping at 360
   * @param {Float32Array} o.u flat u component (m/s), row-major [latIdx * nLon + lonIdx]
   * @param {Float32Array} o.v flat v component (m/s)
   */
  constructor({ lats, lons, u, v }) {
    this.lats = lats;
    this.lons = lons;
    this.nLat = lats.length;
    this.nLon = lons.length;
    this.lon0 = lons[0];
    this.dlon = this.nLon > 1 ? (lons[this.nLon - 1] - lons[0]) / (this.nLon - 1) : 360;
    if (this.dlon <= 0) this.dlon += 360;
    this.u = u;
    this.v = v;
    this.sampler = new WindSampler(this);
  }
}

/** Fast bilinear sampler reused by particles and the probe. */
export class WindSampler {
  constructor(field) {
    this.f = field;
    this.lats = field.lats;
    this.nLat = field.nLat;
    this.nLon = field.nLon;
    this.lon0 = field.lon0;
    this.dlon = field.dlon;
    this.u = field.u;
    this.v = field.v;
  }

  /** @returns {[number, number]} [u, v] in m/s at (lon, lat) */
  sample(lon, lat) {
    const { lats, nLat, nLon, lon0, dlon, u, v } = this;
    // latitude: clamp outside the grid
    let j;
    let fy;
    if (lat <= lats[0]) {
      j = 0;
      fy = 0;
    } else if (lat >= lats[nLat - 1]) {
      j = nLat - 2;
      fy = 1;
    } else {
      fy = (lat - lats[0]) / (lats[nLat - 1] - lats[0]) * (nLat - 1);
      j = Math.floor(fy);
      fy -= j;
      if (j > nLat - 2) j = nLat - 2;
    }
    // longitude: wrap
    let lo = (lon - lon0) % 360;
    if (lo < 0) lo += 360;
    const fxLon = lo / dlon;
    const i0 = Math.floor(fxLon) % nLon;
    const i1 = (i0 + 1) % nLon;
    const fx = fxLon - Math.floor(fxLon);
    const a = j * nLon + i0;
    const b = j * nLon + i1;
    const c = (j + 1) * nLon + i0;
    const d = (j + 1) * nLon + i1;
    const uu = (u[a] * (1 - fx) + u[b] * fx) * (1 - fy) + (u[c] * (1 - fx) + u[d] * fx) * fy;
    const vv = (v[a] * (1 - fx) + v[b] * fx) * (1 - fy) + (v[c] * (1 - fx) + v[d] * fx) * fy;
    return [uu, vv];
  }

  /** speed in m/s */
  speed(lon, lat) {
    const [u, v] = this.sample(lon, lat);
    return Math.hypot(u, v);
  }
}

/** Build a WindField from the Open-Meteo multi-point grid (rows of arrays). */
export function fieldFromOpenMeteo(grid) {
  const nLat = grid.lats.length;
  const nLon = grid.lons.length;
  const u = new Float32Array(nLat * nLon);
  const v = new Float32Array(nLat * nLon);
  for (let j = 0; j < nLat; j++) {
    for (let i = 0; i < nLon; i++) {
      u[j * nLon + i] = grid.u[j][i];
      v[j * nLon + i] = grid.v[j][i];
    }
  }
  return new WindField({ lats: grid.lats, lons: grid.lons, u, v });
}

/** Build a WindField from AETHER-GNN's predicted 10 m wind (flat 32×64 fields). */
export function fieldFromAi(fields, cardGrid) {
  return new WindField({ lats: cardGrid.lat, lons: cardGrid.lon, u: Float32Array.from(fields.u10), v: Float32Array.from(fields.v10) });
}

/* ───────────────────────── particle layer ───────────────────────── */

export class ParticleLayer {
  constructor(canvas, map) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = map;
    this.field = null;
    this.sampler = null;
    this.particles = [];
    this.running = false;
    this.raf = 0;
    this.last = 0;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
    this._allocate();
  }

  _disc() {
    const c = this.map.project(this.map.getCenter());
    const zoom = this.map.getZoom();
    const r = ((256 * Math.pow(2, zoom)) / Math.PI) * 0.975;
    return { x: c.x, y: c.y, r, zoom };
  }

  _allocate() {
    const count = Math.round(Math.min(2600, Math.max(450, (this.w * this.h) / 1000)));
    const parts = [];
    for (let i = 0; i < count; i++) parts.push({ lon: null, lat: null, px: 0, py: 0, age: 0, max: 60, speed: 0, seeded: false });
    this.particles = parts;
    if (this.field) this._seedAll();
  }

  _seedAll() {
    const d = this._disc();
    for (const p of this.particles) this._spawn(p, d);
  }

  _spawn(p, d = this._disc()) {
    p.lon = null;
    p.seeded = false;
    for (let tries = 0; tries < 8; tries++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * d.r * 0.985;
      const x = d.x + Math.cos(a) * rr;
      const y = d.y + Math.sin(a) * rr;
      const ll = this.map.unproject([x, y]);
      if (!ll || !isFinite(ll.lng) || !isFinite(ll.lat)) continue;
      // reject points that unproject onto the far side of the globe
      const back = this.map.project(ll);
      if (Math.hypot(back.x - x, back.y - y) > 2.5) continue;
      p.lon = ll.lng;
      p.lat = ll.lat;
      p.px = x;
      p.py = y;
      p.age = 0;
      p.max = 55 + Math.random() * 95;
      return true;
    }
    return false;
  }

  setField(field) {
    this.field = field;
    this.sampler = field ? field.sampler : null;
    this._seedAll();
    this.ctx.clearRect(0, 0, this.w, this.h);
    if (this.running && this.reduced) this._drawStatic();
  }

  start() {
    if (!this.field) return;
    if (this.reduced) {
      // no animation for reduced-motion users: paint one gentle still frame
      this._drawStatic();
      return;
    }
    if (this.running) return;
    this.running = true;
    this.last = 0;
    this.raf = requestAnimationFrame((t) => this._tick(t));
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
  }

  _tick(now) {
    if (!this.running) return;
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
    this.last = now;
    this._draw(dt);
    this.raf = requestAnimationFrame((t) => this._tick(t));
  }

  _draw(dt) {
    const ctx = this.ctx;
    const { sampler, map } = this;
    if (!sampler) return;
    const d = this._disc();
    // fade earlier strokes so they become comet-like trails
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0,0,0,${(1 - Math.exp(-dt * 1.9)).toFixed(4)})`;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';

    // degrees per second per (m/s): screen speed stays comfortable across zooms
    const k = 3.15 * Math.min(1.7, Math.max(0.16, 2.0 / d.zoom));

    for (const p of this.particles) {
      if (p.lon == null) {
        this._spawn(p, d);
        continue;
      }
      const [u, v] = sampler.sample(p.lon, p.lat);
      const sp = Math.hypot(u, v);
      p.speed = sp;
      const cos = Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
      p.lon += (u * k * dt) / cos;
      p.lat += v * k * dt;
      p.age += dt * 60;
      const proj = map.project([p.lon, p.lat]);
      const dxc = proj.x - d.x;
      const dyc = proj.y - d.y;
      const inside = dxc * dxc + dyc * dyc < d.r * d.r && p.lat > -84 && p.lat < 84;
      if (!inside || p.age > p.max) {
        this._spawn(p, d);
        continue;
      }
      if (!p.seeded) {
        // first frame after (re)spawn: just record the position
        p.px = proj.x;
        p.py = proj.y;
        p.seeded = true;
        continue;
      }
      const dx = proj.x - p.px;
      const dy = proj.y - p.py;
      const jump = dx * dx + dy * dy;
      if (jump > 900) {
        // camera jumped or particle wrapped: restart the stroke silently
        p.px = proj.x;
        p.py = proj.y;
        continue;
      }
      const alpha = Math.min(0.92, 0.22 + sp * 0.055);
      ctx.strokeStyle = windParticleCss(sp, alpha);
      ctx.lineWidth = 1.0 + Math.min(1.15, sp * 0.045);
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(proj.x, proj.y);
      ctx.stroke();
      p.px = proj.x;
      p.py = proj.y;
    }
  }

  /** Reduced-motion fallback: short static streaks aligned with the local wind. */
  _drawStatic() {
    const ctx = this.ctx;
    const { sampler, map } = this;
    if (!sampler) return;
    ctx.clearRect(0, 0, this.w, this.h);
    const d = this._disc();
    const stepDeg = 2.2 * Math.max(0.4, Math.min(1.6, 2.0 / d.zoom));
    ctx.lineCap = 'round';
    for (const p of this.particles) {
      if (p.lon == null) continue;
      const [u, v] = sampler.sample(p.lon, p.lat);
      const sp = Math.hypot(u, v);
      if (sp < 0.5) continue;
      const cos = Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
      const lon2 = p.lon + ((u / sp) * stepDeg) / cos;
      const lat2 = p.lat + (v / sp) * stepDeg;
      const a = map.project([p.lon, p.lat]);
      const b = map.project([lon2, lat2]);
      if (Math.hypot(a.x - d.x, a.y - d.y) > d.r * 0.97 || Math.hypot(b.x - d.x, b.y - d.y) > d.r * 0.97) continue;
      ctx.strokeStyle = windParticleCss(sp, 0.75);
      ctx.lineWidth = 1.2 + Math.min(1.0, sp * 0.04);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
}
