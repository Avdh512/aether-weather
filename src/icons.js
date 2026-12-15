/* Hand-drawn weather glyphs (64×64, line + soft fill) tuned for light cards. */

const CLOUD = 'M20 45h25a10.5 10.5 0 0 0 1.2-20.93A14.5 14.5 0 0 0 20.3 21.2 12 12 0 0 0 20 45Z';

const defs = (id, a, b) =>
  `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>`;

const cloud = (y = 0, s = 1) =>
  `<g transform="translate(${32 - 32 * s} ${y + 32 - 32 * s}) scale(${s})"><path d="${CLOUD}" fill="url(#wcg)" stroke="#23385c" stroke-width="1.6" stroke-opacity=".8"/></g>`;

const drops = (xs, y, len, color = '#2a6fd6') =>
  xs.map((x) => `<path d="M${x} ${y}l-1.8 ${len}" stroke="${color}" stroke-width="2.8" stroke-linecap="round"/>`).join('');

const snow = (pts, r = 2.2) => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#3d74c4"/>`).join('');

export function weatherGlyph(glyph) {
  const open = `<svg viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${defs('wcg', '#ffffff', '#c3d3e8')}${defs('wsg', '#ffe08a', '#f6a51e')}${defs('wmg', '#ffe4a3', '#e7ae55')}`;
  const sun = (cx, cy, r, rayIn, rayOut) => {
    let rays = '';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      rays += `<path d="M${(cx + Math.cos(a) * rayIn).toFixed(1)} ${(cy + Math.sin(a) * rayIn).toFixed(1)}L${(cx + Math.cos(a) * rayOut).toFixed(1)} ${(cy + Math.sin(a) * rayOut).toFixed(1)}" stroke="#e0940e" stroke-width="2.8"/>`;
    }
    return `${rays}<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#wsg)" stroke="#b97400" stroke-width="1.5"/>`;
  };
  const moon = (cx, cy, s = 1) =>
    `<g transform="translate(${cx} ${cy}) scale(${s})"><path d="M6-15a15 15 0 1 0 11 24A12.5 12.5 0 0 1 6-15Z" fill="url(#wmg)" stroke="#a8720f" stroke-width="1.5"/></g>`;

  switch (glyph) {
    case 'clear':
      return `${open}${sun(32, 32, 12, 18, 24.5)}</svg>`;
    case 'clear-night':
      return `${open}${moon(31, 32, 1.35)}<path d="M47 16v5M44.5 18.5h5" stroke="#1c3d8f" stroke-width="2"/><circle cx="51" cy="38" r="1.7" fill="#1c3d8f"/><circle cx="12" cy="18" r="1.5" fill="#1c3d8f" opacity=".6"/></svg>`;
    case 'partly':
      return `${open}${sun(23, 23, 8.5, 13.5, 19)}${cloud(9, 0.86)}</svg>`;
    case 'partly-night':
      return `${open}${moon(22, 21, 0.74)}${cloud(8, 0.86)}</svg>`;
    case 'cloud':
      return `${open}${cloud(-1, 1)}</svg>`;
    case 'fog':
      return `${open}${cloud(-5, 0.92)}<path d="M15 50h24M21 56h26M27 62h14" stroke="#3a5074" stroke-width="2.6"/></svg>`;
    case 'drizzle':
      return `${open}${cloud(-6, 0.92)}${drops([23, 32, 41], 47, 3.2, '#3b82e6')}${drops([27, 36], 55, 3.2, '#3b82e6')}</svg>`;
    case 'rain':
      return `${open}${cloud(-7, 0.95)}${drops([22, 32, 42], 46, 7)}${drops([27, 37], 55, 6)}</svg>`;
    case 'heavy-rain':
      return `${open}${cloud(-8, 0.96)}${drops([19, 27, 35, 43], 45, 9, '#1c56b8')}${drops([23, 31, 39], 54, 8, '#1c56b8')}</svg>`;
    case 'sleet':
      return `${open}${cloud(-7, 0.94)}${drops([24, 38], 47, 7)}${snow([[31, 52], [31, 59]])}</svg>`;
    case 'snow':
      return `${open}${cloud(-7, 0.94)}${snow([[22, 49], [32, 48], [42, 49], [27, 57], [37, 57]], 2.5)}</svg>`;
    case 'thunder':
      return `${open}${cloud(-8, 0.96)}<path d="M34 42l-8 13h7l-3 11 12-15h-7l4-9Z" fill="#f6b51e" stroke="#8a5a00" stroke-width="1.4"/></svg>`;
    default:
      return `${open}${cloud(-1, 1)}</svg>`;
  }
}

