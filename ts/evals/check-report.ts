/**
 * The eval report page driven in headless Chrome: built from the stored data,
 * then from a small hand-made dataset with gaps in it. Checks the first
 * screen, each tab and a reload of it, the side panel (open, step, Esc, Back,
 * focus back on the row), an old-style link, and a narrow window. Local files
 * only, no model calls; writes only under evals/out/check-report/.
 *
 *   scripts/evals/check-report.sh                        # = npm run evals:check-report in ts/
 *   CHROME_PATH=/path/to/chrome scripts/evals/check-report.sh
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium, type Page } from 'playwright-core';

import { summarizeEvals } from './aggregate.js';
import { summarizePhase2 } from './judge-aggregate.js';
import { JUDGE_KIND, type Sweep, type Trial } from './records.js';
import { buildReportData } from './report.js';
import { renderPage, type ReportData } from './report-page.js';
import { TAB_IDS } from './report-nav.js';
import { loadRubric } from './rubric.js';
import { summarizeSoak } from './soak-summary.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out', 'check-report');

const failures: string[] = [];
let current = '';

async function check(name: string, body: () => Promise<void>): Promise<void> {
    current = name;
    const problems: string[] = [];
    pageProblems.length = 0;
    try {
        await body();
    } catch (e) {
        problems.push((e as Error).message.split('\n')[0] ?? String(e));
    }
    problems.push(...pageProblems.splice(0));
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${name}`);
    for (const p of problems) console.log(`      ${p}`);
    if (problems.length) failures.push(name);
}

function expect(ok: unknown, what: string): void {
    if (!ok) throw new Error(what);
}

/** Uncaught errors and console errors on the page, drained by each check. */
const pageProblems: string[] = [];

/** A page with gaps: a trial with nothing but its ids, a variant, a fixture
 *  that no longer exists, a judge file with no judge name and partial
 *  replies, no soak runs, and a finding of a type the page has no label for. */
function oddData(): ReportData {
    const trial = (model: string, fixture: string, run: number, extra: Partial<Trial> = {}): Trial =>
        ({ model, fixture, run, latencyMs: 900, raw: 'Quiet now.', spoken: 'Quiet now.', checks: [], score: 1, description: '', ...extra }) as Trial;
    const sweep: Sweep = {
        dir: '/odd/2026-11-30-odd',
        name: '2026-11-30-odd',
        date: '2026-11-30',
        files: [
            {
                path: '/odd/a.json',
                meta: null,
                trials: [
                    { model: 'gpt-6-sol', fixture: 'hold/explicit', checks: [] } as unknown as Trial,
                    trial('gpt-6-sol', 'stepping-out/disappearing', 0),
                    trial('gpt-6-sol', 'a/fixture-that-is-gone', 0),
                    trial('opus-5.5', 'hold/explicit', 0, { error: 'HTTP 500', raw: '' }),
                ],
            },
            {
                path: '/odd/b.json',
                meta: { startedAt: '2026-11-30T10:00:00Z', variant: { name: 'odd', text: 'Say less.' } } as never,
                trials: [trial('gpt-6-sol+odd', 'hold/explicit', 0)],
            },
        ],
        judges: [
            {
                path: '/odd/judge-x.json',
                handMade: false,
                file: {
                    kind: JUDGE_KIND,
                    version: 1,
                    meta: { startedAt: '2026-11-30' } as never,
                    verdicts: [
                        {
                            fixture: 'hold/explicit',
                            run: 0,
                            models: ['gpt-6-sol', 'opus-5.5'],
                            winner: 'gpt-6-sol',
                            rationale: '',
                            ranking: ['gpt-6-sol', 'opus-5.5'],
                            replies: { 'gpt-6-sol': { spoken: 'Quiet now.' }, 'opus-5.5': {} } as never,
                        },
                    ],
                },
            },
        ],
    };
    const evals = summarizeEvals([sweep]);
    evals.findings.push({ severity: 'warning', title: 'A finding of a kind the page has no label for', items: [{ text: 'gpt-6-sol', model: 'gpt-6-sol' }], type: 'mystery' as never });
    return {
        generatedAt: new Date().toISOString(),
        gitSha: null,
        gitDirty: null,
        evals,
        phase2: summarizePhase2([sweep], { rubric: loadRubric() }),
        soak: summarizeSoak([]),
    };
}

const state = (page: Page) =>
    page.evaluate(() => {
        const side = document.querySelector<HTMLElement>('.side');
        const marked = document.querySelector<HTMLElement>('.marked');
        return {
            hash: location.hash,
            open: !!side && !side.hidden,
            marked: marked?.dataset.item ?? null,
            focusInSide: !!side && side.contains(document.activeElement),
            /** The row focus is on, by what it opens (the mark goes when the panel shuts). */
            focusItem: (document.activeElement as HTMLElement | null)?.dataset?.item ?? null,
            pos: document.querySelector('.side-pos')?.textContent ?? '',
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            tab: document.querySelector('.tabs [aria-selected="true"]')?.getAttribute('href') ?? null,
        };
    });

async function load(page: Page, url: string): Promise<void> {
    await page.goto('about:blank');
    await page.goto(url);
    await page.waitForFunction(() => !!document.querySelector('.tabs') && !document.querySelector('.loading'));
}

