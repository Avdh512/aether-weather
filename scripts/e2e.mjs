// End-to-end interaction smoke test: node scripts/e2e.mjs [url]
import { withPage, waitReady, outPath } from './qa.mjs';

const url = process.argv[2] || process.env.QA_URL || 'http://127.0.0.1:5173/';
const results = [];
const check = (name, ok, info = '') => {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
};

await withPage({ url, width: 1440, height: 900 }, async (page, c) => {
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  const txt = async (sel) => (await page.locator(sel).first().textContent().catch(() => '')) || '';

  // 1 · boot + auto-probe
  await waitReady(page, 3500);
  await page.waitForFunction(() => (document.querySelector('#probe-value')?.textContent || '').trim().length > 0, null, { timeout: 15000 }).catch(() => {});
  check('auto-probe shows live value', (await txt('#probe-value')).trim().length > 0, `value=${await txt('#probe-value')} city=${await txt('#probe-city')}`);
  check('live chart rendered', (await page.locator('#chart-svg').evaluate((e) => e.querySelectorAll('path,line,text,rect').length)) > 10);
  check('AI status chip visible', /AETHER-GNN/.test(await txt('#ai-chip-text')), await txt('#ai-chip-text'));

  // 2 · dock hover preview
  await page.hover('.mode[data-mode="radar"]');
  await page.waitForFunction(() => !document.querySelector('#rail')?.hidden, null, { timeout: 6000 }).catch(() => {});
  check('hover previews radar', (await page.locator('#app').getAttribute('data-mode')) === 'radar');
  check('radar rail appears on preview', await page.locator('#rail').isVisible());
  await page.mouse.move(720, 300);
  await page.waitForTimeout(500);
  check('preview reverts on leave', (await page.locator('#app').getAttribute('data-mode')) === 'earth');

  // 3 · wind map (observed)
  await page.click('.mode[data-mode="wind"]');
  await page.waitForFunction(() => /-point field/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1500);
  check('wind field loads (390-point)', /390-point field/.test(await txt('#probe-stamp')), await txt('#probe-stamp'));
  check('wind particles are being painted', await page.evaluate(() => { const c = document.querySelector('#wind-canvas'); const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 40) if (d[i] > 8) n++; return n > 50; }));

  // 4 · keyboard to AI Temp
  await page.keyboard.press('5');
  await page.mouse.move(560, 420, { steps: 4 });
  await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(600);
  check('AI Temp locks via key 5', (await page.locator('#app').getAttribute('data-mode')) === 'ai-temp');
  check('AI rollout completes', /12 steps/.test(await txt('#probe-stamp')), await txt('#probe-stamp'));
  check('AI readout is AETHER-GNN', /AETHER-GNN/.test(await txt('#probe-cond')), `${await txt('#probe-value')}${await txt('#probe-unit')} · ${await txt('#probe-cond')}`);
  check('AI chart legend has ECMWF + GFS', /ECMWF/.test(await txt('#chart-legend')) && /GFS/.test(await txt('#chart-legend')) && /AETHER-GNN/.test(await txt('#chart-legend')));
  check('13 lead ticks', (await page.locator('.rail__tick').count()) === 13);
  check('AI briefing is generated', (await page.locator('#brief').isVisible()) && (await txt('#brief-text')).length > 60, (await txt('#brief-text')).slice(0, 80));

  // 4b · AI Wind (key 7) reuses the rollout and drives particles
  await page.keyboard.press('7');
  await page.waitForTimeout(1400);
  check('AI Wind layer activates', (await page.locator('#app').getAttribute('data-mode')) === 'ai-wind' && /10 m wind/.test(await txt('#probe-cond')), `${await txt('#probe-value')} ${await txt('#probe-unit')} · ${await txt('#probe-cond')}`);
  await page.waitForTimeout(1200);
  check('AI Wind particles are painted', await page.evaluate(() => { const c = document.querySelector('#wind-canvas'); const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 40) if (d[i] > 8) n++; return n > 50; }));
  await page.screenshot({ path: outPath('e2e-aiwind.png') });
  await page.keyboard.press('5');
  await page.waitForTimeout(1000);

  // 5 · hover a lead tick → preview, click → lock
  await page.hover('.rail__tick[data-lead="48"]');
  await page.waitForTimeout(900);
  check('hover lead previews +48h', /\+48h/.test(await txt('#rail-value')) && /preview/.test(await txt('#rail-value')), await txt('#rail-value'));
  await page.click('.rail__tick[data-lead="48"]');
  await page.waitForTimeout(700);
  check('click locks +48h', /\+48h/.test(await txt('#probe-mode')) || /\+48h/.test(await txt('#rail-value')), `${await txt('#probe-mode')} | ${await txt('#rail-value')}`);
  await page.click('.rail__tick[data-lead="24"]');
  await page.waitForTimeout(500);

  // 6 · chart tooltip in AI mode
  const cb = await page.locator('#chart').boundingBox();
  await page.mouse.move(cb.x + cb.width * 0.5, cb.y + cb.height * 0.5);
  await page.waitForTimeout(350);
  check('AI chart tooltip shows', (await page.locator('#chart-tip').isVisible()) && /AETHER-GNN/.test(await txt('#chart-tip')), (await txt('#chart-tip')).replace(/\s+/g, ' ').slice(0, 90));
  await page.screenshot({ path: outPath('e2e-ai.png') });

  // 7 · rain metric toggle
  await page.click('#chart-seg button[data-metric="rain"]');
  await page.waitForTimeout(400);
  check('rain chart switches', /72-hour rain/.test(await txt('#chart-title')));

  // 8 · cycle initial state → replay with ERA5 truth
  await page.click('#rail-init');
  await page.waitForTimeout(700);
  const initLabel = await txt('#rail-init');
  await page.waitForFunction(() => /12 steps/.test(document.querySelector('#probe-stamp')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
  await page.waitForFunction(() => /ERA5 truth/.test(document.querySelector('#chart-legend')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  check('init cycles to replay case', /ERA5 truth/.test(await txt('#chart-legend')) && !/Live/.test(initLabel), `init="${initLabel}" legend="${await txt('#chart-legend')}"`);
  await page.mouse.move(560, 430, { steps: 3 });
  await page.waitForTimeout(900);
  check('replay probe shows ERA5 verification', /ERA5 truth/.test(await txt('#probe-note')), (await txt('#probe-note')).slice(0, 110));
  await page.screenshot({ path: outPath('e2e-replay.png') });

  // 9 · click globe to pin, Esc to unpin
  await page.mouse.click(520, 380);
  await page.waitForTimeout(900);
  check('click pins location', (await txt('#probe-pin')).trim() === 'Unpin' && (await page.locator('.pin').count()) === 1, `${await txt('#probe-mode')} · ${await txt('#probe-city')}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('Esc unpins', (await txt('#probe-pin')).trim() === 'Pin' && (await page.locator('.pin').count()) === 0);

  // 10 · method sheet has model card data
  await page.click('#btn-method');
  await page.waitForTimeout(600);
  const mt = await txt('#sheet-metrics');
  check('method sheet shows RMSE tables', /AETHER-GNN/.test(mt) && /Persistence/.test(mt) && /\+72 h/.test(mt));
  check('method sheet shows runtime stats', /Parameters/.test(await txt('#sheet-inference')), (await txt('#sheet-inference')).replace(/\s+/g, ' ').slice(0, 120));
  await page.screenshot({ path: outPath('e2e-method.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('Esc closes sheet', !(await page.locator('#sheet').isVisible()));

  // 11 · search → fly → pin
  await page.keyboard.press('/');
  await page.keyboard.type('Kyoto', { delay: 35 });
  await page.waitForSelector('#search-results button', { timeout: 8000 }).catch(() => {});
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  check('search pins city', (await txt('#probe-city')).includes('Kyoto') && (await txt('#probe-pin')).trim() === 'Unpin', `${await txt('#probe-city')} · ${await txt('#probe-mode')}`);
  await page.waitForFunction(() => (document.querySelector('#probe-value')?.textContent || '').trim().length > 0, null, { timeout: 12000 }).catch(() => {});
  check('search-pinned weather loads', (await txt('#probe-value')).trim().length > 0, `${await txt('#probe-value')}${await txt('#probe-unit')} ${await txt('#probe-cond')}`);

  check('no page errors', errs.length === 0, errs.join(' | '));
  const noisy = c.logs.filter((l) => !/404|performance warning|ERR_ABORTED/.test(l));
  check('no console errors', noisy.filter((l) => l.startsWith('[error]') || l.startsWith('[pageerror]')).length === 0, noisy.slice(0, 3).join(' | '));
});

console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL'));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
