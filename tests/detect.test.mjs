// Renders random 3D dice scenes and checks the detector reads them.
// Run: node tests/detect.test.mjs [trials] [--shots]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
import { mkdirSync } from 'node:fs';
import { serve } from './serve.mjs';
const trials = Number(process.argv[2]) || 200;
const shots = process.argv.includes('--shots');
const { server, url } = await serve();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
await page.goto(url + '/tests/render.html');
await page.waitForFunction('window.ready');
mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
const suites = { easy: { tilt: 0, blur: 0 }, tilted: {}, noisy: { blur: 1.2, noise: 24 }, close: { gap: 1.12, spread: 1.9 } };
let exit = 0;
for (const [name, opts] of Object.entries(suites)) {
  let ok = 0, ms = 0; const fails = [], by = {};
  for (let seed = 1; seed <= trials; seed++) {
    const r = await page.evaluate(([s, o]) => window.runTrial(s, o), [seed, opts]);
    ms += r.ms;
    const k = r.style + '/' + r.table; by[k] ??= [0, 0]; by[k][1]++;
    if (r.ok) { ok++; by[k][0]++; } else {
      fails.push(`#${seed} ${r.style}/${r.table} tilt${r.tilt} d${r.dist}: ${r.truth}->${r.got}`);
      if (shots && fails.length <= 6) await page.locator('#flat').screenshot({ path: new URL(`./out/${name}-${seed}.png`, import.meta.url).pathname });
    }
  }
  console.log(`${name}: ${ok}/${trials} exact (${(ms / trials).toFixed(1)} ms/frame)`);
  const bad = Object.entries(by).filter(([, v]) => v[0] < v[1]).map(([k, v]) => `${k} ${v[0]}/${v[1]}`);
  if (bad.length) console.log('  weak:', bad.join(', '));
  fails.slice(0, 8).forEach((f) => console.log('  ', f));
  if (ok / trials < (name === 'easy' ? 0.9 : 0.7)) exit = 1;
}
await browser.close(); server.close();
process.exit(exit);