/* Neural-forecast glyphs: cobalt line work + amber spark, marking "model output". */
export function aiGlyph(kind, dim = false) {
  const op = dim ? ' opacity=".5"' : '';
  const defs =
    `<defs><linearGradient id="aig" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#b9cdee"/></linearGradient>` +
    `<linearGradient id="aia" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1c3d8f"/><stop offset="1" stop-color="#3f78e0"/></linearGradient></defs>`;
  const open = `<svg viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${op}>${defs}`;
  const spark = (x, y, s = 1) =>
    `<path transform="translate(${x} ${y}) scale(${s})" d="M0-6 1.6-1.6 6 0 1.6 1.6 0 6-1.6 1.6-6 0-1.6-1.6Z" fill="#f6b51e" stroke="#8a5a00" stroke-width=".9"/>`;
  if (kind === 'wind') {
    return (
      open +
      `<path d="M8 24h30a6 6 0 1 0-5.6-8.2" stroke="url(#aia)" stroke-width="3.2"/>` +
      `<path d="M8 34h40a6 6 0 1 1-5.6 8.2" stroke="url(#aia)" stroke-width="3.2"/>` +
      `<path d="M8 44h22a5 5 0 1 1-4.6 7" stroke="url(#aia)" stroke-width="3.2" opacity=".7"/>` +
      spark(49, 15, 1.05) +
      spark(15, 14, 0.6) +
      `</svg>`
    );
  }
  if (kind === 'rain') {
    return (
      open +
      `<g transform="translate(32 24) scale(.9) translate(-32 -32)"><path d="${CLOUD}" fill="url(#aig)" stroke="#23385c" stroke-width="1.6" stroke-opacity=".8"/></g>` +
      `<path d="M24 46l-2.4 7M32 46l-2.4 7M40 46l-2.4 7" stroke="url(#aia)" stroke-width="3"/>` +
      spark(48, 16, 1.05) +
      spark(16, 19, 0.6) +
      `</svg>`
    );
  }
  return (
    open +
    `<path d="M28 37.5V15.5a5 5 0 0 1 10 0v22a8.5 8.5 0 1 1-10 0Z" fill="#dbe6fb" stroke="#1c3d8f" stroke-width="1.8"/>` +
    `<path d="M33 39V22" stroke="url(#aia)" stroke-width="4.4"/>` +
    `<circle cx="33" cy="45.5" r="4.4" fill="url(#aia)"/>` +
    spark(47, 17, 1.05) +
    spark(17, 24, 0.6) +
    `<path d="M45 30v4M43 32h4" stroke="#1c3d8f" stroke-width="1.6"/>` +
    `<path d="M19 38h5M17 44h6" stroke="#1c3d8f" stroke-width="1.6" opacity=".55"/>` +
    `</svg>`
  );
}

export function uiGlyph(name) {
  const paths = {
    crosshair:
      '<circle cx="32" cy="32" r="17" stroke-width="1.8"/><path d="M32 4v14M32 46v14M4 32h14M46 32h14" stroke-width="2"/><circle cx="32" cy="32" r="3" fill="currentColor" stroke="none"/>',
    cloud:
      '<g transform="translate(32 32) scale(1.25) translate(-32 -34)"><path d="M20 45h25a10.5 10.5 0 0 0 1.2-20.93A14.5 14.5 0 0 0 20.3 21.2 12 12 0 0 0 20 45Z" fill="rgba(28,61,143,.1)" stroke="#3a4f78" stroke-width="1.7"/></g>',
  };
  return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="color:#5d6c85">${paths[name] || paths.crosshair}</svg>`;
}
