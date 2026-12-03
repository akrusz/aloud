/**
 * The eval report page driven in headless Chrome: built from the stored data,
 * then from a small hand-made dataset with gaps in it. Checks the first
 * screen, each tab and a reload of it, the bar staying on top, About, the side
 * panel (open, step, Esc, Back, focus back on the row), the hover box, a
 * failed check's rule and passing replies, a judge's replies behind a count,
 * every reply shown under the meditator line it answered and opening its whole
 * transcript, a soak check landing on its turn, Core intent shown as faults
 * only (no mean, no ranking, a 1 listed with its note), an old-style link, and
 * narrow windows. Local files only, no model calls;
 * writes only under evals/out/check-report/.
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
import { sentPrompts } from './report-prompts.js';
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
 *  replies, no soak runs, and a finding of a type the page has no label for.
 *  Also a reply scored 1 on a Core intent item, which the page lists. */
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
                        {
                            fixture: 'brevity/open-invitation',
                            run: 0,
                            models: ['gpt-6-sol'],
                            winner: 'gpt-6-sol',
                            rationale: '',
                            dims: ['1a', '1b', '1c', '3', '7', 'O1'],
                            replies: {
                                'gpt-6-sol': {
                                    spoken: 'Notice your breath now.',
                                    signals: [],
                                    fails: [],
                                    scores: { '1a': 4, '1b': 4, '1c': 1, '3': 4, '7': 4, O1: 4 },
                                    note: 'Steers to the breath where the turn left it open.',
                                },
                            },
                        },
                    ],
                },
            },
        ],
    };
    const evals = summarizeEvals([sweep]);
    evals.findings.push({ id: 'mystery' as never, severity: 'warning', title: 'A finding of a kind the page has no label for', items: [{ text: 'gpt-6-sol', model: 'gpt-6-sol' }], type: 'mystery' as never });
    return {
        generatedAt: new Date().toISOString(),
        gitSha: null,
        gitDirty: null,
        evals,
        phase2: summarizePhase2([sweep], { rubric: loadRubric() }),
        soak: summarizeSoak([]),
        sent: sentPrompts([]),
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

        await check('the bar stays on top, and a tab opens at its top under it', async () => {
            for (const width of [1440, 1000]) {
                await page.setViewportSize({ width, height: 900 });
                await load(page, `${real}#overview`);
                await page.evaluate(() => {
                    document.documentElement.style.scrollBehavior = 'auto';
                    window.scrollTo(0, 800);
                });
                const bar = () => page.evaluate(() => Math.round(document.querySelector('.bar')!.getBoundingClientRect().top));
                expect((await bar()) === 0, `${width}: scrolled, the bar is at ${await bar()}`);
                for (const tab of ['models', 'judging', 'overview'] as const) {
                    await page.click(`.tabs a[href="#${tab}"]`);
                    const g = await page.evaluate((t) => {
                        const b = document.querySelector('.bar')!.getBoundingClientRect();
                        const first = document.querySelector(`#tab-${t} > *`)!.getBoundingClientRect();
                        return { y: Math.round(scrollY), barTop: Math.round(b.top), barBottom: b.bottom, contentTop: first.top };
                    }, tab);
                    expect(g.barTop === 0, `${width}, ${tab}: the bar moved to ${g.barTop}`);
                    expect(g.y === 0, `${width}, ${tab}: opened scrolled to ${g.y}`);
                    expect(g.contentTop >= g.barBottom - 1, `${width}, ${tab}: the bar covers the top of the tab`);
                    await page.evaluate(() => window.scrollTo(0, 600));
                }
            }
            await page.setViewportSize({ width: 1440, height: 900 });
        });

        await check('About opens on click and closes on Esc or a click outside', async () => {
            await load(page, `${real}#overview`);
            const open = () => page.evaluate(() => !document.getElementById('about')!.hidden);
            await page.click('.about-btn');
            expect(await open(), 'About did not open');
            expect(await page.locator('#about').innerText().then((t) => /measured/.test(t) && /Generated/.test(t)), 'About lost what the header said');
            await page.keyboard.press('Escape');
            expect(!(await open()), 'Esc did not close it');
            expect(await page.evaluate(() => document.activeElement?.classList.contains('about-btn')), 'focus did not return to About');
            await page.click('.about-btn');
            await page.mouse.click(700, 600);
            expect(!(await open()), 'a click outside did not close it');
        });

        await check('the hover box: readable, beside what it explains, on screen, gone when left', async () => {
            await load(page, `${real}#models`);
            const cell = page.locator('#tab-models .cell[data-tip]').first();
            await cell.hover();
            await page.waitForTimeout(600);
            const g = await page.evaluate(() => {
                const t = document.getElementById('tip')!;
                const r = t.getBoundingClientRect();
                const c = document.querySelector('#tab-models .cell[data-tip]')!.getBoundingClientRect();
                return {
                    shown: !t.hidden,
                    size: parseFloat(getComputedStyle(t).fontSize),
                    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
                    covers: !(r.bottom <= c.top || r.top >= c.bottom || r.right <= c.left || r.left >= c.right),
                    native: document.querySelectorAll('[title]').length,
                };
            });
            expect(g.shown, 'no hover box on a matrix cell');
            expect(g.size >= 14, `its text is ${g.size} px`);
            expect(g.inside, 'it runs off the window');
            expect(!g.covers, 'it covers the cell it explains');
            expect(g.native === 0, `${g.native} elements still use the browser's own tooltip`);
            await page.mouse.move(5, 880);
            await page.waitForTimeout(100);
            expect(await page.evaluate(() => document.getElementById('tip')!.hidden), 'it stayed after the pointer left');
            await cell.click();
            await page.locator('.side button[aria-label="Close"]').hover();
            await page.waitForTimeout(600);
            const inPanel = await page.evaluate(() => {
                const r = document.getElementById('tip')!.getBoundingClientRect();
                return !document.getElementById('tip')!.hidden && r.right <= innerWidth && r.top >= 0;
            });
            expect(inPanel, 'at the panel\'s edge it is missing or off screen');
            await page.mouse.move(5, 880);
            await page.keyboard.press('Tab');
            await page.waitForTimeout(100);
            const byKey = await page.evaluate(() => !document.getElementById('tip')!.hidden && document.activeElement?.getAttribute('aria-describedby') === 'tip');
            expect(byKey, 'no hover box on keyboard focus');
            await page.keyboard.press('Escape');
            expect(await page.evaluate(() => document.getElementById('tip')!.hidden), 'Esc did not close it');
        });

        await check('a finding opens its fixtures as whole exchanges, every check shut until clicked', async () => {
            await load(page, `${real}#overview`);
            const item = page.locator(chip).first();
            const model = (await item.getAttribute('data-item'))?.split(':')[1] ?? '';
            await item.click();
            const g = await page.evaluate((m) => {
                const side = document.querySelector('.side')!;
                const reply = side.querySelector('.turn.reply');
                const box = side.querySelector('.explain');
                return {
                    oneTurn: /One-turn test/.test(side.querySelector('.one-turn')?.textContent ?? ''),
                    labelled: !!reply && (reply.querySelector('.who')?.textContent ?? '').includes(decodeURIComponent(m)),
                    open: !!box,
                    examples: box?.querySelectorAll('.turn.reply').length ?? 0,
                    none: /No other model passed/.test(box?.textContent ?? ''),
                };
            }, model);
            expect(g.oneTurn, 'no line saying it is a one-turn test');
            expect(g.labelled, 'the reply is not labelled with the model');
            expect(!g.open, 'a check is open before any click');
            const line = (await page.locator('.side .check-line').first().elementHandle())!;
            await line.click();
            const box = await page.evaluate(() => {
                const b = document.querySelector('.side .explain');
                return { open: !!b, examples: b?.querySelectorAll('.turn.reply').length ?? 0, none: /No other model passed/.test(b?.textContent ?? '') };
            });
            expect(box.open, 'clicking a check did not open it');
            expect(box.examples > 0 || box.none, 'neither passing replies nor a word that there are none');
            await line.click();
            expect((await page.locator('.side .explain').count()) === 0, 'clicking it again did not close it');
            await page.locator('.side .sent summary').first().click();
            const prompt = await page.locator('.side .sent pre.prompt').first().innerText();
            expect(prompt.length > 500, 'what the model was sent did not open');
        });

        await check('the open panel takes about 60% and the list fits the rest', async () => {
            await load(page, `${real}#overview`);
            await page.locator(chip).first().click();
            const g = await page.evaluate(() => {
                const side = document.querySelector('.side')!.getBoundingClientRect();
                const main = document.querySelector('main')!.getBoundingClientRect();
                return { share: side.width / innerWidth, gap: side.left - main.right, overflow: document.documentElement.scrollWidth - innerWidth };
            });
            expect(g.share > 0.55 && g.share < 0.65, `the panel takes ${Math.round(g.share * 100)}%`);
            expect(g.gap >= -1, 'the list runs under the panel');
            expect(g.overflow <= 0, `the page is ${g.overflow} px wider than the window`);
        });

        await check('a transcript says where its opening is: the session\'s first line, or that a test has none', async () => {
            await load(page, `${real}#overview`);
            await page.locator(chip).first().click();
            await page.locator('.side .turn.reply .reply-link').first().click();
            expect(await page.locator('.side .no-opening').count() > 0, 'a one-turn test does not say it has no opening line');
            await load(page, `${real}#soak`);
            await page.locator('#tab-soak button.soak-cell').first().click();
            const first = await page.evaluate(() => document.querySelector(':is(.side, .modal) details.transcript .turn .who')?.textContent ?? '');
            expect(/Facilitator/.test(first) && /opening/.test(first), `a session transcript starts with "${first}", not its labelled opening`);
        });

        await check("the panel's Back goes one level out, to the link that went deeper", async () => {
            await load(page, `${real}#overview`);
            await page.locator(chip).first().click();
            expect(await page.locator('.side-back').isHidden(), 'Back shows at the first level');
            const link = page.locator('.side .turn.reply .reply-link').first();
            const key = await link.getAttribute('data-item');
            await link.click();
            expect(await page.locator('.side-back').isVisible(), 'no Back in a deeper view');
            await page.locator('.side-back').click();
            await page.waitForTimeout(250);
            const g = await page.evaluate(() => ({ hash: location.hash, focus: (document.activeElement as HTMLElement | null)?.dataset?.item ?? null }));
            expect(!g.hash.includes('/exchange:'), 'Back did not leave the transcript');
            expect(g.focus === key, `focus is on ${g.focus}, not the reply's link`);
        });

        await check('every ratio reads passed of total: no fail-framed label is left', async () => {
            // The labels the page used before every count turned to passed of total.
            const failFramed = [
                /\b\d+ of \d+ failed\b/,
                /\bfailed \d+ of \d+\b/,
                /\bfailed every run\b/,
                /\b\d+ fails? in \d+\b/,
                /\b\d+ of \d+ (judged )?(replies|judgements) broke a rule\b/,
                /\brule breaks \d+ of \d+\b/,
                /\b\d+ empty of \d+\b/,
                /\b\d+ of \d+ older\b/,
                /\b\d+ of \d+ panels on an older prompt\b/,
                /\breplies measured against an older prompt\b/,
                /\bsteps out on \d+/,
                /\bChecks failed\b/,
                /\bRule breaks, of judgements\b/,
                /\bErr(ors)?, empty\b/,
            ];
            const texts: string[] = [];
            for (const tab of TAB_IDS) {
                await load(page, `${real}#${tab}`);
                texts.push(await page.evaluate((t) => (document.getElementById(`tab-${t}`) as HTMLElement).innerText, tab));
            }
            await load(page, `${real}#overview`);
            await page.locator(chip).first().click();
            texts.push(await page.locator('.side').innerText());
            await load(page, `${real}#overview`);
            await page.locator('#tab-overview .findings li:has-text("rubric rule") .item-link:visible').first().click();
            texts.push(await page.locator('.side').innerText());
            const hits = failFramed.flatMap((re) => texts.flatMap((t) => (re.test(t) ? [re.source] : [])));
            expect(hits.length === 0, `fail-framed labels left: ${[...new Set(hits)].join('; ')}`);
        });

        await check('no reply shows without the meditator line it answered', async () => {
            const views: Array<[string, string]> = [
                ['a finding', `${real}#overview`],
                ['a rule break', `${real}#overview`],
                ['a judge panel', `${real}#judging`],
            ];
            for (const [name, url] of views) {
                await load(page, url);
                if (name === 'a finding') await page.locator(chip).first().click();
                if (name === 'a rule break') await page.locator('#tab-overview .findings li:has-text("rubric rule") .item-link:visible').first().click();
                if (name === 'a judge panel') await page.locator('#tab-judging .fail-item').first().click();
                const orphans = await page.evaluate(() =>
                    [...document.querySelectorAll('.side .turn.reply')].filter((r) => {
                        const convo = r.closest('.convo');
                        const user = convo?.querySelector('.turn.user');
                        return !user || !(user.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING);
                    }).length
                );
                expect(orphans === 0, `${name}: ${orphans} replies without the line before them`);
            }
            await load(page, `${real}#judging`);
            const rows = await page.evaluate(() => [...document.querySelectorAll('#tab-judging .fail-item')].filter((r) => !r.querySelector('.before-line')?.textContent?.trim()).length);
            expect(rows === 0, `${rows} rule-break rows without the meditator line`);
        });

        await check('a reply opens its whole transcript with that turn marked', async () => {
            await load(page, `${real}#overview`);
            await page.locator('#tab-overview .findings li:has-text("rubric rule") .item-link:visible').first().click();
            await page.locator('.side .reply-link').first().click();
            let g = await page.evaluate(() => ({ hash: location.hash, marked: !!document.querySelector('.side .turn.reply.focus'), user: !!document.querySelector('.side .turn.user') }));
            expect(g.hash.includes('/panel:') && g.marked && g.user, 'a judged reply did not land on its panel with the reply marked');
            await load(page, `${real}#overview`);
            await page.locator(chip).first().click();
            await page.locator('.side .turn.reply .reply-link').first().click();
            g = await page.evaluate(() => ({ hash: location.hash, marked: !!document.querySelector('.side .turn.reply.focus'), user: !!document.querySelector('.side .turn.user') }));
            expect(g.hash.includes('/exchange:') && g.marked && g.user, 'a run did not land on its exchange with the run marked');
            await page.evaluate(() => history.back());
            await page.waitForTimeout(200);
            expect(!(await page.evaluate(() => location.hash)).includes('/exchange:'), 'Back did not come out of the transcript');
            await load(page, `${real}#soak`);
            const quote = page.locator('#tab-soak details.more .wince .reply-link').first();
            if (await quote.count()) {
                await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('#tab-soak details.more').forEach((d) => (d.open = true)));
                await quote.click();
                g = await page.evaluate(() => ({ hash: location.hash, marked: !!document.querySelector(':is(.side, .modal) details.transcript[open] .turn.hit'), user: !!document.querySelector('.side .turn.user') }));
                expect(g.hash.includes('/session:') && g.marked, 'a soak quote did not land on its session with the turn marked');
            }
        });

        await check('a whole session opens over the page with its turn marked, and closing returns to the link', async () => {
            await load(page, `${real}#overview/check:headless:back-in-hold`);
            const link = page.locator('.side .excerpt .reply-link').first();
            if (!(await link.count())) return;
            await link.click();
            const open = await page.evaluate(() => {
                const m = document.querySelector<HTMLElement>('.modal-backdrop');
                const hit = document.querySelector('.modal .turn.hit');
                const body = document.querySelector('.modal-body')!.getBoundingClientRect();
                const r = hit?.getBoundingClientRect();
                return { modal: !!m && !m.hidden, inView: !!r && r.top >= body.top && r.bottom <= body.bottom, panel: !!document.querySelector('.side .turn.hit') };
            });
            // TRANSCRIPT_IN in report-client.ts chooses: the overlay, or the panel.
            expect(open.modal ? open.inView : open.panel, 'the session did not open with its turn marked and in view');
            if (!open.modal) return;
            await page.keyboard.press('ArrowDown');
            expect(/turn \d+ of \d+/.test(await page.locator('.modal .side-pos').innerText()), 'no turn position in the overlay');
            await page.keyboard.press('Escape');
            const closed = await page.evaluate(() => ({ modal: !document.querySelector<HTMLElement>('.modal-backdrop')!.hidden, side: !document.querySelector<HTMLElement>('.side')!.hidden, focus: document.activeElement?.classList.contains('reply-link') ?? false }));
            expect(!closed.modal && closed.side, 'Esc did not close the overlay back to the panel');
            expect(closed.focus, 'focus did not return to the link');
            await link.click();
            await page.mouse.click(20, 450);
            expect(await page.evaluate(() => document.querySelector<HTMLElement>('.modal-backdrop')!.hidden), 'a click outside did not close it');
            await link.click();
            await page.evaluate(() => history.back());
            await page.waitForTimeout(250);
            expect(await page.evaluate(() => document.querySelector<HTMLElement>('.modal-backdrop')!.hidden), 'Back did not close it');
        });

        await check('a soak check lands on the turn it is about, with turns around it', async () => {
            await load(page, `${real}#overview`);
            const soakChip = page.locator('#tab-overview .findings li:has-text("Soak check") .item-link');
            if (!(await soakChip.count())) return;
            const items = await soakChip.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.item ?? ''));
            let landed = false;
            for (const key of items) {
                await load(page, `${real}#overview/${key}`);
                const g = await page.evaluate(() => {
                    const hit = document.querySelector('.side .excerpt .turn.hit');
                    return { hit: !!hit, around: hit ? hit.parentElement!.querySelectorAll('.turn').length : 0 };
                });
                if (g.hit) {
                    expect(g.around >= 2, 'the turn is shown without context');
                    landed = true;
                    break;
                }
            }
            expect(landed, 'no soak check finding landed on a turn');
        });

        await check('a rule break opens every judged reply, failing first, with the quote marked', async () => {
            await load(page, `${real}#overview`);
            await page.locator('#tab-overview .findings li:has-text("rubric rule") .item-link:visible').first().click();
            const g = await page.evaluate(() => {
                const cards = [...document.querySelectorAll('.side .card.judged')];
                return { n: cards.length, firstBad: cards[0]?.classList.contains('t-critical') ?? false, convo: !!cards[0]?.querySelector('.convo .turn.user'), marked: !!cards[0]?.querySelector('.reply mark') };
            });
            expect(g.n > 0 && g.firstBad, 'no failing reply first');
            expect(g.convo, 'the meditator turn is missing');
            expect(g.marked, 'the quoted words are not marked in the reply');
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

        await check('Core intent shows faults only: no mean, no ranking, and a 1 listed with its note', async () => {
            await load(page, `${real}#judging`);
            const g = await page.evaluate(() => {
                const tab = document.getElementById('tab-judging') as HTMLElement;
                const types = (JSON.parse(document.getElementById('report-data')!.textContent!) as { phase2: { dimTypes: Record<string, string> } }).phase2.dimTypes;
                const core = Object.entries(types).filter(([, t]) => t === 'core').map(([k]) => k);
                const heads = [...tab.querySelectorAll('details.judge .grid thead th')].map((th) => th.textContent?.trim() ?? '');
                return { text: tab.innerText, coreCols: heads.filter((x) => core.includes(x)) };
            });
            const ranked = [/\bRanked (first|last)\b/i, /\branked \d/i, /\bplace decided by\b/i, /\bRank correlation\b/i].filter((re) => re.test(g.text));
            expect(!ranked.length, `a ranking is still shown: ${ranked.map((re) => re.source).join('; ')}`);
            expect(!g.coreCols.length, `the scores table has Core intent columns: ${g.coreCols.join(', ')}`);
            expect(g.text.includes('Core intent is scored inside whole sessions; one-turn tests show its faults only.'), 'no line saying where Core intent is scored');
            await load(page, `${odd}#judging`);
            const one = await page.evaluate(() => {
                const row = [...document.querySelectorAll<HTMLElement>('#tab-judging .fail-item')].find((r) => /scored 1/.test(r.querySelector('.where')?.textContent ?? ''));
                return { row: !!row, quote: row?.querySelector('.quote')?.textContent ?? '', note: row?.querySelector('.note')?.textContent ?? '' };
            });
            expect(one.row, 'a Core intent 1 is not listed on the judging tab');
            expect(one.quote.includes('Notice your breath now.') && one.note.includes('Steers to the breath'), `the 1 lacks its reply or note: ${JSON.stringify(one)}`);
            await load(page, `${odd}#overview`);
            expect((await page.locator('#tab-overview .findings li:has-text("Scores 1 on a Core intent item")').count()) === 1, 'no finding for the Core intent 1');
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
