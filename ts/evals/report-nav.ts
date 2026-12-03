/**
 * The report page's address: which tab is showing and which item the side
 * panel holds, kept in the URL hash so a reload, a pasted link and Back all
 * land in the same place. Pure, so the tests can run it; report.ts inlines it
 * ahead of report-client.ts, which is why it may import nothing at runtime.
 *
 *   #models                      a tab
 *   #models/cell:gpt-6:hold      a tab with an item open beside it
 */

export const TAB_IDS = ['overview', 'models', 'variants', 'judging', 'soak', 'gaps'] as const;
export type TabId = (typeof TAB_IDS)[number];

export type Item =
    | { k: 'cell'; model: string; family: string }
    | { k: 'model'; model: string }
    /** One model on one type: its failed checks and every judged reply of the type. */
    | { k: 'mtype'; model: string; type: string }
    | { k: 'fixture'; fixture: string }
    /** One model's whole one-turn exchange on a fixture, `run` marked. */
    | { k: 'exchange'; model: string; fixture: string; run?: number }
    /** A soak session's whole transcript (the `i`th session of `run`), `turn` marked. */
    | { k: 'session'; run: string; i: number; turn?: number }
    /** A judge panel; `model` marks one reply in it. */
    | { k: 'panel'; id: string; model?: string }
    /** One model's judged replies of one type under one judge, rule breaks (and Core intent 1s) first. */
    | { k: 'fails'; judge: string; model: string; type: string }
    /** A model's rule breaks in every tagged judge pass, or only those that also judged `with`. */
    | { k: 'tagged'; model: string; with?: string }
    /** One judge's whole judging. */
    | { k: 'judge'; judge: string }
    /** The panels two judges both read, their faults side by side. */
    | { k: 'pair'; a: string; b: string }
    | { k: 'soak'; tier: string; facilitator: string; scenario: string }
    | { k: 'check'; tier: string; check: string }
    | { k: 'run'; run: string };

export interface Route {
    tab: TabId;
    item: Item | null;
}

const enc = encodeURIComponent;

/** The item part of a hash, and the `data-item` of every element that opens it. */
export function itemKey(item: Item): string {
    switch (item.k) {
        case 'cell':
            return `cell:${enc(item.model)}:${enc(item.family)}`;
        case 'model':
            return `model:${enc(item.model)}`;
        case 'mtype':
            return `mtype:${enc(item.model)}:${enc(item.type)}`;
        case 'fixture':
            return `fixture:${enc(item.fixture)}`;
        case 'exchange':
            return `exchange:${enc(item.model)}:${enc(item.fixture)}${item.run === undefined ? '' : `:${item.run}`}`;
        case 'session':
            return `session:${enc(item.run)}:${item.i}${item.turn === undefined ? '' : `:${item.turn}`}`;
        case 'panel':
            return `panel:${enc(item.id)}${item.model ? `:${enc(item.model)}` : ''}`;
        case 'fails':
            return `fails:${enc(item.judge)}:${enc(item.model)}:${enc(item.type)}`;
        case 'tagged':
            return `tagged:${enc(item.model)}${item.with ? `:${enc(item.with)}` : ''}`;
        case 'judge':
            return `judge:${enc(item.judge)}`;
        case 'pair':
            return `pair:${enc(item.a)}:${enc(item.b)}`;
        case 'soak':
            return `soak:${enc(item.tier)}:${enc(item.facilitator)}:${enc(item.scenario)}`;
        case 'check':
            return `check:${enc(item.tier)}:${enc(item.check)}`;
        case 'run':
            return `run:${enc(item.run)}`;
    }
}

