/* Small dependency-free SVG charts: live sparkline with rain bars, and
   multi-model comparison lines. Both support pointer + keyboard scrubbing. */

const NS = 'http://www.w3.org/2000/svg';

function smoothPath(pts) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return d;
}

function niceTicks(min, max, count = 3) {
  if (!(isFinite(min) && isFinite(max))) return [0];
  if (min === max) return [min];
  const span = max - min;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 7.5 ? 10 : norm >= 3.5 ? 5 : norm >= 2.2 ? 4 : norm >= 1.4 ? 2 : 1) * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

export class Chart {
  constructor({ root, svg, tip, empty }) {
    this.root = root;
    this.svg = svg;
    this.tip = tip;
    this.empty = empty;
    this.spec = null;
    this.hoverIdx = null;
    this.W = 320;
    this.H = 118;

    this.svg.setAttribute('tabindex', '0');
    this.svg.setAttribute('focusable', 'true');

    this.svg.addEventListener('pointermove', (e) => {
      if (!this.spec) return;
      const rect = this.svg.getBoundingClientRect();
      const x = e.clientX - rect.left;
      this._setHover(this._indexAt(x, rect.width));
    });
    this.svg.addEventListener('pointerleave', () => this._setHover(null));
    this.svg.addEventListener('keydown', (e) => {
      if (!this.spec) return;
      const n = this.spec.xLabels.length;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const cur = this.hoverIdx ?? (e.key === 'ArrowRight' ? -1 : n);
        this._setHover(Math.max(0, Math.min(n - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))));
      } else if (e.key === 'Home') {
        e.preventDefault();
        this._setHover(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        this._setHover(n - 1);
      } else if (e.key === 'Escape') {
        this._setHover(null);
      }
    });
    this.svg.addEventListener('blur', () => this._setHover(null));

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => {
        if (!this.spec) return;
        const w = Math.round(this.root.clientWidth);
        const h = Math.round(this.root.clientHeight);
        if (w && h && (w !== this.W || h !== this.H)) this.render(this.spec);
      });
      this._ro.observe(this.root);
    }
  }

  clear(message) {
    this.spec = null;
    this.hoverIdx = null;
    hide(this.svg, true);
    hide(this.tip, true);
    if (message) {
      this.empty.textContent = message;
      hide(this.empty, false);
    } else {
      hide(this.empty, true);
    }
  }

  /**
   * spec = {
   *   xLabels: string[],        // short axis labels
   *   tipLabels: string[],      // richer labels for tooltips
   *   series: [{ id, label, values: (number|null)[], color, width, dash, area, glow, bars, opacity }],
   *   barSeries?: { values, color }   // optional secondary bars (live rain)
   *   fmt: (v)=>string, barFmt, unit,
   *   ariaLabel, tickEvery, yTicks, zeroLine
   * }
   */
  render(spec) {
    this.spec = spec;
    this.W = Math.max(200, Math.round(this.root.clientWidth || 320));
    this.H = Math.max(80, Math.round(this.root.clientHeight || 118));
    if (this.hoverIdx != null && this.hoverIdx >= spec.xLabels.length) this.hoverIdx = null;
    hide(this.empty, true);
    hide(this.svg, false);
    this._paint();
  }

  _dims() {
    const { W, H, spec } = this;
    const padL = 30;
    const padR = 8;
    const padT = 10;
    const padB = 20;
    const n = spec.xLabels.length;
    const step = n > 1 ? (W - padL - padR) / (n - 1) : 0;
    return { padL, padR, padT, padB, n, step, plotW: W - padL - padR, plotH: H - padT - padB };
  }

  _indexAt(x, rectW) {
    const { padL, padR, n, step } = this._dims();
    const scale = rectW / this.W;
    const px = x / scale;
    if (n <= 1) return 0;
    return Math.max(0, Math.min(n - 1, Math.round((px - padL) / step)));
  }

  _setHover(idx) {
    if (idx === this.hoverIdx) return;
    this.hoverIdx = idx;
    if (this.spec) this._paint();
  }

  _paint() {
    const { spec, W, H } = this;
    const { padL, padR, padT, padB, n, step, plotW, plotH } = this._dims();

    // y domain across line series
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of spec.series) {
      if (s.bars) continue;
      for (const v of s.values) {
        if (v == null || !isFinite(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    if (spec.nonNegative) {
      lo = Math.max(0, lo);
      hi = Math.max(hi, lo + 1e-6);
    }
    const span = hi - lo || 1;
    const ticks = spec.yTicks || niceTicks(spec.nonNegative ? Math.max(0, lo - span * 0.04) : lo - span * 0.08, hi + span * 0.08, 3);
    const yMin = ticks[0];
    const yMax = ticks[ticks.length - 1];
    const y = (v) => padT + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;
    const x = (i) => padL + i * step;

    let out = '';
    // defs
    out += `<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a52b5" stop-opacity=".22"/><stop offset="1" stop-color="#2a52b5" stop-opacity="0"/></linearGradient></defs>`;

    // grid + y labels
    for (const t of ticks) {
      const yy = y(t).toFixed(1);
      out += `<line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" stroke="rgba(15,26,48,.1)" stroke-width="1"/>`;
      out += `<text x="${padL - 6}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end">${spec.fmt(t)}</text>`;
    }

    // rain bars (live mode)
    if (spec.barSeries) {
      const bars = spec.barSeries.values;
      const bmax = Math.max(1e-6, ...bars.map((v) => (v == null ? 0 : v)));
      const bw = Math.max(3, Math.min(9, step * 0.42));
      bars.forEach((v, i) => {
        if (!v || v <= 0) return;
        const h = Math.max(1.5, (v / bmax) * (plotH * 0.42));
        const bx = x(i) - bw / 2;
        const by = padT + plotH - h;
        out += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.6" fill="${spec.barSeries.color}" opacity=".62"/>`;
      });
    }

    // series
    for (const s of spec.series) {
      if (s.bars) continue;
      const pts = [];
      const segs = [];
      s.values.forEach((v, i) => {
        if (v == null || !isFinite(v)) {
          if (pts.length) segs.push(pts.splice(0, pts.length));
          return;
        }
        pts.push([x(i), y(v)]);
      });
      if (pts.length) segs.push(pts);
      if (!segs.length) continue;
      if (s.area && segs.length === 1) {
        const p = segs[0];
        const d = `${smoothPath(p)}L${p[p.length - 1][0].toFixed(2)},${(padT + plotH).toFixed(2)}L${p[0][0].toFixed(2)},${(padT + plotH).toFixed(2)}Z`;
        out += `<path d="${d}" fill="url(#areaGrad)"/>`;
      }
      for (const seg of segs) {
        out += `<path d="${smoothPath(seg)}" fill="none" stroke="${s.color}" stroke-width="${s.width || 1.8}" stroke-linecap="round" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''} opacity="${s.opacity ?? 1}"${s.glow ? ' filter="url(#lineGlow)"' : ''}/>`;
      }
    }
    out += `<defs><filter id="lineGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;

    // x labels — greedy placement so labels never collide on narrow panels
    const every = spec.tickEvery || Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 58))));
    const placed = [];
    const gap = 7;
    const place = (i, anchor) => {
      const text = spec.xLabels[i];
      if (text == null) return false;
      const w = String(text).length * 5.3 + 4;
      let x0;
      let x1;
      let tx;
      if (anchor === 'start') {
        tx = padL;
        x0 = padL;
        x1 = padL + w;
      } else if (anchor === 'end') {
        tx = W - padR;
        x0 = W - padR - w;
        x1 = W - padR;
      } else {
        tx = x(i);
        x0 = tx - w / 2;
        x1 = tx + w / 2;
      }
      if (placed.some((p) => !(x1 + gap < p[0] || x0 - gap > p[1]))) return false;
      placed.push([x0, x1]);
      out += `<text x="${tx.toFixed(1)}" y="${H - 4}" text-anchor="${anchor}">${text}</text>`;
      return true;
    };
    if (n > 0) place(0, 'start');
    for (let i = 1; i < n - 1; i++) {
      if (i % every !== 0) continue;
      place(i, 'middle');
    }
    if (n > 1) place(n - 1, 'end');

    // hover crosshair + focus dots
    const hi2 = this.hoverIdx;
    if (hi2 != null && hi2 >= 0 && hi2 < n) {
      const hx = x(hi2);
      out += `<line x1="${hx.toFixed(1)}" x2="${hx.toFixed(1)}" y1="${padT - 2}" y2="${padT + plotH + 2}" stroke="rgba(15,26,48,.38)" stroke-width="1"/>`;
      for (const s of spec.series) {
        if (s.bars) continue;
        const v = s.values[hi2];
        if (v == null || !isFinite(v)) continue;
        out += `<circle cx="${hx.toFixed(1)}" cy="${y(v).toFixed(1)}" r="${s.glow ? 3.6 : 3.2}" fill="#fdfcf8" stroke="${s.color}" stroke-width="2.2"/>`;
      }
      if (spec.barSeries) {
        const v = spec.barSeries.values[hi2];
        if (v > 0) {
          const bmax = Math.max(1e-6, ...spec.barSeries.values.map((q) => q || 0));
          const h = Math.max(1.5, (v / bmax) * (plotH * 0.42));
          out += `<rect x="${(hx - 2.5).toFixed(1)}" y="${(padT + plotH - h).toFixed(1)}" width="5" height="${h.toFixed(1)}" rx="1.5" fill="#c9860b" opacity=".95"/>`;
        }
      }
    }

    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.setAttribute('aria-label', spec.ariaLabel || 'Forecast chart');
    this.svg.innerHTML = out;

    // tooltip
    const tipHtml = hi2 != null ? (spec.tipLines ? spec.tipLines(hi2).map((l) => `<div>${l}</div>`).join('') : spec.tipLabels?.[hi2] || '') : '';
    if (tipHtml) {
      this.tip.innerHTML = tipHtml;
      hide(this.tip, false);
      const tw = this.tip.offsetWidth || 120;
      const th = this.tip.offsetHeight || 40;
      let tx = x(hi2) + 12;
      if (tx + tw > W - 2) tx = x(hi2) - tw - 12;
      tx = Math.max(2, tx);
      let ty = padT + 2;
      if (spec.tipBelow) ty = H - th - 4;
      this.tip.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
    } else {
      hide(this.tip, true);
    }
  }
}

/* `hidden` is an HTMLElement property; SVG elements need the attribute toggled. */
function hide(el, hidden) {
  if (!el) return;
  if (hidden) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}
