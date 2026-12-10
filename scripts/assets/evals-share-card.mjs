#!/usr/bin/env node
/**
 * Render the model evals page's link-preview card,
 * docs/assets/aloud-evals-share.png (1200x630), which the page's og:image and
 * twitter:image name.
 *
 * The card is the page's own table: this lifts the stylesheet, the cloud glyph
 * and the .sheet out of docs/model-evals/index.html and shoots them in the
 * dark theme beside the page's title, so the card's rows and marks cannot
 * drift from the page's. The table runs off the bottom edge on purpose.
 * Re-run after the table changes; X and others cache a card per URL, so a
 * fresh one shows only where the link has not been fetched yet.
 *
 * Needs Chrome (CHROME_PATH overrides the default path). No dev server.
 *
 * Usage: node scripts/assets/evals-share-card.mjs [--keep]
 *        --keep leaves the card's HTML beside the page to open in a browser.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PAGE = resolve(ROOT, 'docs/model-evals/index.html');
const OUT = resolve(ROOT, 'docs/assets/aloud-evals-share.png');
// Beside the page, so its relative links (the site stylesheet, the font) hold.
const CARD = resolve(ROOT, 'docs/model-evals/.share-card.html');
const CHROME =
    process.env['CHROME_PATH'] ??
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function lift(html, pattern, what) {
    const found = html.match(pattern);
    if (!found) {
        console.error(`Could not find ${what} in ${PAGE}`);
        process.exit(1);
    }
    return found[0];
}

if (!existsSync(CHROME)) {
    console.error(`No Chrome at ${CHROME} (set CHROME_PATH).`);
    process.exit(1);
}

const page = readFileSync(PAGE, 'utf8');
const pageStyle = lift(page, /<style>[\s\S]*?<\/style>/, 'the page stylesheet');
const cloudDefs = lift(page, /<svg width="0" height="0"[\s\S]*?<\/svg>/, 'the cloud glyph');
const sheet = lift(page, /<div class="sheet">[\s\S]*?<\/table>\s*<\/div>/, 'the table');
const title = lift(page, /<h1>([\s\S]*?)<\/h1>/, 'the title').replace(/<\/?h1>/g, '');

writeFileSync(
    CARD,
    `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="../css/style.css">
${pageStyle}
<style>
  /* The page sizes its table in rem, so the root size scales all of it. */
  html { font-size: 24px; }
  html, body { width: 1200px; height: 630px; margin: 0; overflow: hidden; background: var(--bg-primary); }
  .card { position: relative; width: 1200px; height: 630px; padding: 0; max-width: none; }
  .words { position: absolute; left: 60px; right: 60px; top: 36px; display: flex; align-items: center; gap: 40px; }
  .words .nav-brand { font-size: 78px; line-height: 1; margin: 0; }
  .words h1 { font-size: 46px; line-height: 1.1; margin: 0; letter-spacing: -0.01em; }
  .card .sheet { position: absolute; left: 60px; top: 150px; width: 1068px; overflow: visible; }
  .card .sheet table { min-width: 0; table-layout: fixed; }
  .card .sheet thead th + th { width: 17.5%; }
  .card .sheet th[scope="row"] { font-size: 1.1rem; }
</style>
</head>
<body>
${cloudDefs}
<main class="evals card">
  <div class="words">
    <span class="nav-brand">aloud.</span>
    <h1>${title}</h1>
  </div>
  ${sheet}
</main>
</body>
</html>
`,
);

try {
    execFileSync(
        CHROME,
        [
            '--headless=new',
            '--hide-scrollbars',
            '--force-device-scale-factor=1',
            '--window-size=1200,630',
            '--virtual-time-budget=4000',
            `--screenshot=${OUT}`,
            `file://${CARD}`,
        ],
        { stdio: ['ignore', 'ignore', 'ignore'] },
    );
} finally {
    if (!process.argv.includes('--keep')) rmSync(CARD, { force: true });
}
console.log(`→ ${OUT}`);
