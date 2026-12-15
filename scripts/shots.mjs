// Run a named QA scenario: node scripts/shots.mjs <scenario> [jsonOpts]
import { withPage, waitReady, shot, outPath } from './qa.mjs';

const scenario = process.argv[2] || 'home';
const extra = process.argv[3] ? JSON.parse(process.argv[3]) : process.env.QA_URL ? { url: process.env.QA_URL } : {};

async function hoverGlobe(page, fx = 0.36, fy = 0.46) {
  const pt = { w: 1440, h: 900 };
  await page.mouse.move(pt.w * 0.2, pt.h * 0.2, { steps: 3 });
  await page.mouse.move(pt.w * fx, pt.h * fy, { steps: 6 });
  await page.mouse.move(pt.w * fx + 4, pt.h * fy + 3, { steps: 3 });
}

const scenarios = {
  async home(page) {
    await waitReady(page, 4500);
    await shot(page, `home-${extra.w || 1440}.png`);
  },
  async hover(page) {
    await waitReady(page, 3500);
    await hoverGlobe(page, 0.42, 0.44);
    await page.waitForTimeout(2800);
    // hover the chart to show tooltip
    const c = await page.locator('#chart').boundingBox();
    if (c) await page.mouse.move(c.x + c.width * 0.42, c.y + c.height * 0.5);
    await page.waitForTimeout(500);
    await shot(page, 'hover-1440.png');
  },
  async radar(page) {
    await waitReady(page, 4500);
    await page.hover('.mode[data-mode="radar"]');
    await page.waitForTimeout(900);
    await shot(page, 'radar-preview.png');
    await page.click('.mode[data-mode="radar"]');
    await page.mouse.move(700, 300);
    await page.waitForTimeout(300);
    await hoverGlobe(page, 0.38, 0.5);
    await page.waitForTimeout(2200);
    await shot(page, 'radar-1440.png');
  },
  async wind(page) {
    await waitReady(page, 3500);
    await page.click('.mode[data-mode="wind"]');
    await page.waitForFunction(() => /streamlines/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 30000 }).catch(() => {});
    await page.mouse.move(700, 300);
    await hoverGlobe(page, 0.4, 0.42);
    await page.waitForTimeout(2500);
    await shot(page, 'wind-1440.png');
  },
  async truecolor(page) {
    await waitReady(page, 3000);
    await page.click('.mode[data-mode="truecolor"]');
    await page.waitForFunction(() => /swath/.test(document.querySelector('#probe-stamp')?.textContent || '') && !/resolving/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(3500);
    await page.mouse.move(700, 300);
    await hoverGlobe(page, 0.4, 0.42);
    await page.waitForTimeout(2200);
    await shot(page, 'truecolor-1440.png');
  },
  async ai(page) {
    await waitReady(page, 3500);
    await page.click('.mode[data-mode="ai-temp"]');
    await page.waitForTimeout(600);
    await hoverGlobe(page, 0.36, 0.44);
    await page.waitForTimeout(500);
    await page.screenshot({ path: 'qa/ai-temp-loading.png' });
    await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 });
    await page.waitForTimeout(1800);
    await shot(page, 'ai-temp.png');
    // hover a lead tick to preview +48h
    await page.hover('.rail__tick[data-lead="48"]');
    await page.waitForTimeout(1400);
    await shot(page, 'ai-temp-preview48.png');
    await page.click('.rail__tick[data-lead="48"]');
    await page.mouse.move(700, 300);
    await page.waitForTimeout(600);
    await page.click('#chart-seg button[data-metric="rain"]');
    await page.waitForTimeout(500);
    await shot(page, 'ai-temp-rain.png');
    await page.click('.mode[data-mode="ai-rain"]');
    await page.waitForTimeout(1200);
    await page.click('.rail__tick[data-lead="24"]');
    await page.waitForTimeout(900);
    await shot(page, 'ai-rain.png');
  },
  async aiwind(page) {
    await waitReady(page, 3500);
    await page.keyboard.press('7');
    await page.waitForTimeout(600);
    await hoverGlobe(page, 0.36, 0.44);
    await page.waitForTimeout(600);
    await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(3200);
    await shot(page, 'ai-wind.png');
    const info = await page.evaluate(() => ({ mode: document.querySelector('#app').dataset.mode, val: document.querySelector('#probe-value').textContent, unit: document.querySelector('#probe-unit').textContent, cond: document.querySelector('#probe-cond').textContent, note: document.querySelector('#probe-note').textContent, brief: document.querySelector('#brief-text').textContent }));
    console.log('AIWIND', JSON.stringify(info));
  },
  async brief(page) {
    await waitReady(page, 3500);
    await page.keyboard.press('5');
    await page.waitForTimeout(500);
    await hoverGlobe(page, 0.36, 0.44);
    await page.waitForTimeout(500);
    await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(1800);
    await shot(page, 'ai-brief.png');
  },
  async method(page) {
    await waitReady(page, 3500);
    await page.click('#btn-method');
    await page.waitForTimeout(900);
    await shot(page, 'method-1440.png');
  },
  async search(page) {
    await waitReady(page, 3500);
    await page.click('#search-input');
    await page.type('#search-input', 'Kyoto', { delay: 40 });
    await page.waitForSelector('#search-results button', { timeout: 8000 });
    await shot(page, 'search-1440.png');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(4500);
    await shot(page, 'search-pinned.png');
  },
  async mobile(page) {
    await waitReady(page, 4000);
    await shot(page, 'mobile-home.png');
    await page.touchscreen.tap(195, 260);
    await page.waitForTimeout(3200);
    await shot(page, 'mobile-pin.png');
    await page.locator('.mode[data-mode="radar"]').scrollIntoViewIfNeeded();
    await page.locator('.mode[data-mode="radar"]').tap();
    await page.waitForTimeout(2200);
    await shot(page, 'mobile-radar.png');
    await page.locator('.mode[data-mode="ai-temp"]').tap();
    await page.waitForTimeout(1200);
    await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(1400);
    await shot(page, 'mobile-ai.png');
    const info = await page.evaluate(() => { const d = document.querySelector('#dock').getBoundingClientRect(); const bs = [...document.querySelectorAll('.dock .mode')].map((b) => b.getBoundingClientRect()); return { dock: [Math.round(d.left), Math.round(d.right), Math.round(d.height)], overflowX: bs.some((b) => b.right > d.right + 1 || b.left < d.left - 1), top: Math.round(d.top) }; });
    console.log('MOBILE', JSON.stringify(info));
  },
};

const opts = { width: 1440, height: 900, ...(scenario === 'mobile' ? { width: 390, height: 844, mobile: true, touch: true, dpr: 2 } : {}), ...extra };
await withPage(opts, async (page, c) => {
  try {
    await scenarios[scenario](page, c);
    console.log('saved', scenario);
  } catch (e) {
    console.log('SCENARIO ERROR', String(e).slice(0, 500));
    await shot(page, `error-${scenario}.png`).catch(() => {});
  }
  const noisy = c.logs.filter((l) => !/404|performance warning/.test(l));
  console.log('REAL LOGS', JSON.stringify(noisy.slice(-8)));
  console.log('FAILED', JSON.stringify(c.failed.slice(0, 8)));
});