export function parseItem(s: string): Item | null {
    let parts: string[];
    try {
        parts = s.split(':').map(decodeURIComponent);
    } catch {
        return null;
    }
    const [k, a, b, c] = parts;
    const n = parts.length;
    if (!a) return null;
    if (k === 'cell' && n === 3 && b) return { k, model: a, family: b };
    if (k === 'model' && n === 2) return { k, model: a };
    if (k === 'mtype' && n === 3 && b) return { k, model: a, type: b };
    if (k === 'fixture' && n === 2) return { k, fixture: a };
    const int = (x: string | undefined) => (x !== undefined && /^\d+$/.test(x) ? Number(x) : null);
    if (k === 'exchange' && b && (n === 3 || (n === 4 && int(c) !== null))) return { k, model: a, fixture: b, ...(n === 4 && { run: int(c) as number }) };
    if (k === 'session' && int(b) !== null && (n === 3 || (n === 4 && int(c) !== null))) return { k, run: a, i: int(b) as number, ...(n === 4 && { turn: int(c) as number }) };
    if (k === 'panel' && n === 2) return { k, id: a };
    if (k === 'panel' && n === 3 && b) return { k, id: a, model: b };
    if (k === 'fails' && n === 4 && b && c) return { k, judge: a, model: b, type: c };
    if (k === 'tagged' && n === 2) return { k, model: a };
    if (k === 'tagged' && n === 3 && b) return { k, model: a, with: b };
    if (k === 'judge' && n === 2) return { k, judge: a };
    if (k === 'pair' && n === 3 && b) return { k, a, b };
    if (k === 'soak' && n === 4 && b && c) return { k, tier: a, facilitator: b, scenario: c };
    if (k === 'check' && n === 3 && b) return { k, tier: a, check: b };
    if (k === 'run' && n === 2) return { k, run: a };
    return null;
}

export function routeHash(r: Route): string {
    return r.item ? `${r.tab}/${itemKey(r.item)}` : r.tab;
}

/** The anchors of the one-page report, before it had tabs. */
const OLD_ANCHORS: Record<string, TabId> = { findings: 'overview', types: 'overview', matrix: 'models' };

/** Never throws: anything unreadable is the overview with nothing open. */
export function parseRoute(hash: string): Route {
    const h = hash.replace(/^#/, '');
    const slash = h.indexOf('/');
    const head = slash === -1 ? h : h.slice(0, slash);
    const rest = slash === -1 ? '' : h.slice(slash + 1);
    if ((TAB_IDS as readonly string[]).includes(head)) return { tab: head as TabId, item: rest ? parseItem(rest) : null };
    if (OLD_ANCHORS[head]) return { tab: OLD_ANCHORS[head], item: null };
    // Old links were `#cell:...`, `#model:...`, `#fixture:...` under the matrix.
    const old = slash === -1 ? parseItem(h) : null;
    if (old && (old.k === 'cell' || old.k === 'model' || old.k === 'fixture')) return { tab: 'models', item: old };
    return { tab: 'overview', item: null };
}

/** The tab where an item has its own row or cell, if any. A prompt variant's
 *  model is on the variants tab, and its cells have no place of their own. */
export function homeTab(item: Item, isVariant: (model: string) => boolean = () => false): TabId | null {
    switch (item.k) {
        case 'cell':
            return isVariant(item.model) ? null : 'models';
        case 'model':
            return isVariant(item.model) ? 'variants' : 'models';
        case 'tagged':
            return 'variants';
        case 'mtype':
            return isVariant(item.model) ? null : 'overview';
        case 'panel':
        case 'fails':
        case 'judge':
        case 'pair':
            return 'judging';
        case 'soak':
        case 'check':
        case 'run':
            return 'soak';
        case 'fixture':
        case 'exchange':
        case 'session':
            return null;
    }
}

/** The next index in a list of `length`, or null past either end. */
export function stepIndex(index: number, length: number, dir: 1 | -1): number | null {
    const next = index + dir;
    return index < 0 || next < 0 || next >= length ? null : next;
}

/** How many leading chips to show before "+N more": all that fit in about
 *  `budget` characters, a chip's padding counted as a few, and at least one. */
export function fitItems(texts: readonly string[], budget: number): number {
    let used = 0;
    for (let i = 0; i < texts.length; i++) {
        used += (texts[i] as string).length + 4;
        if (used > budget) return Math.max(1, i);
    }
    return texts.length;
}
