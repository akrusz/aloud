/**
 * The site's model evals page, docs/model-evals/index.html, built from
 * site-page.md (every word and example on it, the sweeps its marks come
 * from, and the one column of typed marks), site-marks.ts (the other marks)
 * and site-page.template.html (the page's shell and CSS). Alex edits the
 * markdown. scripts/evals/build-evals-page.sh -h lists the modes.
 *
 * An example is a reference, never pasted text: the meditator's lines come
 * from fixtures.ts and the reply's spoken text from the named sweep under
 * results/. Nothing else is read, so no real session can reach the page.
 *
 * Anything in the markdown that does not fit stops the build with its line
 * number (CopyError). Notes in `<!-- -->` are blanked first, their newlines
 * kept, so the numbers are the file's own.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseTurnSignals } from '../src/facilitation/index.js';
import { FIXTURES, type Fixture } from './fixtures.js';
import { readSweep, type Sweep } from './records.js';
import { RULES, markData, type Computed, type MarkData } from './site-marks.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../..');
export const COPY_PATH = join(HERE, 'site-page.md');
export const TEMPLATE_PATH = join(HERE, 'site-page.template.html');
export const RESULTS_DIR = join(HERE, 'results');
export const PAGE_OUT = join(REPO, 'docs/model-evals/index.html');
export const PREVIEW_OUT = join(REPO, '.probe-data/evals-page-preview/index.html');

// --- The copy file, as data ------------------------------------------------

export const DOT_MARKS = ['full', 'half', 'open'] as const;
export const PLUS_MARKS = ['++', '+', '-'] as const;
export type MarkKey = (typeof DOT_MARKS)[number] | (typeof PLUS_MARKS)[number];

export interface ExampleRef {
    /** The model's name on the page. */
    name: string;
    /** Roster id (models.ts), as the sweep files it. */
    model: string;
    fixture: string;
    /** As in the sweep's file, from 0. */
    run: number;
    sweep: string;
    /** Earlier lines of the fixture shown above the turn. */
    before: number;
    line: number;
}

export interface Column {
    key: string;
    label: string;
    /** "What was asked", one entry per paragraph. */
    asked: string[];
    scale: 'dots' | 'plus';
    /** In the order the scale lists them, best first. */
    marks: Array<{ key: MarkKey; word: string; bar: string }>;
    example?: ExampleRef;
    caption?: string;
    line: number;
}

export interface Group {
    /** "When you…", as the page shows it over its columns. */
    title: string;
    columns: Column[];
}

export interface ModelRow {
    name: string;
    /** Roster id (models.ts). */
    id: string;
    cloud: boolean;
    shortlist: boolean;
    /** A key of SitePage.tags. */
    tag?: string;
    footnotes: number[];
    /** By column key: the typed ones from the table, the rest filled by fillMarks. */
    marks: Partial<Record<string, MarkKey>>;
    line: number;
}

export type Block = { kind: 'p'; text: string } | { kind: 'ol' | 'ul'; items: string[] };

export const LEGEND_KEYS = ['wide', 'phone', 'shortlist', 'cloud'] as const;
export const WORD_KEYS = [
    'model column',
    'phone hint',
    'open button',
    'shortlisted',
    'cloud glyph',
    'meditator',
    'facilitator',
    'example caption',
    'explainers heading',
    'expand all',
    'collapse all',
] as const;

export interface SitePage {
    title: string;
    /** The sweeps under results/ the computed marks come from. */
    sweeps: string[];
    sweepsLine: number;
    lead: string[];
    claims: string[];
    groups: Group[];
    models: ModelRow[];
    /** The columns whose marks the models table types. */
    typed: string[];
    tags: Record<string, string>;
    legend: Record<(typeof LEGEND_KEYS)[number], string>;
    footnotes: Array<{ n: number; text: string }>;
    closingNotes: string[];
    /** Optional: the box on What's Underneath, the mode that runs only on some
     *  models (ModeSpec.passingModels). Null when the section is absent. */
    underneath: { label: string; blocks: Block[] } | null;
    /** Optional: things noticed while testing. Empty when the section is absent. */
    alongTheWay: Block[];
    donate: Block[];
    words: Record<(typeof WORD_KEYS)[number], string>;
}

export class CopyError extends Error {
    constructor(
        readonly line: number | null,
        readonly reason: string
    ) {
        super(line === null ? reason : `line ${line}: ${reason}`);
    }
}

function fail(line: number | null, reason: string): never {
    throw new CopyError(line, reason);
}

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;

/** The markdown with every `<!-- -->` note blanked, its newlines kept. */
export function blankNotes(md: string): string {
    const out = md.replace(/\r\n/g, '\n').replace(/[ \t]*<!--[\s\S]*?-->/g, (note) => note.replace(/[^\n]/g, ''));
    const open = out.indexOf('<!--');
    if (open >= 0) fail(lineOf(out, open), 'a "<!--" with no "-->" to close it');
    return out;
}

interface Line {
    n: number;
    text: string;
}

interface Section {
    level: number;
    title: string;
    line: number;
    body: Line[];
}

type ParsedBlock =
    | { kind: 'p'; text: string; line: number }
    | { kind: 'ul' | 'ol'; items: Array<{ text: string; line: number; n: number }>; line: number }
    | { kind: 'table'; rows: Array<{ cells: string[]; line: number }>; line: number };

