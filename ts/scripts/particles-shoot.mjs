/**
 * Screenshots and frame times of the session's particles, one kind at a time,
 * off the dev page (ui/particles-dev.html), with no session behind them.
 *
 *   a Vite dev server must be up (npm run tauri:dev or web:dev, :4649)
 *   node ts/scripts/particles-shoot.mjs dark,fireflies,3 light,rain,2,8000
 *   BROWSER=webkit node ts/scripts/particles-shoot.mjs dark,fireflies,3   # the desktop app's engine
 *                                           (once: npx playwright-core install webkit, from ts/)
 *
 * A shot is theme,kind,level[,waitMs[,bursts[,sweep[,query]]]]: the level's 4
 * is the egg's; `sweep` is a pointer stroke before the picture, as
 * y[:x0:x1[:ms[:passes]]] in shares of the screen (0.9 is a pass low across
 * the middle). y may be a band, 0.25-0.75, that the passes step down; passes
 * go back and forth, each taking ms. The pointer moves every 8 ms, about as
 * often as a trackpad reports. still:ms instead measures as long with the
 * pointer left alone. `query` is more of the page's query (candle=1).
 * FRAMES=n takes n pictures 400 ms apart instead of one, to see it move.
 * Env: ALOUD_URL (http://localhost:4649), OUT (.probe-data/particles), W, H
 * (1100 x 760), DPR (1), SEED (a number: the page's Math.random is seeded, so
 * two runs fly the same particles), CLIP (x,y,w,h in px: a close-up picture
 * of that part of the screen, at DPR).
 * Prints each picture's path with the frame times while it waited (ms) and how
 * many particles were flying; with a sweep, the frame times during it (and
 * 300 ms after), how many frames took over 20 ms (`slow`), the time spent in
 * pointermove handlers and in other frame callbacks, and the bubbles popped.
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
const SEED = process.env.SEED;
const CLIP = process.env.CLIP?.split(',').map(Number);
const useWebkit = process.env.BROWSER === 'webkit';

/** In the page: the frame times and costs since `from` (performance.now()). */
const collect = (from) => {
    const f = window.__frames
        .filter(([at]) => at >= from)
        .map(([, d]) => d)
        .sort((a, b) => a - b);
    const at = (p) => Number(f[Math.floor((f.length - 1) * p)]?.toFixed(1));
    const c = window.__cost;
    return {
        frames: f.length,
        p50: at(0.5),
        p95: at(0.95),
        p99: at(0.99),
        max: at(1),
        slow: f.filter((d) => d > 20).length,
        moveMs: Number(c.move.toFixed(1)),
        moves: c.moves,
        rafMs: Number(c.raf.toFixed(1)),
        pops: c.pops,
    };
};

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
    await page.addInitScript((seed) => {
        if (seed !== null) {
            let s = Number(seed) >>> 0;
            Math.random = () => {
                s = (s + 0x6d2b79f5) >>> 0;
                let t = s;
                t = Math.imul(t ^ (t >>> 15), t | 1);
                t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        }
        window.__frames = [];
        window.__cost = { move: 0, moves: 0, raf: 0, pops: 0 };
        let last = performance.now();
        const tick = (now) => {
            window.__frames.push([now, now - last]);
            last = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        const add = EventTarget.prototype.addEventListener;
        const wrapped = new WeakMap();
        EventTarget.prototype.addEventListener = function (type, fn, opts) {
            if (type === 'pointermove' && typeof fn === 'function') {
                const w = (e) => {
                    const t0 = performance.now();
                    try {
                        return fn.call(this, e);
                    } finally {
                        window.__cost.move += performance.now() - t0;
                        window.__cost.moves++;
                    }
                };
                wrapped.set(fn, w);
                return add.call(this, type, w, opts);
            }
            return add.call(this, type, fn, opts);
        };
        const remove = EventTarget.prototype.removeEventListener;
        EventTarget.prototype.removeEventListener = function (type, fn, opts) {
            return remove.call(this, type, wrapped.get(fn) ?? fn, opts);
        };
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (fn) =>
            raf((now) => {
                if (fn === tick) return fn(now);
                const t0 = performance.now();
                try {
                    return fn(now);
                } finally {
                    window.__cost.raf += performance.now() - t0;
                }
            });
        new MutationObserver((list) => {
            for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains('bubble-pop')) window.__cost.pops++;
        }).observe(document, { childList: true, subtree: true });
    }, SEED ?? null);
    await page.goto(
        `${BASE}/particles-dev.html?theme=${theme}&kind=${kind}&level=${level}&burst=${bursts}${query ? `&${query}` : ''}`
    );
    await page.waitForTimeout(Number(wait));
    let during = null;
    if (sweep.startsWith('still')) {
        // A sweep's measurement with the pointer left out: still:ms.
        const from = await page.evaluate(() => {
            window.__cost = { move: 0, moves: 0, raf: 0, pops: 0 };
            return performance.now();
        });
        await page.waitForTimeout(Number(sweep.split(':')[1] ?? 6000));
        during = await page.evaluate(collect, from);
    } else if (sweep) {
        const [yy, x0 = '0.2', x1 = '0.5', ms = '200', passes = '1'] = sweep.split(':');
        const [ya, yb = ya] = yy.split('-').map(Number);
        const n = Math.max(1, Number(passes));
        const from = await page.evaluate(() => {
            window.__cost = { move: 0, moves: 0, raf: 0, pops: 0 };
            return performance.now();
        });
        await page.mouse.move(W * Number(x0), H * ya);
        for (let k = 0; k < n; k++) {
            const y = H * (n > 1 ? ya + ((yb - ya) * k) / (n - 1) : ya);
            const [a, b] = k % 2 ? [Number(x1), Number(x0)] : [Number(x0), Number(x1)];
            const t0 = Date.now();
            for (let i = 1; ; i++) {
                const f = Math.min(1, (Date.now() - t0) / Number(ms));
                await page.mouse.move(W * (a + (b - a) * f), y);
                if (f >= 1) break;
                await new Promise((r) => setTimeout(r, Math.max(0, t0 + i * 8 - Date.now())));
            }
        }
        await page.waitForTimeout(300);
        during = await page.evaluate(collect, from);
    }
    const perf = await page.evaluate(() => {
        const f = window.__frames
            .slice(30)
            .map(([, d]) => d)
            .sort((a, b) => a - b);
        const at = (p) => Number(f[Math.floor((f.length - 1) * p)]?.toFixed(1));
        return { frames: f.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), flying: document.querySelectorAll('.ember').length };
    });
    const stem = [useWebkit ? 'webkit' : '', theme, kind, `L${level}`, bursts !== '0' ? 'burst' : '', sweep ? 'sweep' : '', query.replace(/\W+/g, '')]
        .filter(Boolean)
        .join('-');
    for (let i = 0; i < FRAMES; i++) {
        if (i) await page.waitForTimeout(400);
        const file = resolve(OUT, FRAMES > 1 ? `${stem}-${i + 1}.png` : `${stem}.png`);
        await page.screenshot({ path: file, ...(CLIP && { clip: { x: CLIP[0], y: CLIP[1], width: CLIP[2], height: CLIP[3] } }) });
        console.log(file, i ? '' : JSON.stringify(perf), i || !during ? '' : `sweep ${JSON.stringify(during)}`);
    }
    await page.close();
}
await browser.close();