async function tabsSurvive(page: Page, url: string): Promise<void> {
    for (const tab of TAB_IDS) {
        await page.click(`.tabs a[href="#${tab}"]`);
        const shown = await page.evaluate((t) => {
            const sec = document.getElementById(`tab-${t}`);
            return { hash: location.hash, visible: !!sec && !sec.hidden, text: sec?.textContent?.trim().length ?? 0 };
        }, tab);
        expect(shown.hash === `#${tab}`, `${tab}: the hash is ${shown.hash}`);
        expect(shown.visible && shown.text > 20, `${tab}: the tab is hidden or blank`);
        await load(page, `${url}#${tab}`);
        const after = await state(page);
        expect(after.tab === `#${tab}`, `${tab}: after a reload the selected tab is ${after.tab}`);
    }
}

async function main(): Promise<void> {
    const started = Date.now();
    mkdirSync(OUT, { recursive: true });
    const realPath = join(OUT, 'report.html');
    const oddPath = join(OUT, 'odd.html');
    writeFileSync(realPath, renderPage(buildReportData(resolve(HERE, 'results'), resolve(HERE, '..', 'soak-runs'))));
    writeFileSync(oddPath, renderPage(oddData()));
    const real = pathToFileURL(realPath).href;
    const odd = pathToFileURL(oddPath).href;

    const browser = await chromium.launch({
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
        args: ['--mute-audio'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageProblems.push(`page error: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && pageProblems.push(`console error: ${m.text()}`));
    const chip = '#tab-overview .findings .item-link:visible';

    try {
        await check('first screen renders with every finding, no overflow', async () => {
            await load(page, real);
            const s = await state(page);
            const rows = await page.locator('#tab-overview .findings > li').count();
            expect(s.tab === '#overview', `opens on ${s.tab}`);
            expect(rows > 0, 'no findings listed');
            expect(s.overflow <= 0, `the page is ${s.overflow} px wider than the window`);
        });

        await check('each tab opens and survives a reload', () => tabsSurvive(page, real));

        let first: string | null = null;
        await check('a finding opens the panel beside the list', async () => {
            await load(page, `${real}#overview`);
            await page.locator(chip).first().click();
            const s = await state(page);
            first = s.marked;
            expect(s.open, 'the panel did not open');
            expect(s.hash === `#overview/${s.marked}`, `the hash is ${s.hash}`);
            expect(s.focusInSide, 'focus is not in the panel');
            expect(s.pos.startsWith('1 of '), `the position reads "${s.pos}"`);
        });

        await check('down steps to the next row without closing', async () => {
            await page.keyboard.press('ArrowDown');
            const s = await state(page);
            expect(s.open, 'the panel closed');
            expect(s.marked && s.marked !== first, 'the marked row did not move');
            expect(s.pos.startsWith('2 of '), `the position reads "${s.pos}"`);
            await page.keyboard.press('ArrowUp');
            expect((await state(page)).marked === first, 'up did not step back');
        });

        await check('Esc closes it and focus returns to the row', async () => {
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.querySelector<HTMLElement>('.side')?.hidden);
            const s = await state(page);
            expect(!s.hash.includes('/'), `the hash still names an item: ${s.hash}`);
            expect(s.focusItem === first, `focus is on ${s.focusItem ?? 'nothing'}, not the row`);
        });

        await check('Back closes it too', async () => {
            await page.locator(chip).first().click();
            expect((await state(page)).open, 'the panel did not open');
            await page.evaluate(() => history.back());
            await page.waitForFunction(() => document.querySelector<HTMLElement>('.side')?.hidden);
            const s = await state(page);
            expect(s.tab === '#overview', `Back left the tab: ${s.tab}`);
            expect(s.focusItem === first, `focus is on ${s.focusItem ?? 'nothing'}, not the row`);
        });

        await check('an old-style link still lands', async () => {
            await load(page, `${real}#models`);
            const key = await page.evaluate(() => document.querySelector<HTMLElement>('#tab-models .cell[data-item]')?.dataset.item ?? null);
            expect(key, 'no matrix cell to link to');
            await load(page, `${real}#${key}`);
            const s = await state(page);
            expect(s.hash === `#models/${key}`, `the hash is ${s.hash}`);
            expect(s.open && s.marked === key, 'the cell is not open and marked');
        });

        for (const width of [1000, 700]) {
            await check(`a ${width} px window does not overflow, panel shut or open`, async () => {
                await page.setViewportSize({ width, height: 800 });
                for (const tab of TAB_IDS) {
                    await load(page, `${real}#${tab}`);
                    const s = await state(page);
                    expect(s.overflow <= 0, `${tab}: ${s.overflow} px wider than the window`);
                }
                await load(page, `${real}#overview`);
                await page.locator(chip).first().click();
                const s = await state(page);
                expect(s.open, 'the panel did not open');
                expect(s.overflow <= 0, `with the panel open: ${s.overflow} px wider than the window`);
            });
        }
        await page.setViewportSize({ width: 1440, height: 900 });

        await check('a dataset with gaps renders every tab without errors', async () => {
            await load(page, odd);
            await tabsSurvive(page, odd);
            await load(page, `${odd}#overview`);
            await page.locator(chip).first().click();
            expect((await state(page)).open, 'the panel did not open on the odd data');
        });
    } finally {
        await browser.close();
    }

    const secs = ((Date.now() - started) / 1000).toFixed(1);
    console.log(failures.length ? `\n${failures.length} check(s) failed in ${secs} s. Pages: ${OUT}` : `\nAll checks passed in ${secs} s.`);
    if (failures.length) process.exitCode = 1;
}

main().catch((e) => {
    console.error(`check-report stopped${current ? ` during "${current}"` : ''}: ${(e as Error).message}`);
    process.exitCode = 1;
});
