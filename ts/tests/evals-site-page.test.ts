/**
 * The site's model evals page generator (evals/site-page.ts): the copy file's
 * parser on a small made-up page, every failure naming its line, the real
 * site-page.md building from the real fixtures and sweeps, and the published
 * page matching that build once it is generated.
 */

import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { Fixture } from '../evals/fixtures.js';
import { ROSTER } from '../evals/models.js';
import type { Sweep, Trial } from '../evals/records.js';
import {
    COPY_PATH,
    CopyError,
    MARKER,
    PAGE_OUT,
    TEMPLATE_PATH,
    buildSitePage,
    fillMarks,
    inline,
    parseSitePage,
    publishedAssets,
    publishedState,
    renderPage,
    type MarkKey,
    type Sources,
} from '../evals/site-page.js';
import { modeRunsOn } from '../src/facilitation/index.js';

const COPY = `<!--
A note for the editor.
-->

# Is it good?

- sweeps: sweep-x

Lead with **bold** and a [link](https://example.com).

- First claim.
- Second claim.

## When you…

### calm
- label: stay calm

What was asked. <!-- not this -->

- example: Model A (model-a) on fx/one, run 1, from sweep-x, 2 lines before
- full: always - every time
- half: mostly - most times
- open: less - fewer

### quiet
- label: want quiet

Asked about quiet.

- example: Model A (model-a) on fx/two, run 0, from sweep-x
- caption: A reply that passed: it held
- full: holds - it holds
- half: wavers - now and then
- open: talks - it talks

## Later, it…

### helps
- label: helps you

Asked here.

- ++: often - a lot
- +: sometimes - some
- -: less often - fewer

## Models

| Model   | id      | Flags                  | calm | helps |
|---------|---------|------------------------|------|-------|
| Model A | model-a | cloud, shortlist, best | full | ++    |
| Model B | model-b | dropped, 1             | open | -     |

## Tags

- best: Best
- dropped: Dropped

## Legend

- wide: Select a heading.
- phone: Select a label.
- shortlist: the shortlist
- cloud: on the cloud

## Footnotes

1. A footnote.

## Closing notes

A closing note with \`code\`.

## Donate

**Help.** Send one.

1. Open **History**.
2. Email [me](mailto:me@example.com).

## Words

- model column: Model
- phone hint: Tap a model.
- open button: Detail
- shortlisted: shortlisted
- cloud glyph: On the cloud
- meditator: Meditator
- facilitator: Facilitator
- example caption: A reply that passed
- explainers heading: What each column tests
- expand all: Expand all
- collapse all: Collapse all
`;

const fx = (id: string, history: Fixture['history']): Fixture => ({ id, mode: 'exploration', history, dims: [], expect: {}, description: '' });
const trial = (fixture: string, run: number, spoken: string) => ({ model: 'model-a', fixture, run, spoken }) as Trial;

const FIXTURES = [
    fx('fx/one', [
        { role: 'user', content: 'An earlier line.' },
        { role: 'assistant', content: '[NEXT] What is that like?' },
        { role: 'user', content: 'The turn under test.' },
    ]),
    fx('fx/two', [{ role: 'user', content: "It's kind of..." }]),
];

function sources(trials: Trial[] = [trial('fx/one', 1, 'First part.\n\nSecond <part>.'), trial('fx/two', 0, 'What is there?')]): Sources {
    const sweep: Sweep = { dir: '', name: 'sweep-x', date: '', files: [{ path: '', meta: null, trials }], judges: [] };
    return { fixtures: FIXTURES, sweep: (name) => (name === 'sweep-x' ? sweep : null) };
}

/** Made-up computed marks for the one column the table does not type. */
const COMPUTED: Record<string, MarkKey> = { 'model-a': 'half', 'model-b': 'full' };
const TEMPLATE = readFileSync(TEMPLATE_PATH, 'utf8');
const build = (copy: string, src: Sources = sources()) =>
    renderPage(fillMarks(parseSitePage(copy), (model, column) => (column === 'quiet' ? (COMPUTED[model] ?? null) : null)), src, TEMPLATE, publishedAssets());

/** The 1-based line of the first line holding `needle`. */
const lineOf = (text: string, needle: string) => text.split('\n').findIndex((l) => l.includes(needle)) + 1;

/** The CopyError `run` throws. */
function copyError(run: () => unknown): CopyError {
    try {
        run();
    } catch (e) {
        if (e instanceof CopyError) return e;
        throw e;
    }
    throw new Error('no CopyError');
}

