// Capture the social preview image from the running app: node scripts/og.mjs [url]
import { withPage, waitReady, outPath } from './qa.mjs';
import fs from 'node:fs';

const url = process.argv[2] || process.env.QA_URL || 'http://127.0.0.1:5173/';
const out = process.argv[3] || 'public/og.png';

await withPage({ url, width: 1200, height: 630, dpr: 1 }, async (page, c) => {
  await waitReady(page, 3200);
  // Switch to the neural temperature layer and let the real forecast render
  await page.click('.mode[data-mode="ai-temp"]');
  await page.waitForTimeout(500);
  await page.mouse.move(430, 260, { steps: 5 });
  await page.mouse.move(470, 290, { steps: 4 });
  await page.waitForTimeout(500);
  await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1600);
  // hide transient toast and the timeline rail (it overlaps the probe at OG height)
  await page.evaluate(() => {
    document.querySelector('#toast')?.classList.remove('is-on');
    const rail = document.querySelector('#rail');
    if (rail) rail.style.display = 'none';
  });
  await page.waitForTimeout(350);
  const p = outPath('og-raw.png');
  await page.screenshot({ path: p });
  fs.copyFileSync(p, out);
  console.log('saved', out);
  console.log('LOGS', JSON.stringify(c.logs.filter((l) => !/404|performance warning/.test(l)).slice(-4)));
});
