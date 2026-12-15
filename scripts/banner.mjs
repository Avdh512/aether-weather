// Renders the README banner (docs/media/banner.png) with the bundled webfonts.
// Usage: node scripts/banner.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const fontUrl = (p) => 'file:///' + path.join(root, 'node_modules', p).replace(/\\/g, '/');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Archivo';font-weight:100 900;src:url('${fontUrl('@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2')}') format('woff2-variations');}
@font-face{font-family:'Instrument Sans';font-weight:400 700;src:url('${fontUrl('@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2')}') format('woff2-variations');}
@font-face{font-family:'JetBrains Mono';font-weight:100 800;src:url('${fontUrl('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2')}') format('woff2-variations');}
@font-face{font-family:'Instrument Serif';font-style:italic;font-weight:400;src:url('${fontUrl('@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2')}') format('woff2');}
*{box-sizing:border-box;margin:0;padding:0}
body{width:1280px;height:400px;background:#f2efe7;font-family:'Instrument Sans',sans-serif;color:#0f1a30;overflow:hidden}
.frame{position:relative;width:1280px;height:400px;padding:44px 56px;display:flex;justify-content:space-between;align-items:stretch}
.bg{position:absolute;inset:0;pointer-events:none}
.left{position:relative;z-index:2;display:flex;flex-direction:column;justify-content:space-between;max-width:850px}
.brand{display:flex;align-items:center;gap:14px}
.brand b{font-family:'Archivo';font-weight:800;font-size:21px;letter-spacing:.22em}
.brand span{font-family:'JetBrains Mono';font-size:11px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:#5d6c85;border-left:1.5px solid rgba(15,26,48,.32);padding-left:14px}
h1{font-family:'Archivo';font-weight:800;font-size:80px;line-height:.95;letter-spacing:-.035em;margin-top:2px}
h1 em{font-style:normal;color:#1c3d8f}
.tag{display:flex;align-items:baseline;gap:14px;margin-top:8px}
.tag .serif{font-family:'Instrument Serif';font-style:italic;font-size:27px;color:#0f1a30;line-height:1.15}
.tag .sub{font-size:14.5px;color:#2c3b58;line-height:1.45;max-width:600px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.chip{font-family:'JetBrains Mono';font-size:10px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;padding:7px 11px;border:1.5px solid #101b33;border-radius:8px;background:#fdfcf8;box-shadow:2px 2px 0 rgba(16,27,51,.12)}
.chip.ai{background:#f6b51e}
.chip.cobalt{background:#1c3d8f;color:#fff}
.globe{position:relative;z-index:2;width:300px;height:300px;align-self:center;margin-right:6px}
</style></head><body>
<div class="frame">
  <svg class="bg" viewBox="0 0 1280 400" fill="none">
    <defs>
      <linearGradient id="ocean" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e9f2fa"/><stop offset=".55" stop-color="#bcd8ee"/><stop offset="1" stop-color="#86b4dc"/></linearGradient>
      <linearGradient id="warm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffcb52"/><stop offset=".5" stop-color="#f08a3e"/><stop offset="1" stop-color="#d8435a"/></linearGradient>
      <radialGradient id="halo" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#1c3d8f" stop-opacity=".16"/><stop offset="1" stop-color="#1c3d8f" stop-opacity="0"/></radialGradient>
      <clipPath id="gc"><circle cx="1076" cy="196" r="140"/></clipPath>
    </defs>
    <circle cx="1076" cy="196" r="210" fill="url(#halo)"/>
    <!-- wind-flow strokes -->
    <g stroke-linecap="round" opacity=".5">
      <path d="M700 356 C 800 300, 840 360, 930 306 S 1040 250, 1090 268" stroke="#1c3d8f" stroke-width="2" opacity=".35"/>
      <path d="M760 384 C 850 340, 900 392, 990 340 S 1090 300, 1150 318" stroke="#0c7a86" stroke-width="2" opacity=".3"/>
      <path d="M640 60 C 720 40, 760 84, 840 58 S 930 30, 990 48" stroke="#f6b51e" stroke-width="2" opacity=".8"/>
      <path d="M980 350 c 18 -16, 36 -10, 44 6 c 6 14, -10 26, -24 18" stroke="#1c3d8f" stroke-width="2" opacity=".35"/>
    </g>
    <!-- stylised AI-temperature globe -->
    <g clip-path="url(#gc)">
      <circle cx="1076" cy="196" r="140" fill="url(#ocean)"/>
      <path d="M936 196 C 980 150, 1020 168, 1060 128 S 1150 96, 1220 138 L 1220 90 L 936 90 Z" fill="#7aa6ea" opacity=".85"/>
      <path d="M936 236 C 990 214, 1024 236, 1070 210 S 1160 190, 1220 214 L 1220 270 C 1160 250, 1110 268, 1060 292 S 980 300, 936 270 Z" fill="url(#warm)" opacity=".9"/>
      <path d="M960 292 C 1000 280, 1030 296, 1060 318 S 1100 336, 1128 330 L 1128 360 L 940 360 Z" fill="#f6b51e" opacity=".78"/>
      <path d="M952 206 C 1000 190, 1040 206, 1080 186 S 1150 168, 1204 186" stroke="#ffffff" stroke-width="1.6" opacity=".75" fill="none"/>
      <path d="M962 248 C 1010 232, 1050 252, 1094 232 S 1160 222, 1196 236" stroke="#ffffff" stroke-width="1.6" opacity=".7" fill="none"/>
      <path d="M984 164 C 1030 150, 1074 160, 1120 140" stroke="#ffffff" stroke-width="1.4" opacity=".55" fill="none"/>
    </g>
    <circle cx="1076" cy="196" r="140" stroke="#101b33" stroke-width="2.5"/>
    <g stroke="#101b33" stroke-width="1.2" opacity=".34">
      <ellipse cx="1076" cy="196" rx="52" ry="140"/>
      <path d="M936 196 h280"/>
      <path d="M1076 56 v280"/>
    </g>
    <circle cx="1030" cy="180" r="13" stroke="#fdfcf8" stroke-width="2" opacity=".95"/>
    <circle cx="1030" cy="180" r="3.4" fill="#f6b51e"/>
    <g transform="translate(1186 92)"><rect x="-8" y="-8" width="16" height="16" rx="4" fill="#f6b51e" stroke="#101b33" stroke-width="2"/></g>
  </svg>

  <div class="left">
    <div class="brand">
      <svg width="34" height="34" viewBox="0 0 32 32" fill="none" stroke="#1c3d8f"><circle cx="16" cy="16" r="13.5" stroke-width="1.8" opacity=".6"/><ellipse cx="16" cy="16" rx="6" ry="13.5" stroke-width="1.5" opacity=".55"/><path d="M2.5 16h27" stroke-width="1.5" opacity=".55"/><path d="M16 1v5M16 26v5M1 16h5M26 16h5" stroke-width="1.9" stroke-linecap="round"/><circle cx="16" cy="16" r="3.6" fill="#f6b51e" stroke="#0f1a30" stroke-width="1.4"/></svg>
      <b>AETHER</b><span>weather intelligence</span>
    </div>
    <div>
      <h1>See the sky<br>before it <em>happens.</em></h1>
      <!-- 2-line headline so the tagline, description and chips fit inside 400 px -->
      <div class="tag">
        <div class="serif">Hover the planet. Switch the atmosphere.</div>
      </div>
      <div class="tag" style="margin-top:2px"><div class="sub">Live radar, true-colour satellite and a Windy-style wind map — plus a GraphCast-inspired neural forecast that rolls out 72 hours right inside your browser.</div></div>
      <div class="chips">
        <span class="chip cobalt">Live probe</span>
        <span class="chip">Radar</span>
        <span class="chip">GFS wind map</span>
        <span class="chip ai">AETHER-GNN · 1.82 M params</span>
        <span class="chip">ERA5 · WeatherBench 2</span>
      </div>
    </div>
  </div>
  <div class="globe"></div>
</div>
</body></html>`;

const tmp = path.join(root, 'qa', 'banner.html');
fs.mkdirSync(path.dirname(tmp), { recursive: true });
fs.writeFileSync(tmp, html);

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 1 });
await page.goto('file:///' + tmp.replace(/\\/g, '/'));
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(400);
const out = path.join(root, 'docs', 'media', 'banner.png');
await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 1280, height: 400 } });
await browser.close();
console.log('saved', out, Math.round(fs.statSync(out).size / 1024) + ' KB');
