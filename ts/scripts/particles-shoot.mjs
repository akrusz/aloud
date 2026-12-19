/**
 * Screenshots and frame times of the session's particles, one kind at a time,
 * off the dev page (ui/particles-dev.html), with no session behind them.
 *
 *   a Vite dev server must be up (npm run tauri:dev or web:dev, :4649)
 *   node ts/scripts/particles-shoot.mjs dark,fire,3 light,rain,2,8000
 *   BROWSER=webkit node ts/scripts/particles-shoot.mjs dark,fire,3     # the desktop app's engine
 *                                           (once: npx playwright-core install webkit, from ts/)
 *
 * A shot is theme,kind,level[,waitMs[,bursts[,sweep[,query]]]]: the level's 4
 * is the egg's; `sweep` is a pointer stroke before the picture, as
 * y[:x0:x1[:ms]] in shares of the screen (0.9 is a pass low across the middle);
 * `query` is more of the page's query (candle=1).
 * FRAMES=n takes n pictures 400 ms apart instead of one, to see it move.
 * Env: ALOUD_URL (http://localhost:4649), OUT (.probe-data/particles), W, H
 * (1100 x 760), DPR (1).
 * Prints each picture's path with the frame times while it waited (ms) and how
 * many particles were flying.
 */

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.ALOUD_URL ?? 'http://localhost:4649').replace(/\/$/, '');
const OUT = resolve(process.env.OUT ?? resolve(here, '../../.probe-data/particles'));
const W = Number(process.env.W ?? 1100);
const H = Number(process.env.H ?? 760);
const DPR = Number(process.env.DPR ?? 1);
const FRAMES = Number(process.env.FRAMES ?? 1);
const useWebkit = process.env.BROWSER === 'webkit';

mkdirSync(OUT, { recursive: true });
const browser = useWebkit
    ? await webkit.launch()
    : await chromium.launch({
          ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
          args: ['--enable-gpu', '--mute-audio'],
      });

for (const spec of process.argv.slice(2)) {
    const [theme, kind, level, wait = '6000', bursts = '0', sweep = '', query = ''] = spec.split(',');
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
    page.on('pageerror', (e) => console.log('PAGE ERROR', spec, e.message));
    page.on('console', (m) => {
        if (m.type() === 'error') console.log('CONSOLE', spec, m.text());
    });
    // As an init script, so the count survives a reload by Vite.
    await page.addInitScript(() => {
        window.__frames = [];
        let last = performance.now();
        const tick = (now) => {
            window.__frames.push(now - last);
            last = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
    await page.goto(
        `${BASE}/particles-dev.html?theme=${theme}&kind=${kind}&level=${level}&burst=${bursts}${query ? `&${query}` : ''}`
    );
    await page.waitForTimeout(Number(wait));
    if (sweep) {
        const [y, x0 = '0.2', x1 = '0.5', ms = '200'] = sweep.split(':');
        const steps = Math.max(2, Math.round(Number(ms) / 16));
        await page.mouse.move(W * Number(x0), H * Number(y));
        for (let i = 1; i <= steps; i++) {
            await page.mouse.move(W * (Number(x0) + ((Number(x1) - Number(x0)) * i) / steps), H * Number(y));
            await page.waitForTimeout(16);
        }
        await page.waitForTimeout(200);
    }
    const perf = await page.evaluate(() => {
        const f = window.__frames.slice(30).sort((a, b) => a - b);
        const at = (p) => Number(f[Math.floor((f.length - 1) * p)]?.toFixed(1));
        return { frames: f.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), flying: document.querySelectorAll('.ember').length };
    });
    const stem = [useWebkit ? 'webkit' : '', theme, kind, `L${level}`, bursts !== '0' ? 'burst' : '', sweep ? 'sweep' : '', query.replace(/\W+/g, '')]
        .filter(Boolean)
        .join('-');
    for (let i = 0; i < FRAMES; i++) {
        if (i) await page.waitForTimeout(400);
        const file = resolve(OUT, FRAMES > 1 ? `${stem}-${i + 1}.png` : `${stem}.png`);
        await page.screenshot({ path: file });
        console.log(file, i ? '' : JSON.stringify(perf));
    }
    await page.close();
}
await browser.close();
