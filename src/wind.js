/* Wind streamlines: bilinear sampling of the 7×24 GFS grid, integrated into
   short flow lines, plus animated pulses travelling along them. */

import { windCss } from './color.js';

function bilinear(grid, lat, lon) {
  const { lats, lons, u, v } = grid;
  const nLat = lats.length;
  const nLon = lons.length;
  // latitude (no wrap)
  let j = 0;
  if (lat <= lats[0]) j = 0;
  else if (lat >= lats[nLat - 1]) j = nLat - 2;
  else {
    while (j < nLat - 2 && lats[j + 1] < lat) j++;
  }
  const fy = Math.max(0, Math.min(1, (lat - lats[j]) / (lats[j + 1] - lats[j])));
  // longitude (wrap, lons start at 0, step 15)
  let lo = ((lon % 360) + 360) % 360;
  const fxLon = lo / 15;
  const i0 = Math.floor(fxLon) % nLon;
  const i1 = (i0 + 1) % nLon;
  const fx = fxLon - Math.floor(fxLon);
  const lerp2 = (a, b, c, d) => a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  const uu = lerp2(u[j][i0], u[j][i1], u[j + 1][i0], u[j + 1][i1]);
  const vv = lerp2(v[j][i0], v[j][i1], v[j + 1][i0], v[j + 1][i1]);
  return [uu, vv];
}

export function buildWind(grid) {
  const lines = [];
  const polylines = [];
  const STEP = 2.1; // degrees along the flow per integration step
  const HALF = 5;

  for (let r = 0; r < grid.lats.length; r++) {
    for (let c = 0; c < grid.lons.length; c++) {
      const lat0 = grid.lats[r];
      const lon0 = grid.lons[c];
      const sp0 = Math.hypot(grid.u[r][c], grid.v[r][c]);
      if (sp0 < 0.9) continue;

      const trace = (dir) => {
        const pts = [];
        let lat = lat0;
        let lon = lon0;
        for (let s = 0; s < HALF; s++) {
          const [uu, vv] = bilinear(grid, lat, lon);
          const sp = Math.hypot(uu, vv) || 1e-6;
          const cos = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
          lat = Math.max(-82, Math.min(82, lat + dir * (vv / sp) * STEP));
          lon += dir * (uu / sp) * STEP / cos;
          pts.push([lon, lat]);
        }
        return pts;
      };

      const back = trace(-1).reverse();
      const fwd = trace(1);
      let coords = [...back, [lon0, lat0], ...fwd];
      // unwrap longitude so the line never jumps the antimeridian
      coords = coords.map(([lo, la], i) => {
        if (i === 0) return [lo, la];
        let prev = coords[i - 1][0];
        let cur = lo;
        while (cur - prev > 180) cur -= 360;
        while (cur - prev < -180) cur += 360;
        return [cur, la];
      });
      // speed along the line
      let spSum = 0;
      for (const [lo, la] of coords) {
        const [uu, vv] = bilinear(grid, la, lo);
        spSum += Math.hypot(uu, vv);
      }
      const speed = spSum / coords.length;
      // cumulative length for pulse animation (in coordinate units)
      const cum = [0];
      for (let i = 1; i < coords.length; i++) {
        const dx = (coords[i][0] - coords[i - 1][0]) * Math.cos((coords[i][1] * Math.PI) / 180);
        const dy = coords[i][1] - coords[i - 1][1];
        cum.push(cum[i - 1] + Math.hypot(dx, dy));
      }
      const total = cum[cum.length - 1];
      if (total < 4) continue;

      const color = windCss(speed);
      lines.push({
        type: 'Feature',
        properties: { speed, color },
        geometry: { type: 'LineString', coordinates: coords.map(([lo, la]) => [Number(lo.toFixed(2)), Number(la.toFixed(2))]) },
      });
      polylines.push({ coords, cum, total, speed, color });
    }
  }

  const pulses = polylines.map((p, i) => ({
    type: 'Feature',
    properties: {
      color: '#ffcb52',
      radius: 1.9 + Math.min(2.6, p.speed * 0.09),
      s0: (i * 0.6180339887) % 1, // golden-ratio phase spread
      u: 0,
    },
    geometry: { type: 'Point', coordinates: [p.coords[0][0], p.coords[0][1]] },
  }));

  return {
    lines: { type: 'FeatureCollection', features: lines },
    pulses: { type: 'FeatureCollection', features: pulses },
    polylines,
    count: lines.length,
    speedMax: grid.speedMax,
  };
}

/** Advance pulses by dt seconds (mutates the GeoJSON features in place). */
export function advancePulses(wind, dt) {
  const { polylines, pulses } = wind;
  let changed = false;
  for (let i = 0; i < polylines.length; i++) {
    const p = polylines[i];
    const f = pulses.features[i];
    if (!f) continue;
    const rate = (1.9 + p.speed * 0.3) / p.total; // full traverse per ~seconds
    let s = (f.properties.s0 + (f.properties.u = (f.properties.u || 0) + dt * rate)) % 1;
    if (s < 0) s += 1;
    const target = s * p.total;
    // locate segment
    let k = 1;
    while (k < p.cum.length - 1 && p.cum[k] < target) k++;
    const a = k - 1;
    const seg = p.cum[k] - p.cum[a] || 1;
    const t = (target - p.cum[a]) / seg;
    const lon = p.coords[a][0] + (p.coords[k][0] - p.coords[a][0]) * t;
    const lat = p.coords[a][1] + (p.coords[k][1] - p.coords[a][1]) * t;
    // fade pulses in/out at the ends
    const edge = Math.min(1, Math.min(s, 1 - s) * 5);
    f.geometry.coordinates[0] = Number(lon.toFixed(2));
    f.geometry.coordinates[1] = Number(lat.toFixed(2));
    f.properties.opacity = 0.25 + 0.75 * edge;
    changed = true;
  }
  return changed;
}
