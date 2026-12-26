#!/usr/bin/env node
/**
 * The icon toy: a page for trying colours on the app icon. The "a" and its
 * three bands are four handles on the official gradient (dev-docs/style.md,
 * "The gradient"), with a brightness for the bands and the figure's size and
 * place on the tile, and the icon redraws as they move.
 *
 * The shapes, today's colours and the wordmark are read from the live sources
 * (assets/app-icon-web.svg, assets/app-icon-ios.svg, the app's wordmark.svg),
 * so re-run it after any of them changes. It writes assets/icon-toy.html (not
 * committed) and opens it. The page itself is scripts/lib/icon-toy.template.html.
 *
 * It changes no icon: "Copy settings" gives the colours, size and place to put in
 * the four assets/app-icon*.svg, and generate-app-icons.sh builds from those.
 *
 * Usage: node scripts/assets/icon-toy.mjs [--no-open]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'assets/icon-toy.html');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

const paths = [...read('assets/app-icon-web.svg').matchAll(/<path fill="(#\w{6})" d="([^"]+)"/g)];
if (paths.length !== 5) throw new Error(`app-icon-web.svg: expected 5 paths, found ${paths.length}`);
const [outer, middle, inner, letter, hole] = paths.map(([, fill, d]) => ({ fill, d }));

const full = read('assets/app-icon-ios.svg');
const ground = full.match(/<rect[^>]*fill="(#\w{6})"/)?.[1];
if (!ground) throw new Error('app-icon-ios.svg: no ground rect');
// Where the figure sits on that 1024 tile, as the page's own size, x and y.
const [, tx = 0, ty = 0, scale = 1] = (full.match(/<g transform="translate\((\S+) (\S+)\) scale\((\S+)\)"/) ?? []).map(Number);
const seat = { size: Math.round(scale * 1000) / 10, x: (tx - 512 * (1 - scale)) / 10.24, y: (ty - 512 * (1 - scale)) / 10.24 };

const wordmark = read('ts/ui/src/assets/wordmark.svg');
const icon = { letter, bands: [inner, middle, outer], hole, ground, seat };
const page = read('scripts/lib/icon-toy.template.html')
    .replaceAll('%WORDMARK%', () => wordmark.slice(wordmark.indexOf('<svg')).replace('<svg', '<svg class="word" aria-hidden="true"'))
    .replace('"%ICON%"', () => JSON.stringify(icon));

writeFileSync(OUT, page);
console.log(`Wrote ${OUT}`);
if (!process.argv.includes('--no-open')) spawnSync('open', [OUT], { stdio: 'inherit' });
