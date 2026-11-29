// Loads the built extension into headless Chrome, opens a fixture product page, and checks
// (1) metadata extraction via the injected collector and (2) the full-page snapshot.
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page1 = readFileSync('tests/e2e/fixture-product.html');
const server = http.createServer((req, res) => {
  if (req.url === '/hero.png') return res.end(readFileSync('web/public/icon-512.png'));
  res.setHeader('content-type', 'text/html');
  res.end(page1);
}).listen(8765);

const ext = resolve('extension-dist');
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-sandbox', '--window-size=1280,900'],
  defaultViewport: null,
});
try {
  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'), { timeout: 15000 });
  const sw = await swTarget.worker();
  const page = await browser.newPage();
  await page.goto('http://localhost:8765/product', { waitUntil: 'load' });
  await page.bringToFront();

  const result = await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const blob = await self.__sl.captureFullPage(tab.id);
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const bmp = await createImageBitmap(blob);
    const meta = await self.__sl.readPage(tab.id);
    return { meta, tabUrl: tab.url, type: blob.type, size: blob.size, w: bmp.width, h: bmp.height, b64: btoa(bin) };
  });
  writeFileSync('/tmp/snapshot-test.jpg', Buffer.from(result.b64, 'base64'));
  const scrollAfter = await page.evaluate(() => window.scrollY);
  const headerVis = await page.evaluate(() => getComputedStyle(document.querySelector('header')).visibility);
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${new URL(swTarget.url()).host}/popup.html`);
  await popup.waitForSelector('h2', { timeout: 10000 });
  const popupHeading = await popup.$eval('h2', (e) => e.textContent);
  console.log(JSON.stringify({ meta: result.meta, popupHeading, tabUrl: result.tabUrl, type: result.type, kb: Math.round(result.size / 1024), w: result.w, h: result.h, scrollAfter, headerVis }));
} finally {
  await browser.close();
  server.close();
}