function splitSections(md: string): { before: Line[]; sections: Section[] } {
    const before: Line[] = [];
    const sections: Section[] = [];
    md.split('\n').forEach((text, i) => {
        const n = i + 1;
        const head = /^(#+)\s+(.+?)\s*#*\s*$/.exec(text);
        if (head) {
            const level = (head[1] as string).length;
            if (level > 3) fail(n, 'headings go no deeper than ###');
            sections.push({ level, title: head[2] as string, line: n, body: [] });
        } else {
            (sections[sections.length - 1]?.body ?? before).push({ n, text });
        }
    });
    return { before, sections };
}

function blocksOf(body: Line[]): ParsedBlock[] {
    const out: ParsedBlock[] = [];
    let cur: ParsedBlock | null = null;
    for (const { n, text } of body) {
        if (!text.trim()) {
            cur = null;
            continue;
        }
        if (/<[A-Za-z/!]/.test(text)) fail(n, 'no HTML here: write **bold**, [a link](https://...) or `code`');
        const ul = /^[-*]\s+(.*)$/.exec(text);
        const ol = /^(\d+)\.\s+(.*)$/.exec(text);
        if (/^\s*\|/.test(text)) {
            const cells = text.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
            if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
            if (cur?.kind !== 'table') out.push((cur = { kind: 'table', rows: [], line: n }));
            cur.rows.push({ cells, line: n });
        } else if (ul) {
            if (cur?.kind !== 'ul') out.push((cur = { kind: 'ul', items: [], line: n }));
            cur.items.push({ text: (ul[1] as string).trim(), line: n, n: 0 });
        } else if (ol) {
            if (cur?.kind !== 'ol') out.push((cur = { kind: 'ol', items: [], line: n }));
            cur.items.push({ text: (ol[2] as string).trim(), line: n, n: Number(ol[1]) });
        } else if (cur?.kind === 'ul' || cur?.kind === 'ol') {
            const last = cur.items[cur.items.length - 1]!;
            last.text = `${last.text} ${text.trim()}`;
        } else if (cur?.kind === 'p') {
            cur.text = `${cur.text} ${text.trim()}`;
        } else if (cur?.kind === 'table') {
            fail(n, 'a table row starts with |');
        } else {
            out.push((cur = { kind: 'p', text: text.trim(), line: n }));
        }
    }
    return out;
}

/** "- key: value" lines, keys lowercased; anything else under the heading fails. */
function keyed(section: Section, known: readonly string[]): Map<string, { value: string; line: number }> {
    const out = new Map<string, { value: string; line: number }>();
    for (const b of blocksOf(section.body)) {
        if (b.kind !== 'ul') fail(b.line, `## ${section.title} takes only "- key: value" lines`);
        for (const item of b.items) {
            const m = /^([^:]+?):\s*(.*)$/.exec(item.text);
            const key = m?.[1]?.trim().toLowerCase();
            if (!m || !key) fail(item.line, `a "- key: value" line, as in "- ${known[0]}: ..."`);
            if (!known.includes(key)) fail(item.line, `"${key}" is not one of ${known.join(', ')}`);
            if (out.has(key)) fail(item.line, `"${key}" is given twice`);
            const value = (m[2] as string).trim();
            if (!value) fail(item.line, `"${key}" has nothing after it`);
            out.set(key, { value, line: item.line });
        }
    }
    return out;
}

function required<K extends string>(section: Section, keys: readonly K[]): Record<K, string> {
    const got = keyed(section, keys);
    const out = {} as Record<K, string>;
    for (const k of keys) {
        const v = got.get(k);
        if (!v) fail(section.line, `## ${section.title} has no "- ${k}:" line`);
        out[k] = v.value;
    }
    return out;
}

const EXAMPLE_SHAPE = 'Claude Opus 5.5 (opus-5.5) on stepping-out/unreal, run 0, from 2026-12-09-release, 2 lines before';

function parseExample(value: string, line: number): ExampleRef {
    const m = /^(.+?)\s+\(([^()\s]+)\)\s+on\s+(\S+),\s*run\s+(\d+),\s*from\s+([^,\s]+)(?:,\s*(\d+)\s+lines?\s+before)?\s*$/i.exec(value);
    if (!m) fail(line, `an example reads "${EXAMPLE_SHAPE}" (the last part can be left off)`);
    return {
        name: m[1] as string,
        model: m[2] as string,
        fixture: m[3] as string,
        run: Number(m[4]),
        sweep: m[5] as string,
        before: m[6] === undefined ? 0 : Number(m[6]),
        line,
    };
}

const COLUMN_KEYS = ['label', 'example', 'caption', ...DOT_MARKS, ...PLUS_MARKS];

function parseColumn(sec: Section): Column {
    const key = sec.title;
    if (!/^[a-z0-9-]+$/.test(key)) {
        fail(sec.line, `a column's heading is its short key, the one the models table uses: lowercase letters, digits and -, not "${key}"`);
    }
    const asked: string[] = [];
    const fields = new Map<string, { value: string; line: number }>();
    for (const b of blocksOf(sec.body)) {
        if (b.kind === 'p') asked.push(b.text);
        else if (b.kind === 'ul') {
            for (const item of b.items) {
                const m = /^([^:]+?):\s*(.*)$/.exec(item.text);
                const k = m?.[1]?.trim().toLowerCase() ?? '';
                if (!m || !COLUMN_KEYS.includes(k)) {
                    fail(item.line, `a column's lines are ${COLUMN_KEYS.map((c) => `"${c}:"`).join(', ')}`);
                }
                if (fields.has(k)) fail(item.line, `"${k}" is given twice in column ${key}`);
                fields.set(k, { value: (m[2] as string).trim(), line: item.line });
            }
        } else fail(b.line, `column ${key} takes "- key: value" lines and paragraphs`);
    }
    const label = fields.get('label')?.value;
    if (!label) fail(sec.line, `column ${key} has no "- label:" line`);
    const dots = DOT_MARKS.some((k) => fields.has(k));
    const plus = PLUS_MARKS.some((k) => fields.has(k));
    if (dots && plus) fail(sec.line, `column ${key} mixes dots (full, half, open) and pluses (++, +, -)`);
    if (!dots && !plus) fail(sec.line, `column ${key} has no mark lines (full, half, open; or ++, +, -)`);
    const scale = dots ? 'dots' : 'plus';
    const marks = (dots ? DOT_MARKS : PLUS_MARKS).map((mk) => {
        const f = fields.get(mk);
        if (!f) fail(sec.line, `column ${key} has no "- ${mk}:" mark line`);
        const cut = /^(.*?)(?:^|\s)-\s(.*)$/.exec(f.value);
        const word = (cut ? (cut[1] as string) : f.value).trim();
        const bar = (cut?.[2] ?? '').trim();
        if (!word) fail(f.line, `the ${mk} mark has no word: "- ${mk}: word - bar"`);
        if (!bar) fail(f.line, `the ${mk} mark has no bar line: "- ${mk}: ${word} - what it stands for"`);
        return { key: mk, word, bar };
    });
    const ex = fields.get('example');
    const caption = fields.get('caption')?.value;
    return {
        key,
        label,
        asked,
        scale,
        marks,
        ...(ex && { example: parseExample(ex.value, ex.line) }),
        ...(caption && { caption }),
        line: sec.line,
    };
}

function parseModels(sec: Section, groups: Group[], tags: Record<string, string>, footnotes: Set<number>): { models: ModelRow[]; typed: string[] } {
    const blocks = blocksOf(sec.body);
    const table = blocks.find((b) => b.kind === 'table');
    const stray = blocks.find((b) => b.kind !== 'table');
    if (stray) fail(stray.line, '## Models takes only its table');
    if (!table || table.kind !== 'table') fail(sec.line, '## Models has no table');
    const columns = groups.flatMap((g) => g.columns);
    const [head, ...rows] = table.rows;
    const [model, id, flagsHead, ...typed] = head?.cells ?? [];
    const order = columns.map((c) => c.key);
    const inOrder = typed.every((k, i) => order.includes(k) && (i === 0 || order.indexOf(k) > order.indexOf(typed[i - 1] as string)));
    if ([model, id, flagsHead].join('|').toLowerCase() !== 'model|id|flags' || !inOrder) {
        fail(table.line, `the models table's heading row is | Model | id | Flags |, then the keys of the columns whose marks it types, in the order they are written above`);
    }
    if (!rows.length) fail(table.line, 'the models table has no models');
    const flagHelp = `cloud, shortlist, one tag (${Object.keys(tags).join(', ') || 'none in ## Tags'}) or a footnote number`;
    const ids = new Set<string>();
    const models = rows.map(({ cells, line }) => {
        const [name = '', id = '', flags = '', ...marks] = cells;
        if (!name) fail(line, 'a model row with no name');
        if (!/^[\w.+-]+$/.test(id)) fail(line, `${name} has no roster id (models.ts), as in opus-5.5`);
        if (ids.has(id)) fail(line, `a second row for ${id}`);
        ids.add(id);
        if (marks.length !== typed.length) {
            fail(line, `${name} has ${marks.length} mark${marks.length === 1 ? '' : 's'}; the table has ${typed.length} column${typed.length === 1 ? '' : 's'} of marks`);
        }
        const row: ModelRow = { name, id, cloud: false, shortlist: false, footnotes: [], marks: {}, line };
        for (const flag of flags.split(',').map((f) => f.trim()).filter(Boolean)) {
            const f = flag.toLowerCase();
            if (f === 'cloud') row.cloud = true;
            else if (f === 'shortlist') row.shortlist = true;
            else if (/^\d+$/.test(f)) {
                if (!footnotes.has(Number(f))) fail(line, `${name} names footnote ${f}, which ## Footnotes does not have`);
                row.footnotes.push(Number(f));
            } else if (f in tags) {
                if (row.tag) fail(line, `${name} has two tags, ${row.tag} and ${f}`);
                row.tag = f;
            } else fail(line, `"${flag}" is not a flag: ${flagHelp}`);
        }
        marks.forEach((m, i) => {
            const col = columns.find((c) => c.key === typed[i]) as Column;
            const allowed: readonly string[] = col.scale === 'dots' ? DOT_MARKS : PLUS_MARKS;
            if (!allowed.includes(m)) fail(line, `"${m}" is not a mark for ${col.key} (${name}): ${allowed.join(', ')}`);
            row.marks[col.key] = m as MarkKey;
        });
        return row;
    });
    return { models, typed };
}

function paragraphs(sec: Section): string[] {
    return blocksOf(sec.body).map((b) => (b.kind === 'p' ? b.text : fail(b.line, `## ${sec.title} takes paragraphs only`)));
}

const SECTIONS = ['models', 'tags', 'legend', 'footnotes', 'closing notes', "what's underneath", 'along the way', 'donate', 'words'] as const;

export function parseSitePage(file: string): SitePage {
    const { before, sections } = splitSections(blankNotes(file));
    const stray = before.find((l) => l.text.trim());
    if (stray) fail(stray.n, 'the file starts with "# " and the page title');
    const [top, ...rest] = sections;
    if (!top || top.level !== 1) fail(top?.line ?? 1, 'the file starts with "# " and the page title');

    const lead: string[] = [];
    const claims: string[] = [];
    let sweeps: { names: string[]; line: number } | null = null;
    for (const b of blocksOf(top.body)) {
        if (b.kind === 'p') lead.push(b.text);
        else if (b.kind === 'ul') {
            for (const item of b.items) {
                const m = /^sweeps:\s*(.*)$/i.exec(item.text);
                if (!m) claims.push(item.text);
                else if (sweeps) fail(item.line, 'a second "- sweeps:" line');
                else sweeps = { names: (m[1] as string).split(',').map((x) => x.trim()).filter(Boolean), line: item.line };
            }
        } else fail(b.line, 'under the title go the sweeps line, the lead and the claims list');
    }
    if (!sweeps?.names.length) fail(sweeps?.line ?? top.line, 'under the title goes "- sweeps: name, name", the sweeps under ts/evals/results the marks are computed from');

    const named = new Map<string, Section>();
    const groups: Group[] = [];
    for (let i = 0; i < rest.length; i++) {
        const sec = rest[i] as Section;
        if (sec.level === 1) fail(sec.line, 'only the page title takes "# "');
        if (sec.level === 3) fail(sec.line, 'a ### column goes under a ## group heading');
        const columns: Section[] = [];
        while (rest[i + 1]?.level === 3) columns.push(rest[++i] as Section);
        const name = sec.title.toLowerCase();
        if (columns.length) {
            if ((SECTIONS as readonly string[]).includes(name)) fail(sec.line, `## ${sec.title} takes no ### columns`);
            const text = sec.body.find((l) => l.text.trim());
            if (text) fail(text.n, `words under a group heading go in its ### columns`);
            groups.push({ title: sec.title, columns: columns.map(parseColumn) });
        } else if ((SECTIONS as readonly string[]).includes(name)) {
            if (named.has(name)) fail(sec.line, `a second ## ${sec.title}`);
            named.set(name, sec);
        } else {
            fail(sec.line, `"## ${sec.title}" is not a section of this page (${SECTIONS.join(', ')}), and a column group needs ### columns under it`);
        }
    }
    if (!groups.length) fail(null, 'no column groups: a ## heading with ### columns under it');
    const keys = new Map<string, number>();
    for (const c of groups.flatMap((g) => g.columns)) {
        if (keys.has(c.key)) fail(c.line, `a second column called ${c.key}`);
        keys.set(c.key, c.line);
    }
    const need = (name: (typeof SECTIONS)[number]): Section => {
        const s = named.get(name);
        if (!s) fail(null, `no "## ${name[0]!.toUpperCase()}${name.slice(1)}" section`);
        return s;
    };

    const tagsSec = named.get('tags');
    const tags: Record<string, string> = {};
    if (tagsSec) {
        for (const b of blocksOf(tagsSec.body)) {
            if (b.kind !== 'ul') fail(b.line, '## Tags takes only "- key: words" lines');
            for (const item of b.items) {
                const m = /^([a-z0-9-]+):\s*(\S.*)$/.exec(item.text);
                if (!m) fail(item.line, 'a tag line reads "- key: the words on the page", the key lowercase');
                if (['cloud', 'shortlist'].includes(m[1] as string)) fail(item.line, `"${m[1]}" is a flag of its own, not a tag`);
                tags[m[1] as string] = (m[2] as string).trim();
            }
        }
    }

    const footSec = named.get('footnotes');
    const footnotes: SitePage['footnotes'] = [];
    if (footSec) {
        for (const b of blocksOf(footSec.body)) {
            if (b.kind !== 'ol') fail(b.line, '## Footnotes takes a numbered list: "1. the note"');
            for (const item of b.items) footnotes.push({ n: item.n, text: item.text });
        }
    }

    const prose = (sec: Section): Block[] =>
        blocksOf(sec.body).map(
            (b): Block =>
                b.kind === 'p'
                    ? { kind: 'p', text: b.text }
                    : b.kind === 'table'
                      ? fail(b.line, `## ${sec.title} takes paragraphs and lists`)
                      : { kind: b.kind, items: b.items.map((i) => i.text) }
        );
    const donate = prose(need('donate'));
    const alongSec = named.get('along the way');
    const boxSec = named.get("what's underneath");
    let underneath: SitePage['underneath'] = null;
    if (boxSec) {
        const [first, ...blocks] = prose(boxSec);
        const label = first?.kind === 'ul' && first.items.length === 1 ? /^label:\s*(\S.*)$/i.exec(first.items[0]!)?.[1] : undefined;
        if (!label) fail(boxSec.line, `## ${boxSec.title} starts with a "- label:" line of its own, the words on the closed box`);
        if (!blocks.length) fail(boxSec.line, `## ${boxSec.title} has nothing under its label`);
        underneath = { label, blocks };
    }

    return {
        title: top.title,
        sweeps: sweeps.names,
        sweepsLine: sweeps.line,
        lead,
        claims,
        groups,
        ...parseModels(need('models'), groups, tags, new Set(footnotes.map((f) => f.n))),
        tags,
        legend: required(need('legend'), LEGEND_KEYS),
        footnotes,
        closingNotes: paragraphs(need('closing notes')),
        underneath,
        alongTheWay: alongSec ? prose(alongSec) : [],
        donate,
        words: required(need('words'), WORD_KEYS),
    };
}

// --- Examples ----------------------------------------------------------------

export interface Sources {
    fixtures: readonly Fixture[];
    /** A sweep under results/, or null when there is no such sweep. */
    sweep(name: string): Sweep | null;
}

export function realSources(resultsDir: string = RESULTS_DIR): Sources {
    const cache = new Map<string, Sweep | null>();
    return {
        fixtures: FIXTURES,
        sweep(name) {
            if (!cache.has(name)) {
                const dir = join(resultsDir, name);
                const ok = /^\w[\w.+-]*$/.test(name) && existsSync(dir) && statSync(dir).isDirectory();
                // readSweep refuses a replayed real session's folder.
                cache.set(name, ok ? readSweep(dir) : null);
            }
            return cache.get(name) ?? null;
        },
    };
}

function sweepAt(sources: Sources, name: string, line: number): Sweep {
    let sweep: Sweep | null;
    try {
        sweep = sources.sweep(name);
    } catch (e) {
        return fail(line, e instanceof Error ? e.message : String(e));
    }
    return sweep ?? fail(line, `no sweep "${name}" in ts/evals/results`);
}

export interface Exchange {
    /** Earlier lines of the fixture, oldest first. */
    context: Array<{ role: 'user' | 'assistant'; text: string }>;
    /** The turn under test, the meditator's. */
    turn: { role: 'user' | 'assistant'; text: string };
    reply: string;
}

export function resolveExample(ref: ExampleRef, sources: Sources): Exchange {
    const fx = sources.fixtures.find((f) => f.id === ref.fixture);
    if (!fx) fail(ref.line, `no fixture "${ref.fixture}" in fixtures.ts`);
    const trials = sweepAt(sources, ref.sweep, ref.line).files.flatMap((f) => f.trials);
    const replies = trials.filter((t) => t.model === ref.model && t.fixture === ref.fixture);
    const trial = replies.find((t) => t.run === ref.run);
    if (!trial) {
        const runs = replies.map((t) => t.run).sort((a, b) => a - b);
        fail(
            ref.line,
            `no reply from ${ref.model} to ${ref.fixture}, run ${ref.run}, in ${ref.sweep}` +
                (runs.length ? ` (it has run ${runs.join(', ')})` : '')
        );
    }
    if (trial.error || !trial.spoken.trim()) {
        fail(ref.line, `the reply from ${ref.model} to ${ref.fixture}, run ${ref.run}, in ${ref.sweep} is empty`);
    }
    const history = fx.history;
    const earlier = history.length - 1;
    if (ref.before > earlier) fail(ref.line, `${ref.before} lines before, and ${ref.fixture} has ${earlier}`);
    const shown = (h: Fixture['history'][number]) => ({
        role: h.role,
        text: h.role === 'assistant' ? parseTurnSignals(h.content).cleanText : h.content,
    });
    return {
        context: history.slice(earlier - ref.before, earlier).map(shown),
        turn: shown(history[earlier] as Fixture['history'][number]),
        reply: trial.spoken,
    };
}

// --- HTML ----------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s: string) => esc(s).replace(/"/g, '&quot;');
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** **bold**, [links](url) and `code`; everything else as text. */
export function inline(md: string): string {
    let out = '';
    let last = 0;
    for (const m of md.matchAll(/`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*/g)) {
        out += esc(md.slice(last, m.index));
        if (m[1] !== undefined) out += `<code>${esc(m[1])}</code>`;
        else if (m[2] !== undefined) {
            const href = m[3] as string;
            const away = /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : '';
            out += `<a href="${attr(href)}"${away}>${inline(m[2])}</a>`;
        } else out += `<strong>${inline(m[4] as string)}</strong>`;
        last = (m.index ?? 0) + m[0].length;
    }
    return out + esc(md.slice(last));
}

/** Spoken or fixture text: a paragraph per blank line. */
const said = (text: string) =>
    text
        .split(/\n\s*\n/)
        .map((p) => p.trim().replace(/\s*\n\s*/g, ' '))
        .filter(Boolean)
        .map((p) => `<p>${esc(p)}</p>`)
        .join('');

const CHEV =
    '<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PLUS = '<svg class="pl" viewBox="0 0 16 16" aria-hidden="true"><use href="#plus"/></svg>';
const CLOUD_VIEW = 'viewBox="70 -745 1100 775"';
const DOT_CLASS: Record<string, string> = { full: 'full', half: 'half', open: 'low' };
const PLUSES: Record<string, number> = { '++': 2, '+': 1, '-': 0 };

function glyph(col: Column, key: MarkKey, title?: string): string {
    const t = title ? ` title="${attr(sentence(title))}"` : '';
    if (col.scale === 'dots') return `<span class="m ${DOT_CLASS[key]}"${t}></span>`;
    const n = PLUSES[key] ?? 0;
    return `<span class="pm pm${n}"${t}>${n ? PLUS.repeat(n) : '<span class="pdot"></span>'}</span>`;
}

const markOf = (col: Column, key: MarkKey) => col.marks.find((m) => m.key === key) as Column['marks'][number];
const anchor = (col: Column) => `x-${col.key}`;
/** "When you…" -> "When you ", to stand before a column's label. */
const prefix = (group: Group) => `${group.title.replace(/(?:…|\.\.\.)\s*$/, '').trimEnd()} `;

interface Placed {
    col: Column;
    group: Group;
    /** Classes the template's CSS keys on: c1 the first column, gs a later
     *  group's first, plus a column of pluses. */
    cls: string;
    first: boolean;
}

function placed(page: SitePage): Placed[] {
    const out: Placed[] = [];
    for (const group of page.groups) {
        group.columns.forEach((col, i) => {
            const cls = [out.length === 0 && 'c1', out.length > 0 && i === 0 && 'gs', col.scale === 'plus' && 'plus'];
            out.push({ col, group, cls: cls.filter(Boolean).join(' '), first: i === 0 });
        });
    }
    return out;
}

function renderTable(page: SitePage): string {
    const cols = placed(page);
    const w = page.words;
    const classAttr = (cls: string) => (cls ? ` class="${cls}"` : '');
    const colgroups = ['<colgroup><col></colgroup>', ...page.groups.map((g) => `<colgroup span="${g.columns.length}"></colgroup>`)];
    const groupHeads = page.groups.map((g) => {
        const span = g.columns.length > 1 ? ` colspan="${g.columns.length}"` : '';
        const plus = g.columns[0]?.scale === 'plus' ? ' plus' : '';
        return `<th scope="colgroup"${span} class="g${plus}"><span>${esc(g.title)}</span></th>`;
    });
    const colHeads = cols.map(
        (p) => `<th scope="col"${classAttr(p.cls)}><a class="ch" href="#${anchor(p.col)}">${esc(p.col.label)}</a></th>`
    );
    const cloud = `<svg class="cloud" ${CLOUD_VIEW} role="img" aria-label="${attr(w['cloud glyph'])}"><use href="#cloud"/></svg>`;
    const rows = page.models.map((m, r) => {
        const open = r === 0;
        const cls = ['model', m.shortlist && 'short', m.tag === 'dropped' && 'dropped', open && 'open'].filter(Boolean).join(' ');
        const sr = m.shortlist ? `<span class="sr"> (${esc(w.shortlisted)})</span>` : '';
        const sup = m.footnotes.length ? `<sup>${m.footnotes.join(', ')}</sup>` : '';
        const tag = m.tag ? `<span class="tag">${esc(page.tags[m.tag] as string)}</span>` : '';
        const button = `<button type="button" class="exp" aria-expanded="${open}"><span class="sr">${esc(w['open button'])}</span>${CHEV}</button>`;
        const head = `<th scope="row"><span class="slot">${m.cloud ? cloud : ''}</span><span class="nm">${esc(m.name)}${sr}${sup}</span>${tag}${button}</th>`;
        const cells = cols.map((p) => {
            const key = m.marks[p.col.key];
            if (!key) throw new Error(`${m.name} has no ${p.col.key} mark: fillMarks first`);
            const word = markOf(p.col, key).word;
            const group = p.first ? ` data-group="${attr(p.group.title)}"` : '';
            const label = `<a class="lbl" href="#${anchor(p.col)}"><span class="pre">${esc(prefix(p.group))}</span>${esc(p.col.label)}</a>`;
            return `<td${classAttr(p.cls)}${group}>${label}${glyph(p.col, key, word)}<span class="w">${esc(word)}</span></td>`;
        });
        return `        <tr class="${cls}">${head}\n          ${cells.join('')}</tr>`;
    });
    return [
        ...colgroups.map((c) => `        ${c}`),
        '        <thead>',
        `          <tr class="groups"><td></td>${groupHeads.join('')}</tr>`,
        `          <tr class="cols"><th scope="col"><span class="sr">${esc(w['model column'])}</span></th>${colHeads.join('')}</tr>`,
        '        </thead>',
        '        <tbody>',
        ...rows,
        '        </tbody>',
    ].join('\n');
}

function renderExplainer(page: SitePage, p: Placed, sources: Sources): string {
    const { col, group } = p;
    const w = page.words;
    const lines = [
        `      <details class="x" id="${anchor(col)}">`,
        `        <summary><span class="xt">${esc(prefix(group) + col.label)}</span>${CHEV}</summary>`,
        '        <div class="xb">',
        ...col.asked.map((a) => `          <p class="asked">${inline(a)}</p>`),
    ];
    if (col.example) {
        const ex = resolveExample(col.example, sources);
        const who = (role: string) => esc(role === 'user' ? w.meditator : w.facilitator);
        const turn = (cls: string, name: string, text: string) =>
            `<div class="${cls}"><span class="who">${name}</span><div class="said">${said(text)}</div></div>`;
        const caption = esc(col.caption ?? w['example caption']);
        lines.push(
            `          <figure class="ex"><figcaption>${caption}</figcaption>` +
                ex.context.map((c) => turn('turn ctx', who(c.role), c.text)).join('') +
                turn('turn', who(ex.turn.role), ex.turn.text) +
                turn('turn it', esc(col.example.name), ex.reply) +
                '</figure>'
        );
    }
    const bar = col.marks.map(
        (m) => `<li><span class="bm">${glyph(col, m.key)}</span><span><strong>${esc(m.word)}</strong> - ${inline(m.bar)}</span></li>`
    );
    lines.push(`          <ul class="bar">${bar.join('')}</ul>`, '        </div>', '      </details>');
    return lines.join('\n');
}

function renderBlocks(blocks: readonly Block[], indent: string): string {
    return blocks
        .map((b) =>
            b.kind === 'p'
                ? `${indent}<p>${inline(b.text)}</p>`
                : [`${indent}<${b.kind}>`, ...b.items.map((i) => `${indent}  <li>${inline(i)}</li>`), `${indent}</${b.kind}>`].join('\n')
        )
        .join('\n');
}

export interface Assets {
    /** Where docs/ is from the page: "../" published, "../../docs/" in the preview. */
    root: string;
}

export const publishedAssets = (): Assets => ({ root: '../' });

/** From .probe-data/evals-page-preview/, opened as a file. */
export const previewAssets = (): Assets => ({ root: '../../docs/' });

export function renderPage(page: SitePage, sources: Sources, template: string, assets: Assets): string {
    const cols = placed(page);
    const lead = [
        ...page.lead.map((p) => `    <p class="lead">${inline(p)}</p>`),
        ...(page.claims.length
            ? ['    <ul class="claims">', ...page.claims.map((c) => `      <li>${inline(c)}</li>`), '    </ul>']
            : []),
    ].join('\n');
    const lg = page.legend;
    const legend = [
        '    <p class="key">',
        `      <span class="only-wide">${inline(lg.wide)}</span>`,
        `      <span class="only-phone">${inline(lg.phone)}</span>`,
        '    </p>',
        '    <p class="key">',
        `      <span><span class="swatch"></span>&nbsp; ${inline(lg.shortlist)}</span>`,
        `      <span><svg class="cloud" ${CLOUD_VIEW} aria-hidden="true"><use href="#cloud"/></svg>&nbsp; ${inline(lg.cloud)}</span>`,
        '    </p>',
    ].join('\n');
    const fill: Record<string, string> = {
        ...assets,
        title: esc(page.title),
        lead,
        phoneHint: inline(page.words['phone hint']),
        table: renderTable(page),
        legend,
        footnotes: page.footnotes.map((f) => `      <p><sup>${f.n}</sup> ${inline(f.text)}</p>`).join('\n'),
        explainersHeading: esc(page.words['explainers heading']),
        expandAll: attr(page.words['expand all']),
        collapseAll: attr(page.words['collapse all']),
        explainers: cols.map((p) => renderExplainer(page, p, sources)).join('\n'),
        closingNotes: page.closingNotes.map((p) => `        <p>${inline(p)}</p>`).join('\n'),
        underneath: page.underneath
            ? [
                  '    <details class="x modebox" id="x-underneath">',
                  `      <summary><span class="xt">${esc(page.underneath.label)}</span>${CHEV}</summary>`,
                  '      <div class="xb">',
                  renderBlocks(page.underneath.blocks, '        '),
                  '      </div>',
                  '    </details>',
                  '',
              ].join('\n')
            : '',
        alongTheWay: page.alongTheWay.length
            ? ['    <div class="along">', renderBlocks(page.alongTheWay, '      '), '    </div>', ''].join('\n')
            : '',
        donate: renderBlocks(page.donate, '      '),
    };
    const html = template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => {
        const v = fill[name];
        if (v === undefined) throw new Error(`${TEMPLATE_PATH} has ${whole}, which site-page.ts does not fill`);
        return v;
    });
    if (!/^<!doctype html>\n/i.test(html)) throw new Error(`${TEMPLATE_PATH} does not start with <!doctype html>`);
    // A placeholder alone on its line leaves the line empty when filled with nothing.
    return html.replace(/\n/, `\n${MARKER}\n`).replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
}

// --- Marks -----------------------------------------------------------------------

/** Every column's mark for each model: the typed ones as they are, the rest
 *  from `computed`, which gives null when the sweeps have no data for it. */
export function fillMarks(page: SitePage, computed: (model: string, column: string) => MarkKey | null): SitePage {
    const columns = page.groups.flatMap((g) => g.columns).filter((c) => !page.typed.includes(c.key));
    const models = page.models.map((row) => {
        const marks = { ...row.marks };
        for (const col of columns) {
            const m = computed(row.id, col.key);
            if (!m) fail(row.line, `${row.name} (${row.id}) has no data for ${col.key} in the sweeps on line ${page.sweepsLine}`);
            if (col.scale !== 'dots') fail(col.line, `column ${col.key} is computed, so it takes dots (full, half, open)`);
            marks[col.key] = m;
        }
        return { ...row, marks };
    });
    return { ...page, models };
}

/** The computed marks of every model in the table, by model id and column key. */
export function computeMarks(page: SitePage, sources: Sources): Map<string, Map<string, Computed | null>> {
    const columns = page.groups.flatMap((g) => g.columns).filter((c) => !page.typed.includes(c.key));
    for (const col of columns) {
        if (!RULES[col.key]) fail(col.line, `column ${col.key} has no rule in site-marks.ts, so its marks go in the models table`);
    }
    // Oldest first, as readSweeps orders them: summarizeEvals keeps the last one's replies per model and fixture.
    const sweeps = page.sweeps.map((name) => sweepAt(sources, name, page.sweepsLine));
    // markData takes the last sweep given as the latest: the first one named on the line wins.
    const data: MarkData = markData([...sweeps].reverse());
    return new Map(page.models.map((row) => [row.id, new Map(columns.map((c) => [c.key, RULES[c.key]!(data, row.id)]))]));
}

export interface BuildOptions {
    preview: boolean;
    copy?: string;
    template?: string;
    sources?: Sources;
}

export function buildSitePage(opts: BuildOptions): string {
    const page = parseSitePage(opts.copy ?? readFileSync(COPY_PATH, 'utf8'));
    const sources = opts.sources ?? realSources();
    const marks = computeMarks(page, sources);
    return renderPage(
        fillMarks(page, (model, column) => marks.get(model)?.get(column)?.mark ?? null),
        sources,
        opts.template ?? readFileSync(TEMPLATE_PATH, 'utf8'),
        opts.preview ? previewAssets() : publishedAssets()
    );
}

// --- The published page --------------------------------------------------------------

export const MARKER =
    '<!-- Built from ts/evals/site-page.md by scripts/evals/build-evals-page.sh: edit that file and rebuild, never this page. -->';

/** Written by the generator, as opposed to the hand-written page from before
 *  the switch. Not the whole MARKER, so a page with an older wording of it
 *  still counts and keeps being checked. */
export const isBuilt = (published: string): boolean => published.slice(0, 400).includes('scripts/evals/build-evals-page.sh');

export type PageState = 'not switched' | 'in sync' | 'out of date';

export function publishedState(published: string | null, build: () => string): PageState {
    if (published === null || !isBuilt(published)) return 'not switched';
    return published === build() ? 'in sync' : 'out of date';
}

/** Model x column, the mark and the number behind it. */
export function marksTable(page: SitePage, marks: Map<string, Map<string, Computed | null>>): string {
    const keys = page.groups.flatMap((g) => g.columns.map((c) => c.key)).filter((k) => !page.typed.includes(k));
    const rows = [
        ['', ...keys],
        ...page.models.map((m) => [m.name, ...keys.map((k) => {
            const c = marks.get(m.id)?.get(k);
            return c ? `${c.mark}  ${c.number}` : 'no data';
        })]),
    ];
    const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] as string).length)));
    return rows.map((r) => r.map((cell, i) => cell.padEnd(widths[i]!)).join('   ').trimEnd()).join('\n');
}

const USAGE = 'Usage: scripts/evals/build-evals-page.sh [--preview | --check | --refresh | --marks]';

function read(path: string): string | null {
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function main(): void {
    const args = process.argv.slice(2);
    const mode = args[0] ?? '';
    if (args.length > 1 || !['', '--preview', '--check', '--refresh', '--marks'].includes(mode)) {
        console.error(`Unknown: ${args.join(' ')}. ${USAGE}`);
        process.exit(1);
    }
    const page = relative(REPO, PAGE_OUT);
    try {
        if (mode === '--marks') {
            const copy = parseSitePage(readFileSync(COPY_PATH, 'utf8'));
            console.log(`Computed from ${copy.sweeps.join(', ')}:\n`);
            console.log(marksTable(copy, computeMarks(copy, realSources())));
            return;
        }
        if (mode === '--check') {
            const state = publishedState(read(PAGE_OUT), () => buildSitePage({ preview: false }));
            if (state === 'not switched') console.log(`${page} is still hand-written: not switched to site-page.md yet.`);
            else if (state === 'in sync') console.log(`${page} is up to date with site-page.md.`);
            else {
                console.log(`${page} is out of date with site-page.md: run scripts/evals/build-evals-page.sh`);
                process.exit(3);
            }
            return;
        }
        if (mode === '--preview') {
            const html = buildSitePage({ preview: true });
            mkdirSync(dirname(PREVIEW_OUT), { recursive: true });
            writeFileSync(PREVIEW_OUT, html);
            console.log(PREVIEW_OUT);
            return;
        }
        const before = read(PAGE_OUT);
        if (mode === '--refresh' && (before === null || !isBuilt(before))) return;
        const html = buildSitePage({ preview: false });
        if (html === before) {
            console.log('The model evals page is unchanged.');
            return;
        }
        writeFileSync(PAGE_OUT, html);
        console.log(`The model evals page changed; commit it:\n${PAGE_OUT}`);
    } catch (e) {
        if (!(e instanceof CopyError)) throw e;
        console.error(e.line === null ? `site-page.md: ${e.reason}` : `site-page.md line ${e.line}: ${e.reason}`);
        console.error(COPY_PATH);
        process.exit(1);
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
