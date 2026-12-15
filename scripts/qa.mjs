// Visual + interaction QA helper (dev only). Uses the system Chrome via playwright-core.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export async function withPage(opts, fn) {
  const {
    url = 'http://127.0.0.1:5173/',
    width = 1440,
    height = 900,
    dpr = 1,
    mobile = false,
    touch = false,
    reducedMotion = false,
    slowMo = 0,
  } = opts;
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--use-angle=d3d11',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required',
      '--hide-scrollbars',
    ],
    slowMo,
  });
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: dpr,
    isMobile: mobile,
    hasTouch: touch,
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
    userAgent: mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      : undefined,
  });
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${String(e).slice(0, 400)}`));
  const failed = [];
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (/gibs\.earthdata/.test(u)) return; // date probing 404s are expected
    failed.push(`${u.slice(0, 120)} :: ${r.failure()?.errorText}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !/gibs\.earthdata/.test(r.url())) failed.push(`${r.status()} ${r.url().slice(0, 120)}`);
  });
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await fn(page, { logs, failed, opts });
  } finally {
    await browser.close();
  }
  return { logs, failed };
}

export async function waitReady(page, ms = 2500) {
  await page.waitForSelector('#app[data-ready="true"]', { timeout: 25000 });
  await page.waitForTimeout(ms);
}

export function outPath(name) {
  const dir = path.resolve('qa');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

export async function shot(page, name, opts = {}) {
  const p = outPath(name);
  await page.screenshot({ path: p, ...opts });
  return p;
}
