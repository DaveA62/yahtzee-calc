// End-to-end: loads the app in a phone-sized browser with a fake camera
// showing a rendered dice scene, and checks reading, advice and scoring.
// Run: node tests/app.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { serve } from './serve.mjs';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const out = new URL('./out/', import.meta.url);
mkdirSync(out, { recursive: true });
const { server, url } = await serve();
const gl = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

// 1. Render a scene and save it as a one-frame MJPEG "camera".
let browser = await chromium.launch({ args: gl });
let page = await browser.newPage();
await page.goto(url + '/tests/render.html');
await page.waitForFunction('window.ready');
const trial = await page.evaluate(() => { const r = window.runTrial(3, { tilt: 6, dist: 8, style: 'white', table: 'felt' }); return { ...r, jpg: document.getElementById('gl').toDataURL('image/jpeg', 0.92) }; });
const cam = new URL('./cam.mjpeg', out).pathname;
writeFileSync(cam, Buffer.from(trial.jpg.split(',')[1], 'base64'));
await browser.close();
console.log('scene dice:', trial.truth);

// 2. Open the app on an iPhone-sized screen with that camera.
browser = await chromium.launch({ args: [...gl, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cam}`] });
const { defaultBrowserType, ...iphone } = devices['iPhone 14'];
const ctx = await browser.newContext({ ...iphone, permissions: ['camera'] });
page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(url + '/index.html');
await page.getByRole('button', { name: 'Turn on camera' }).click();
await page.waitForSelector('.verdict', { timeout: 20000 });
const read = await page.$$eval('#dice .die', (ds) => ds.map((d) => d.querySelectorAll('.on').length).sort().join(''));
assert.equal(read, trial.truth, 'camera read the dice');
console.log('advice:', (await page.locator('.verdict h2').innerText()).replace(/\s+/g, ' '), '|', await page.locator('.verdict h2 .pipword').first().getAttribute('aria-label').catch(() => ''));
await page.waitForTimeout(400);
await page.screenshot({ path: new URL('./app-camera.png', out).pathname, fullPage: true });

// 3. Manual entry + scoring: set 6-6-6-6-6 and take the Yahtzee.
for (let i = 0; i < 5; i++) {
  for (let k = 0; k < 6; k++) {
    const n = await page.locator('#dice .die').nth(i).locator('.on').count();
    if (n === 6) break;
    await page.locator('#dice .die').nth(i).click();
  }
}
assert.match(await page.locator('.verdict h2').innerText(), /Take Yahtzee for 50/);
await page.getByRole('button', { name: 'Write it down' }).click();
assert.equal(await page.locator('#total').innerText(), '50');
assert.match(await page.locator('#hint').innerText(), /Scored/);
// Same dice still on the table must not be scored again automatically.
await page.waitForTimeout(1500);
assert.equal(await page.locator('.verdict').count(), 0);
await page.getByRole('button', { name: 'Read the dice on the table' }).click();
await page.waitForSelector('.verdict');
// 4. Score-card sheet: edit a box by hand, reload, state persists.
await page.locator('.row', { hasText: 'Chance' }).click();
await page.locator('#sheetValue').fill('23');
await page.getByRole('button', { name: 'Save score' }).click();
await page.screenshot({ path: new URL('./app-scored.png', out).pathname, fullPage: true });
await page.reload();
assert.equal(await page.locator('#total').innerText(), '73');
assert.deepEqual(errors, []);
await browser.close(); server.close();
console.log('app tests passed');