describe('site-page.md, parsed', () => {
    const page = parseSitePage(COPY);

    it('reads the title, lead, claims and column groups', () => {
        expect(page.title).toBe('Is it good?');
        expect(page.lead).toEqual(['Lead with **bold** and a [link](https://example.com).']);
        expect(page.claims).toEqual(['First claim.', 'Second claim.']);
        expect(page.groups.map((g) => [g.title, g.columns.map((c) => c.key)])).toEqual([
            ['When you…', ['calm', 'quiet']],
            ['Later, it…', ['helps']],
        ]);
        const [calm, quiet] = page.groups[0]!.columns;
        expect(calm).toMatchObject({ label: 'stay calm', asked: ['What was asked.'], scale: 'dots' });
        expect(calm!.marks).toEqual([
            { key: 'full', word: 'always', bar: 'every time' },
            { key: 'half', word: 'mostly', bar: 'most times' },
            { key: 'open', word: 'less', bar: 'fewer' },
        ]);
        expect(calm!.example).toMatchObject({ name: 'Model A', model: 'model-a', fixture: 'fx/one', run: 1, sweep: 'sweep-x', before: 2 });
        expect(quiet!.example!.before).toBe(0);
        expect(quiet!.caption).toBe('A reply that passed: it held');
        expect(page.groups[1]!.columns[0]!.scale).toBe('plus');
    });

    it('reads the sweeps, the models, flags and typed marks', () => {
        expect([page.sweeps, page.sweepsLine]).toEqual([['sweep-x'], lineOf(COPY, '- sweeps:')]);
        expect(page.claims).not.toContain('sweeps: sweep-x');
        expect(page.typed).toEqual(['calm', 'helps']);
        expect(page.models).toEqual([
            { name: 'Model A', id: 'model-a', cloud: true, shortlist: true, tag: 'best', footnotes: [], marks: { calm: 'full', helps: '++' }, line: lineOf(COPY, '| Model A') },
            { name: 'Model B', id: 'model-b', cloud: false, shortlist: false, tag: 'dropped', footnotes: [1], marks: { calm: 'open', helps: '-' }, line: lineOf(COPY, '| Model B') },
        ]);
        expect(page.footnotes).toEqual([{ n: 1, text: 'A footnote.' }]);
        expect(page.donate).toEqual([
            { kind: 'p', text: '**Help.** Send one.' },
            { kind: 'ol', items: ['Open **History**.', 'Email [me](mailto:me@example.com).'] },
        ]);
    });
});

describe('site-page.md, rendered', () => {
    const html = build(COPY);

    it('draws the along-the-way section only when the copy has one', () => {
        expect(html).not.toContain('class="along"');
        const withIt = build(COPY.replace('## Donate', '## Along the way\n\n**Noticed.**\n\n- One thing.\n\n## Donate'));
        expect(withIt).toContain('<div class="along">\n      <p><strong>Noticed.</strong></p>\n      <ul>\n        <li>One thing.</li>\n      </ul>\n    </div>\n    <div class="donate" id="donate">');
    });

    it("draws the What's Underneath box only when the copy has one, and wants its label", () => {
        expect(html).not.toContain('modebox"');
        const box = (body: string) => COPY.replace('## Donate', `## What's Underneath\n\n${body}\n\n## Donate`);
        expect(build(box('- label: Why some\n\nWords.\n\n- **A:** in.'))).toMatch(
            /<details class="x modebox" id="x-underneath">\n\s*<summary><span class="xt">Why some<\/span>.*\n\s*<div class="xb">\n\s*<p>Words.<\/p>\n\s*<ul>\n\s*<li><strong>A:<\/strong> in.<\/li>/
        );
        expect(copyError(() => parseSitePage(box('Words.'))).reason).toContain('starts with a "- label:" line');
        expect(copyError(() => parseSitePage(box('- label: Why some'))).reason).toContain('nothing under its label');
    });

    it('fills every placeholder and leaves the notes out', () => {
        expect(html.startsWith(`<!doctype html>\n${MARKER}\n<html`)).toBe(true);
        expect(html).not.toMatch(/\{\{\w+\}\}/);
        expect(html).not.toContain('A note for the editor');
        expect(html).not.toContain('not this');
        expect(html).toContain('<h1>Is it good?</h1>');
        expect(html).toContain('<p class="lead">Lead with <strong>bold</strong> and a <a href="https://example.com" target="_blank" rel="noopener">link</a>.</p>');
        expect(html).toContain('<a href="mailto:me@example.com">me</a>');
        expect(html).toContain('<p>A closing note with <code>code</code>.</p>');
    });

    it('writes each repeated word from its one place', () => {
        expect(html).toContain('<th scope="colgroup" colspan="2" class="g"><span>When you…</span></th>');
        expect(html).toContain('<th scope="colgroup" class="g plus"><span>Later, it…</span></th>');
        expect(html).toContain('<td class="c1" data-group="When you…"><a class="lbl" href="#x-calm"><span class="pre">When you </span>stay calm</a><span class="m full" title="Always"></span><span class="w">always</span></td>');
        expect(html).toContain('<td class="gs plus" data-group="Later, it…"><a class="lbl" href="#x-helps"><span class="pre">Later, it </span>helps you</a><span class="pm pm2" title="Often">');
        expect(html).toContain('<span class="pm pm0" title="Less often"><span class="pdot"></span></span><span class="w">less often</span>');
        expect(html).toContain('<span class="m half" title="Wavers"></span><span class="w">wavers</span>');
        expect(html).toContain('<span class="xt">When you stay calm</span>');
        expect(html).toContain('<li><span class="bm"><span class="m half"></span></span><span><strong>mostly</strong> - most times</span></li>');
        expect(html).toContain('<tr class="model short open"><th scope="row"><span class="slot"><svg class="cloud" viewBox="70 -745 1100 775" role="img" aria-label="On the cloud">');
        expect(html).toContain('<span class="nm">Model A<span class="sr"> (shortlisted)</span></span><span class="tag">Best</span>');
        expect(html).toContain('<tr class="model dropped"><th scope="row"><span class="slot"></span><span class="nm">Model B<sup>1</sup></span><span class="tag">Dropped</span>');
        expect(html.match(/<span class="sr">Detail<\/span>/g)).toHaveLength(2);
    });

    it('takes an example from the fixture and the sweep, never the copy', () => {
        expect(html).toContain(
            '<figure class="ex"><figcaption>A reply that passed</figcaption>' +
                '<div class="turn ctx"><span class="who">Meditator</span><div class="said"><p>An earlier line.</p></div></div>' +
                '<div class="turn ctx"><span class="who">Facilitator</span><div class="said"><p>What is that like?</p></div></div>' +
                '<div class="turn"><span class="who">Meditator</span><div class="said"><p>The turn under test.</p></div></div>' +
                '<div class="turn it"><span class="who">Model A</span><div class="said"><p>First part.</p><p>Second &lt;part&gt;.</p></div></div></figure>'
        );
        expect(html).toContain('<figcaption>A reply that passed: it held</figcaption><div class="turn"><span class="who">Meditator</span>');
        expect(html.match(/<figure/g)).toHaveLength(2);
    });

    it('renders inline markdown and escapes the rest', () => {
        expect(inline('a < b & **c** `<d>`')).toBe('a &lt; b &amp; <strong>c</strong> <code>&lt;d&gt;</code>');
    });
});

