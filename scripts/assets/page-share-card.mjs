#!/usr/bin/env node
/**
 * Render the link-preview card (1200x630) of a hand-written site page from
 * the page's own words: docs/assets/aloud-<page>-share.png, which the page's
 * og:image and twitter:image name.
 *
 * Each card is the wordmark, the page's <h1>, and a few items lifted from the
 * page (CARDS below says which), in the dark theme with the site's own
 * stylesheet, so the card cannot say something the page does not. The items
 * run off the bottom edge on purpose. Re-run after the page's title or those
 * items change: release.sh does at every release, and commits a card that
 * changed (share_cards_step in scripts/lib/share-cards.sh). X and others
 * cache a card per URL, so a fresh one shows only where the link has not been
 * fetched yet.
 *
 * The model evals page has its own script (evals-share-card.mjs): its card is
 * the table.
 *
 * Needs Chrome (CHROME_PATH overrides the default path). No dev server.
 *
 * Usage: node scripts/assets/page-share-card.mjs [page ...] [--out-dir <dir>] [--keep]
 *        page       how-to, tips, voice-commands; all of them when none is named
 *        --out-dir  another folder for the cards, to look before replacing them
 *        --keep     leaves each card's HTML in a temp folder to open in a browser
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CHROME =
    process.env['CHROME_PATH'] ??
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const text = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

/** The first <ul> after the heading whose text matches, or the page's first. */
function listAfter(main, heading) {
    const from = heading ? main.search(new RegExp(`<h2>[^<]*${heading}[^<]*</h2>`, 'i')) : 0;
    if (from === -1) return null;
    return main.slice(from).match(/<ul>[\s\S]*?<\/ul>/)?.[0] ?? null;
}

const CARDS = {
    // The questions it asks, one a card on the page.
    'how-to': {
        layout: 'lines',
        items: (main) => [...main.matchAll(/<div class="q">\s*<h3>([\s\S]*?)<\/h3>/g)].map((m) => text(m[1])),
    },
    // The bold opening of each tip in the first list.
    tips: {
        layout: 'lines',
        items: (main) =>
            [...(listAfter(main, null) ?? '').matchAll(/<li><strong>([\s\S]*?)<\/strong>/g)].map((m) =>
                text(m[1]).replace(/\.$/, ''),
            ),
    },
    // Every quoted phrase in the voice commands list.
    'voice-commands': {
        layout: 'pills',
        items: (main) => [...text(listAfter(main, 'Voice commands') ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]),
    },
};

const args = process.argv.slice(2);
const flagAt = args.indexOf('--out-dir');
const OUT_DIR = flagAt === -1 ? resolve(ROOT, 'docs/assets') : resolve(args[flagAt + 1]);
const KEEP = args.includes('--keep');
const named = args.filter((a, i) => !a.startsWith('--') && (flagAt === -1 || i !== flagAt + 1));
const pages = named.length ? named : Object.keys(CARDS);

if (!existsSync(CHROME)) {
    console.error(`No Chrome at ${CHROME} (set CHROME_PATH).`);
    process.exit(1);
}

for (const page of pages) {
    const card = CARDS[page];
    if (!card) {
        console.error(`No card for "${page}". Known: ${Object.keys(CARDS).join(', ')}.`);
        process.exit(1);
    }
    const file = resolve(ROOT, 'docs', page, 'index.html');
    const main = readFileSync(file, 'utf8').match(/<main[\s\S]*?<\/main>/)?.[0] ?? '';
    const title = text(main.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? '');
    const items = card.items(main);
    if (!title || items.length < 3) {
        console.error(`Could not lift the title and items from ${file}: the page changed shape, so CARDS needs to follow it.`);
        process.exit(1);
    }

    const html = join(mkdtempSync(join(tmpdir(), 'aloud-share-card-')), 'card.html');
    const out = join(OUT_DIR, `aloud-${page}-share.png`);
    writeFileSync(
        html,
        `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<!-- The site stylesheet and its font, as from the published page. -->
<base href="${pathToFileURL(resolve(ROOT, 'docs', page))}/">
<link rel="stylesheet" href="../css/style.css">
<style>
  html, body { width: 1200px; height: 630px; margin: 0; overflow: hidden; background: var(--bg-primary); }
  .card { position: relative; width: 1200px; height: 630px; overflow: hidden; }
  .words { position: absolute; left: 60px; right: 60px; top: 36px; display: flex; align-items: center; gap: 40px; }
  .words .nav-brand { --mark-h: 96px; flex: none; margin: 0; }
  .words h1 { font-size: 46px; line-height: 1.1; margin: 0; letter-spacing: -0.01em; color: var(--text-primary); }
  .items { position: absolute; left: 60px; right: 60px; top: 168px; display: flex; color: var(--text-primary); font-weight: 700; }
  .items > * { background: var(--bg-secondary); border: 3px solid var(--band); box-shadow: 7px 7px 0 var(--band); }
  .items > :nth-child(3n + 1) { --band: var(--orb-yellow); }
  .items > :nth-child(3n + 2) { --band: var(--orb-orange); }
  .items > :nth-child(3n) { --band: var(--accent); }
  .lines { flex-direction: column; gap: 26px; }
  .lines > * { font-size: 35px; line-height: 1.2; padding: 20px 30px; border-radius: 26px / 15px; }
  .pills { flex-wrap: wrap; gap: 26px 24px; }
  .pills > * { font-size: 37px; line-height: 1; padding: 20px 30px; border-radius: 999px; white-space: nowrap; }
</style>
</head>
<body>
<main class="card">
  <div class="words">
    <span class="nav-brand">aloud</span>
    <h1>${title}</h1>
  </div>
  <div class="items ${card.layout}">
    ${items.map((item) => `<div>${card.layout === 'pills' ? `“${item}”` : item}</div>`).join('\n    ')}
  </div>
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
                `--screenshot=${out}`,
                `file://${html}`,
            ],
            { stdio: ['ignore', 'ignore', 'ignore'] },
        );
    } finally {
        if (KEEP) console.log(`card HTML: ${html}`);
        else rmSync(dirname(html), { recursive: true, force: true });
    }
    console.log(`→ ${out}`);
}
