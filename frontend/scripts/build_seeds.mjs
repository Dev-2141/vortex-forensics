/**
 * Pre-analyses the sample cases so they open at once: loads the built app with
 * ?rebuild-seeds, lets it analyse public/samples/ with exactly the app's own code, and writes
 * the unsigned case records to public/seeds/cases.json. Reports are signed later, in each
 * browser, with that browser's own key.
 *
 *   npm run build && npx vite preview --port 4173 &
 *   CHROME=/path/to/chrome node scripts/build_seeds.mjs   (needs playwright-core)
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.BASE ?? 'http://localhost:4173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const page = await (await browser.newContext()).newPage();
await page.addInitScript(() => { try { sessionStorage.setItem('vx.intro-seen', '1'); } catch { /* */ } });
page.on('pageerror', (e) => console.error('page error', e.message));
await page.goto(`${base}?rebuild-seeds#/cases`);
await page.waitForFunction(() => window.__vxSeeds, null, { timeout: 15 * 60000 });
const data = await page.evaluate(() => window.__vxSeeds);
mkdirSync(new URL('../public/seeds/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/seeds/cases.json', import.meta.url), JSON.stringify(data));
console.log(data.key, data.cases.map((c) => `${c.id} ${c.fileName} ${c.verdict}`).join('\n'));
await browser.close();