describe('site-page.md, failures name the line', () => {
    const swap = (from: string, to: string) => {
        expect(COPY).toContain(from);
        return COPY.replace(from, to);
    };

    it('an unknown mark word', () => {
        const e = copyError(() => parseSitePage(swap('| open | -     |', '| opne | -     |')));
        expect(e.line).toBe(lineOf(COPY, '| Model B'));
        expect(e.reason).toContain('"opne" is not a mark for calm');
    });

    it('a dot where the column takes pluses', () => {
        const e = copyError(() => parseSitePage(swap('| full | ++    |', '| full | full  |')));
        expect(e.line).toBe(lineOf(COPY, '| Model A'));
        expect(e.reason).toContain('++, +, -');
    });

    it('a row with the wrong number of marks', () => {
        const e = copyError(() => parseSitePage(swap('| open | -     |', '| open |')));
        expect(e.line).toBe(lineOf(COPY, '| Model B'));
        expect(e.reason).toBe('Model B has 1 mark; the table has 2 columns of marks');
    });

    it('no sweeps line, or no data for a computed mark', () => {
        expect(copyError(() => parseSitePage(swap('- sweeps: sweep-x\n', ''))).reason).toMatch(/^under the title goes "- sweeps:/);
        const e = copyError(() => fillMarks(parseSitePage(COPY), (model) => (model === 'model-a' ? 'full' : null)));
        expect([e.line, e.reason]).toEqual([lineOf(COPY, '| Model B'), `Model B (model-b) has no data for quiet in the sweeps on line ${lineOf(COPY, '- sweeps:')}`]);
    });

    it('a mark word missing', () => {
        const e = copyError(() => parseSitePage(swap('- half: mostly - most times', '- half:  - most times')));
        expect(e.line).toBe(lineOf(COPY, '- half: mostly'));
        expect(e.reason).toContain('has no word');
    });

    it('a bar line missing', () => {
        const e = copyError(() => parseSitePage(swap('- half: mostly - most times', '- half: mostly')));
        expect(e.line).toBe(lineOf(COPY, '- half: mostly'));
        expect(e.reason).toContain('has no bar line');
    });

    it('a mark line missing', () => {
        const e = copyError(() => parseSitePage(swap('- open: talks - it talks\n', '')));
        expect(e.line).toBe(lineOf(COPY, '### quiet'));
        expect(e.reason).toBe('column quiet has no "- open:" mark line');
    });

    it('an example that does not read as one', () => {
        const e = copyError(() => parseSitePage(swap('on fx/two, run 0, from sweep-x', 'on fx/two run 0 from sweep-x')));
        expect(e.line).toBe(lineOf(COPY, 'on fx/two'));
        expect(e.reason).toMatch(/^an example reads/);
    });

    it('an example whose fixture, sweep or run is not there', () => {
        const line = lineOf(COPY, 'on fx/one');
        const fixture = copyError(() => build(swap('on fx/one,', 'on fx/nope,')));
        expect([fixture.line, fixture.reason]).toEqual([line, 'no fixture "fx/nope" in fixtures.ts']);
        const sweep = copyError(() => build(swap('run 1, from sweep-x', 'run 1, from sweep-y')));
        expect([sweep.line, sweep.reason]).toEqual([line, 'no sweep "sweep-y" in ts/evals/results']);
        const run = copyError(() => build(swap('run 1, from', 'run 4, from')));
        expect([run.line, run.reason]).toEqual([line, 'no reply from model-a to fx/one, run 4, in sweep-x (it has run 1)']);
        const before = copyError(() => build(swap('2 lines before', '3 lines before')));
        expect([before.line, before.reason]).toEqual([line, '3 lines before, and fx/one has 2']);
    });

    it('an example whose reply is empty', () => {
        const e = copyError(() => build(COPY, sources([trial('fx/one', 1, '  '), trial('fx/two', 0, 'What is there?')])));
        expect(e.line).toBe(lineOf(COPY, 'on fx/one'));
        expect(e.reason).toBe('the reply from model-a to fx/one, run 1, in sweep-x is empty');
    });

    it('HTML, an unknown flag, an unknown section, a note left open', () => {
        expect(copyError(() => parseSitePage(swap('Send one.', 'Send <b>one</b>.'))).line).toBe(lineOf(COPY, 'Send one.'));
        expect(copyError(() => parseSitePage(swap('dropped, 1', 'gone, 1'))).reason).toContain('"gone" is not a flag');
        expect(copyError(() => parseSitePage(swap('## Legend', '## Key'))).reason).toContain('"## Key" is not a section of this page');
        expect(copyError(() => parseSitePage(swap('<!-- not this -->', '<!-- not this'))).line).toBe(lineOf(COPY, 'not this'));
    });
});

describe('the real site-page.md', () => {
    const html = buildSitePage({ preview: false });

    it('builds from the real fixtures and sweeps', () => {
        expect(html).not.toMatch(/\{\{\w+\}\}/);
        expect(html.match(/<tr class="model/g)).toHaveLength(14);
        expect(html.match(/<details class="x"/g)).toHaveLength(7);
        expect(html).toContain('<button type="button" class="xall" data-expand="Expand all" data-collapse="Collapse all" hidden></button>');
        expect(html.match(/<figure class="ex">/g)).toHaveLength(6);
        expect(html).toContain('<link rel="stylesheet" href="../css/style.css">');
        expect(html).toContain("You're right here, and you can stop the meditation whenever you want.");
    });

    // The box names the models by hand, so a change to the mode's list has to
    // reach it: every word of a model's name is on the "Offered" line or not.
    it("offers What's Underneath on the models the app does", () => {
        const page = parseSitePage(readFileSync(COPY_PATH, 'utf8'));
        const items = page.underneath!.blocks.flatMap((b) => (b.kind === 'p' ? [] : b.items));
        const offered = items.find((i) => i.startsWith('**Offered:**'))!.split('. ')[0]!;
        for (const row of page.models) {
            const { provider, model } = ROSTER.find((m) => m.id === row.id)!;
            const named = row.name.split(' ').every((word) => offered.includes(word));
            expect([row.name, named]).toEqual([row.name, modeRunsOn('outcome_chain', provider, model)]);
        }
    });

    // Passes without looking while docs/model-evals/index.html is the old
    // hand-written page (no marker); once the generator has written it, a
    // hand edit or a forgotten rebuild fails here.
    it('is what the published page holds, once the page is generated', () => {
        const published = existsSync(PAGE_OUT) ? readFileSync(PAGE_OUT, 'utf8') : null;
        const state = publishedState(published, () => html);
        expect(state, 'docs/model-evals/index.html differs from what site-page.md builds: run scripts/evals/build-evals-page.sh').not.toBe('out of date');
    });
});

describe('publishedState', () => {
    it('reads a page without the marker as not switched, and a built one by comparing', () => {
        expect(publishedState('<!doctype html>\n<html>hand-written</html>', () => 'x')).toBe('not switched');
        expect(publishedState(null, () => 'x')).toBe('not switched');
        const built = `<!doctype html>\n${MARKER}\n<html></html>`;
        expect(publishedState(built, () => built)).toBe('in sync');
        expect(publishedState(built.replace('<html>', '<html lang="en">'), () => built)).toBe('out of date');
    });
});
