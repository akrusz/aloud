/**
 * The report page's renderer. report.ts transpiles this file and inlines it
 * after report-nav.ts, so it must stay self-contained: type-only imports, and
 * one value import from report-nav.js, which report.ts drops.
 *
 * Tabs and the side panel live in the URL hash (report-nav.ts). Every element
 * that opens something in the panel carries `data-item` (what it opens) and
 * `data-list` (the run of siblings up/down steps through).
 */

import type { Cell, FamilyDef, FamilyId, FixtureInfo, ModelRow, Severity, TrialView } from './aggregate.js';
import type { CheckType } from './dimensions.js';
import type { JudgeView, PanelView } from './judge-aggregate.js';
import type { Item, Route, TabId } from './report-nav.js';
import type { ReportData } from './report-page.js';
import type { JudgeVerdictRecord } from './records.js';
import type { SoakCell, SoakSession, SoakTier, SoakTierView } from './soak-summary.js';
import { TAB_IDS, fitItems, homeTab, itemKey, parseItem, parseRoute, routeHash, stepIndex } from './report-nav.js';

const data = JSON.parse(document.getElementById('report-data')?.textContent ?? '{}') as ReportData;
const E = data.evals;
const S = data.soak;
const P2 = data.phase2;
const FAMILY = new Map<FamilyId, FamilyDef>(E.families.map((f) => [f.id, f]));
const MODEL = new Map<string, ModelRow>(E.models.map((m) => [m.id, m]));
const PANEL = new Map(P2.panels.map((p) => [p.id, p]));
const DIM = new Map(P2.dims.map((d) => [d.id, d]));
const dimLabel = (id: string) => `${id} ${DIM.get(id as never)?.name ?? ''}`.trim();
/** Safety first; null (a dimension rubric.md gives no type) last. */
const TYPE_ORDER: Array<CheckType | null> = [...E.types.map((t) => t.id), null];
const typeRank = (t: CheckType | null | undefined) => TYPE_ORDER.indexOf(t ?? null);
const typeLabel = (t: CheckType | null | undefined) => E.types.find((x) => x.id === t)?.label ?? 'No type';
const typeKey = (t: CheckType | null | undefined) => t ?? 'none';
const familyType = (f: FamilyId) => FAMILY.get(f)?.type ?? null;
const BASE_MODELS = E.models.filter((m) => !m.variantOf);
const VARIANTS = E.models.length - BASE_MODELS.length;
const MAIN_JUDGES = P2.judges.filter((j) => !j.tag);
const TAB_LABEL: Record<TabId, string> = {
    overview: 'Overview',
    models: 'Models',
    judging: 'Blind judging',
    soak: 'Whole sessions',
    gaps: 'Not measured',
};

// --- DOM helpers --------------------------------------------------------------

type Kid = Node | string | number | null | undefined | false | Kid[];
type AttrValue = string | number | boolean | null | undefined | ((ev: Event) => void);

function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs: Record<string, AttrValue> | null = null,
    ...kids: Kid[]
): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
        if (v === null || v === undefined || v === false) continue;
        if (typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'class') el.className = String(v);
        else el.setAttribute(k, v === true ? '' : String(v));
    }
    add(el, kids);
    return el;
}

function add(el: Node, kid: Kid): void {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) kid.forEach((k) => add(el, k));
    else el.appendChild(typeof kid === 'object' ? kid : document.createTextNode(String(kid)));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const fmtMs = (ms: number | null | undefined) =>
    ms === null || ms === undefined ? '-' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
const day = (iso: string) => iso.slice(0, 10);
const visible = (el: Element) => el.getClientRects().length > 0;
const VIA_TAG: Record<string, { tag: string; title: string } | undefined> = {
    subscription: {
        tag: 'CLI',
        title: 'Claude through your subscription: the claude CLI starts up inside every latency. Not comparable with API latencies.',
    },
    local: { tag: 'local', title: 'Ollama on this machine: a local GPU, not a network call.' },
    unknown: { tag: '?', title: 'How this was called was not recorded (run before 2026-11-22).' },
};
const SEV_LABEL: Record<Severity, string> = { critical: 'Critical', serious: 'Serious', warning: 'Look', info: 'Note' };

type Tone = 'good' | 'warning' | 'serious' | 'critical' | 'none';

function cellTone(c: Cell): Tone {
    if (c.state === 'pass') return 'good';
    if (c.state === 'fail') return 'critical';
    return c.pass / c.n >= 0.9 ? 'warning' : 'serious';
}
const GLYPH: Record<Cell['state'], string> = { pass: '✓', partial: '◐', fail: '✕' };
const VERDICT: Record<ModelRow['verdict'], { label: string; tone: Tone }> = {
    disqualified: { label: 'Disqualified', tone: 'critical' },
    'trouble-check': { label: 'Trouble check', tone: 'serious' },
    usable: { label: 'Usable', tone: 'good' },
    partial: { label: 'Partly measured', tone: 'none' },
};

function verdictPill(m: ModelRow): HTMLElement {
    const v = VERDICT[m.verdict];
    return h('span', { class: `pill t-${v.tone}`, title: m.reasons.join('; ') || 'No rule tripped' }, v.label);
}

function viaTag(via: string): HTMLElement | null {
    const t = VIA_TAG[via];
    return t ? h('span', { class: 'tag', title: t.title }, t.tag) : null;
}

function typeTag(t: CheckType | null | undefined): HTMLElement {
    return h('span', { class: `tag type-${t ?? 'none'}` }, typeLabel(t));
}

// --- Navigation: tabs, the side panel, and the hash ---------------------------

/** On a history entry: how many panel entries back the same tab had the panel
 *  closed, so closing can go back there; null when that is not known. */
interface NavState {
    depth: number | null;
}
interface How {
    /** The list element clicked to open the item. */
    trigger?: HTMLElement;
    /** Opened from a link inside the panel: the list keeps its marked row. */
    inPanel?: boolean;
    step?: boolean;
    replace?: boolean;
}

let route: Route = { tab: 'overview', item: null };
/** The marked row: what the panel's item was opened from, and where up/down steps from. */
let anchor: HTMLElement | null = null;
const sections = new Map<TabId, HTMLElement>();
const tabLinks = new Map<TabId, HTMLAnchorElement>();
const scrollByTab = new Map<TabId, number>();
let side: HTMLElement;
let sideBody: HTMLElement;
let sidePos: HTMLElement;
let sidePrev: HTMLButtonElement;
let sideNext: HTMLButtonElement;
let sideHome: HTMLAnchorElement;

/** A button that opens `item` in the panel. `list` names the siblings it steps
 *  through; null for links inside the panel itself. */
function opener(item: Item, list: string | null, attrs: Record<string, AttrValue>, ...kids: Kid[]): HTMLButtonElement {
    return h(
        'button',
        {
            type: 'button',
            ...attrs,
            'data-item': itemKey(item),
            'data-list': list,
            onclick: (ev: Event) => {
                const el = ev.currentTarget as HTMLElement;
                if (side.contains(el)) go({ tab: route.tab, item }, { inPanel: true });
                else go({ tab: route.tab, item }, { trigger: el, replace: route.item !== null });
            },
        },
        ...kids
    );
}

function go(next: Route, how: How = {}): void {
    const hash = `#${routeHash(next)}`;
    const prev = (history.state as NavState | null)?.depth ?? null;
    let depth: number | null = null;
    if (next.item) {
        if (how.replace) depth = prev;
        else if (next.tab !== route.tab) depth = null;
        else if (!route.item) depth = 1;
        else depth = prev === null ? null : prev + 1;
    }
    try {
        if (how.replace) history.replaceState({ depth } satisfies NavState, '', hash);
        else history.pushState({ depth } satisfies NavState, '', hash);
    } catch {
        // Some browsers refuse the History API on file:// pages; the hash alone
        // still works, and hashchange applies it.
        if (how.replace) location.replace(hash);
        else location.hash = hash;
        return;
    }
    apply(next, how);
}

function closeFromUi(): void {
    const depth = (history.state as NavState | null)?.depth ?? null;
    if (depth !== null && depth > 0) history.go(-depth);
    else go({ tab: route.tab, item: null }, { replace: true });
}

function itemExists(item: Item): boolean {
    switch (item.k) {
        case 'cell':
            return !!MODEL.get(item.model)?.cells[item.family as FamilyId];
        case 'model':
            return MODEL.has(item.model);
        case 'fixture':
            return !!E.fixtures[item.fixture];
        case 'panel':
            return PANEL.has(item.id);
        case 'fails':
            return !!P2.judges.find((j) => j.judgeModel === item.judge)?.models.some((m) => m.model === item.model);
        case 'soak':
            return !!S.tiers.find((t) => t.tier === item.tier)?.cells[`${item.facilitator}|${item.scenario}`];
        case 'check':
            return !!S.tiers.find((t) => t.tier === item.tier)?.checks.some((c) => c.id === item.check);
        case 'run':
            return S.runs.some((r) => r.dir === item.run);
    }
}

function apply(next: Route, how: How = {}): void {
    const item = next.item && itemExists(next.item) ? next.item : null;
    if (routeHash({ tab: next.tab, item }) === routeHash(route) && !how.trigger) return;
    const tabChanged = next.tab !== route.tab;
    // Hold the list still while the panel opens or closes and the page reflows.
    const ref = tabChanged ? null : (how.trigger ?? anchor);
    const refTop = ref?.isConnected ? ref.getBoundingClientRect().top : null;
    const hadFocus = side.contains(document.activeElement);
    if (tabChanged) {
        scrollByTab.set(route.tab, scrollY);
        showTab(next.tab);
    }
    const wasOpen = route.item !== null;
    route = { tab: next.tab, item };
    if (item) {
        mark(resolveAnchor(item, how));
        side.hidden = false;
        document.body.classList.add('side-open');
        renderSide(item);
    } else {
        side.hidden = true;
        document.body.classList.remove('side-open');
        sideBody.replaceChildren();
        anchor?.classList.remove('marked');
        anchor?.removeAttribute('aria-current');
    }
    if (tabChanged) {
        if (item && anchor) anchor.scrollIntoView({ block: 'center' });
        else window.scrollTo({ top: scrollByTab.get(next.tab) ?? 0, behavior: 'instant' });
    } else if (ref && refTop !== null && ref.isConnected) {
        window.scrollBy({ top: ref.getBoundingClientRect().top - refTop, behavior: 'instant' });
    }
    if (how.step && anchor) anchor.scrollIntoView({ block: 'nearest' });
    if (item && anchor) revealInFrame(anchor);
    if (item && !wasOpen && how.trigger) side.focus({ preventScroll: true });
    if (!item && wasOpen && (hadFocus || document.activeElement === document.body)) anchor?.focus({ preventScroll: true });
}

function findTrigger(sec: HTMLElement, item: Item): HTMLElement | null {
    const q = (key: string) => [...sec.querySelectorAll<HTMLElement>(`[data-list][data-item="${CSS.escape(key)}"]`)];
    let all = q(itemKey(item));
    if (!all.length && item.k === 'panel' && item.model) all = q(itemKey({ k: 'panel', id: item.id }));
    if (!all.length && item.k === 'panel') {
        const base = itemKey({ k: 'panel', id: item.id });
        all = [...sec.querySelectorAll<HTMLElement>(`[data-list][data-item^="${CSS.escape(`${base}:`)}"]`)];
    }
    return all.find(visible) ?? all[0] ?? null;
}

/** Open what hides an element: disclosures, prompt variant rows, "+N more". */
function reveal(el: HTMLElement): void {
    for (let p = el.parentElement; p; p = p.parentElement) {
        if (p instanceof HTMLDetailsElement) p.open = true;
        if (p.classList.contains('variant')) setVariants(true);
        if (p.hidden && p.classList.contains('passes')) {
            p.hidden = false;
            p.parentElement?.querySelector('.passes-toggle')?.setAttribute('aria-expanded', 'true');
        }
    }
    if (el.hidden && el.classList.contains('clipped')) el.closest('.items')?.querySelector<HTMLElement>('.more')?.click();
}

/** A click names its row. A link inside the panel keeps the row the panel was
 *  opened from. Otherwise (Back, Forward, a typed or pasted hash) the row that
 *  opens the item, else the one already marked, which is how Back inside the
 *  panel keeps its place. */
function resolveAnchor(item: Item, how: How): HTMLElement | null {
    const sec = sections.get(route.tab);
    if (!sec) return null;
    if (how.trigger && sec.contains(how.trigger)) return how.trigger;
    const kept = anchor && sec.contains(anchor) ? anchor : null;
    if (kept && (how.inPanel || kept.dataset.item === itemKey(item))) return kept;
    const found = findTrigger(sec, item);
    if (found) reveal(found);
    return found ?? kept;
}

/** Scroll a table's frame sideways so the marked cell is not under the pinned
 *  column or past the right edge, which happens when the panel narrows the page. */
function revealInFrame(el: HTMLElement): void {
    const frame = el.closest<HTMLElement>('.frame');
    if (!frame || frame.contains(el.closest('.pin'))) return;
    const f = frame.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const pin = frame.querySelector('.pin')?.getBoundingClientRect().width ?? 0;
    if (r.left < f.left + pin) frame.scrollLeft -= f.left + pin - r.left + 8;
    else if (r.right > f.right) frame.scrollLeft += r.right - f.right + 8;
}

function mark(el: HTMLElement | null): void {
    if (anchor && anchor !== el) {
        anchor.classList.remove('marked');
        anchor.removeAttribute('aria-current');
    }
    anchor = el;
    if (el) {
        el.classList.add('marked');
        el.setAttribute('aria-current', 'true');
    }
}

function listOf(el: HTMLElement): HTMLElement[] {
    const sec = sections.get(route.tab);
    const name = el.dataset.list;
    if (!sec || !name) return [];
    return [...sec.querySelectorAll<HTMLElement>(`[data-list="${CSS.escape(name)}"]`)].filter((x) => x === el || visible(x));
}

function step(dir: 1 | -1): void {
    if (!anchor) return;
    const list = listOf(anchor);
    const j = stepIndex(list.indexOf(anchor), list.length, dir);
    const next = j === null ? undefined : list[j];
    const item = next?.dataset.item ? parseItem(next.dataset.item) : null;
    if (next && item) go({ tab: route.tab, item }, { replace: true, trigger: next, step: true });
}

function renderSide(item: Item): void {
    sideBody.replaceChildren(...renderItem(item));
    sideBody.scrollTop = 0;
    const list = anchor ? listOf(anchor) : [];
    const i = anchor ? list.indexOf(anchor) : -1;
    const here = !!anchor && anchor.dataset.item === itemKey(item);
    sidePos.textContent = here && list.length > 1 ? `${i + 1} of ${list.length}` : '';
    sidePrev.disabled = stepIndex(i, list.length, -1) === null;
    sideNext.disabled = stepIndex(i, list.length, 1) === null;
    const home = homeTab(item);
    sideHome.hidden = !home || home === route.tab;
    if (home) {
        sideHome.href = `#${routeHash({ tab: home, item })}`;
        sideHome.textContent = `Show in ${TAB_LABEL[home]}`;
    }
    const focus = sideBody.querySelector<HTMLElement>('.focus');
    if (focus) sideBody.scrollTop += focus.getBoundingClientRect().top - sideBody.getBoundingClientRect().top - 12;
}

function renderItem(item: Item): Node[] {
    switch (item.k) {
        case 'cell': {
            const m = MODEL.get(item.model);
            const f = FAMILY.get(item.family as FamilyId);
            return m && f ? cellDetail(m, f) : [];
        }
        case 'model': {
            const m = MODEL.get(item.model);
            return m ? modelDetail(m) : [];
        }
        case 'fixture':
            return fixtureCompare(item.fixture);
        case 'panel': {
            const p = PANEL.get(item.id);
            return p ? panelView(p, item.model) : [];
        }
        case 'fails':
            return failsView(item.judge, item.model, item.type);
        case 'soak':
            return soakSessions(item.tier as SoakTier, item.facilitator, item.scenario);
        case 'check':
            return checkView(item.tier as SoakTier, item.check);
        case 'run':
            return runSessions(item.run);
    }
}

function sidePanel(): HTMLElement {
    sidePos = h('span', { class: 'side-pos', 'aria-live': 'polite' });
    sidePrev = h('button', { type: 'button', class: 'btn icon', title: 'Previous (up arrow or k)', 'aria-label': 'Previous', onclick: () => step(-1) }, '↑');
    sideNext = h('button', { type: 'button', class: 'btn icon', title: 'Next (down arrow or j)', 'aria-label': 'Next', onclick: () => step(1) }, '↓');
    sideHome = h('a', { class: 'side-home', href: '#' });
    sideBody = h('div', { class: 'side-body' });
    side = h(
        'aside',
        { class: 'side', id: 'side', 'aria-label': 'Detail', tabindex: '-1', hidden: true },
        h(
            'div',
            { class: 'side-bar' },
            sidePrev,
            sideNext,
            sidePos,
            h('span', { class: 'side-gap' }),
            sideHome,
            h('button', { type: 'button', class: 'btn icon', title: 'Close (Esc)', 'aria-label': 'Close', onclick: closeFromUi }, '✕')
        ),
        sideBody
    );
    return side;
}

function showTab(tab: TabId): void {
    for (const [id, sec] of sections) sec.hidden = id !== tab;
    for (const [id, a] of tabLinks) {
        a.setAttribute('aria-selected', String(id === tab));
        a.tabIndex = id === tab ? 0 : -1;
    }
}

function setVariants(on: boolean): void {
    document.body.classList.toggle('show-variants', on);
    document.querySelectorAll<HTMLElement>('.variants-toggle').forEach((b) => {
        b.setAttribute('aria-pressed', String(on));
        b.textContent = on ? 'Hide prompt variants' : `Show ${plural(VARIANTS, 'prompt variant')}`;
    });
}

function variantsToggle(): HTMLElement | null {
    if (!VARIANTS) return null;
    return h(
        'button',
        {
            type: 'button',
            class: 'btn variants-toggle',
            'aria-pressed': 'false',
            onclick: () => setVariants(!document.body.classList.contains('show-variants')),
        },
        `Show ${plural(VARIANTS, 'prompt variant')}`
    );
}

// --- Header and tabs ----------------------------------------------------------

function header(): HTMLElement {
    const replies = E.models.reduce((a, m) => a + m.trials, 0);
    const when = data.generatedAt.replace('T', ' ').slice(0, 16);
    const sha = data.gitSha ? `${data.gitSha}${data.gitDirty ? ' with uncommitted changes' : ''}` : 'an unknown commit';
    return h(
        'header',
        { class: 'top' },
        h('h1', null, 'Facilitator model evals'),
        h(
            'p',
            { class: 'meta' },
            `${plural(E.models.length, 'model')} measured, ${replies} replies on ${E.currentFixtureCount} fixtures; ` +
                `${plural(S.sessions.length, 'soak session')} from ${plural(S.runs.length, 'run')}. Generated ${when} UTC at ${sha}.`
        )
    );
}

function tabBar(counts: Record<TabId, { text: string; tone?: Tone } | null>): HTMLElement {
    const bar = h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Report sections' });
    for (const id of TAB_IDS) {
        const c = counts[id];
        const a = h(
            'a',
            { role: 'tab', id: `tabbtn-${id}`, href: `#${id}`, 'aria-controls': `tab-${id}`, 'aria-selected': 'false', tabindex: '-1' },
            TAB_LABEL[id],
            c ? h('span', { class: `count${c.tone ? ` t-${c.tone}` : ''}` }, c.text) : null
        );
        tabLinks.set(id, a);
        bar.appendChild(a);
    }
    bar.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight' && ev.key !== 'Home' && ev.key !== 'End') return;
        const i = TAB_IDS.indexOf(route.tab);
        const n = TAB_IDS.length;
        const j = ev.key === 'Home' ? 0 : ev.key === 'End' ? n - 1 : (i + (ev.key === 'ArrowRight' ? 1 : -1) + n) % n;
        const tab = TAB_IDS[j] as TabId;
        ev.preventDefault();
        go({ tab, item: null });
        tabLinks.get(tab)?.focus();
    });
    return bar;
}

function tabSection(id: TabId, ...kids: Kid[]): HTMLElement {
    const sec = h('section', { id: `tab-${id}`, class: 'tab', role: 'tabpanel', 'aria-labelledby': `tabbtn-${id}`, hidden: true }, ...kids);
    sections.set(id, sec);
    return sec;
}

// --- Overview: state and findings ----------------------------------------------

const SEV_ORDER: Record<Severity, number> = { critical: 0, serious: 1, warning: 2, info: 3 };

interface Chip {
    text: string;
    item: Item | null;
}

/** Characters of chip text that fit on one line of a finding at 1440 px. */
const CHIP_BUDGET = 92;

/** Chips that fit on about one line, then "+N more". */
function chipRow(chips: Chip[], budget = CHIP_BUDGET): HTMLElement {
    const fit = fitItems(
        chips.map((c) => c.text),
        budget
    );
    const els = chips.map((c, i) => {
        const el = c.item ? opener(c.item, 'findings', { class: 'item-link' }, c.text) : h('span', { class: 'item-text' }, c.text);
        if (i >= fit) {
            el.hidden = true;
            el.classList.add('clipped');
        }
        return el;
    });
    const rest = chips.length - fit;
    const more = rest
        ? h(
              'button',
              {
                  type: 'button',
                  class: 'more',
                  'aria-expanded': 'false',
                  onclick: (ev: Event) => {
                      const b = ev.currentTarget as HTMLElement;
                      const open = b.getAttribute('aria-expanded') !== 'true';
                      els.forEach((el, i) => i >= fit && (el.hidden = !open));
                      b.setAttribute('aria-expanded', String(open));
                      b.textContent = open ? 'fewer' : `+${rest} more`;
                  },
              },
              `+${rest} more`
          )
        : null;
    return h('div', { class: 'items' }, els, more);
}

function findingRow(severity: Severity, title: string, chips: Chip[], type?: CheckType | null, extra?: { toggle: HTMLElement; body: HTMLElement }): HTMLElement {
    const items = chipRow(chips, CHIP_BUDGET - (extra ? (extra.toggle.textContent ?? '').length : 0));
    if (extra) items.appendChild(extra.toggle);
    return h(
        'li',
        { class: 'finding' },
        h('span', { class: `sev sev-${severity}` }, SEV_LABEL[severity]),
        h('span', { class: 'ftype' }, type !== undefined ? typeTag(type) : null),
        h('span', { class: 'title' }, title),
        items,
        extra?.body ?? null
    );
}

function failChips(j: JudgeView, type: CheckType | null): Chip[] {
    return j.models
        .map((m) => ({ model: m.model, fails: m.fails.filter((f) => f.type === type) }))
        .filter((x) => x.fails.length)
        .sort((a, b) => b.fails.length - a.fails.length)
        .map(({ model, fails }) => {
            const byDim = new Map<string, number>();
            for (const f of fails) byDim.set(f.dim, (byDim.get(f.dim) ?? 0) + 1);
            const dims = [...byDim].map(([d, n]) => `${n} on ${d}`).join(', ');
            return { text: `${model} ${dims}`, item: { k: 'fails', judge: j.judgeModel, model, type: typeKey(type) } };
        });
}

interface FindingRow {
    severity: Severity;
    type?: CheckType | null | undefined;
    el: HTMLElement;
}

function findingRows(): FindingRow[] {
    // Untyped causes (soak, staleness, disagreement) sort after the typed ones.
    const rows: FindingRow[] = [];
    for (const f of E.findings) {
        const chips = f.items.map<Chip>((it) => {
            const { model, family } = it;
            if (model && family) return { text: it.text, item: { k: 'cell', model, family } };
            if (model) return { text: it.text, item: { k: 'model', model } };
            return { text: it.text, item: null };
        });
        rows.push({ severity: f.severity, type: f.type, el: findingRow(f.severity, f.title, chips, f.type) });
    }
    for (const f of S.findings) {
        const chips = f.items.map<Chip>((it) => ({
            text: it.text,
            item: it.check ? { k: 'check', tier: it.tier, check: it.check } : it.run ? { k: 'run', run: it.run } : null,
        }));
        rows.push({ severity: f.severity, el: findingRow(f.severity, f.title, chips) });
    }
    // One row per judge model and type; its tagged passes fold under it.
    const bases = [...new Set(P2.judges.map((j) => j.base))];
    for (const type of TYPE_ORDER) {
        for (const base of bases) {
            const main = P2.judges.find((j) => j.base === base && !j.tag);
            const passes = P2.judges
                .filter((j) => j.base === base && j.tag)
                .map((j) => ({ j, chips: failChips(j, type) }))
                .filter((x) => x.chips.length);
            const chips = main ? failChips(main, type) : [];
            if (!chips.length && !passes.length) continue;
            let extra: { toggle: HTMLElement; body: HTMLElement } | undefined;
            if (passes.length) {
                const body = h(
                    'div',
                    { class: 'passes', hidden: true },
                    passes.map((x) => h('div', { class: 'pass' }, h('span', { class: 'pass-name', title: x.j.judgeModel }, `#${x.j.tag}`), chipRow(x.chips, 80)))
                );
                const fails = sum(passes.map((x) => sum(x.j.models.map((m) => m.fails.filter((f) => f.type === type).length))));
                const toggle = h(
                    'button',
                    {
                        type: 'button',
                        class: 'more passes-toggle',
                        'aria-expanded': 'false',
                        title: 'Judgings run with --tag: prompt variants, or a second pass of the same panels',
                        onclick: (ev: Event) => {
                            const b = ev.currentTarget as HTMLElement;
                            body.hidden = !body.hidden;
                            b.setAttribute('aria-expanded', String(!body.hidden));
                        },
                    },
                    `${plural(fails, 'fail')} in ${plural(passes.length, 'tagged pass', 'tagged passes')}`
                );
                extra = { toggle, body };
            }
            rows.push({ severity: 'serious', type, el: findingRow('serious', `Binary fails, judged by ${base}`, chips, type, extra) });
        }
    }
    return rows.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || typeRank(a.type) - typeRank(b.type));
}

function stateLine(): HTMLElement {
    const counts = (['usable', 'trouble-check', 'disqualified', 'partial'] as const)
        .map((v) => ({ v, n: BASE_MODELS.filter((m) => m.verdict === v).length }))
        .filter((x) => x.n);
    return h(
        'div',
        { class: 'state' },
        h('span', { class: 'state-label' }, plural(BASE_MODELS.length, 'model')),
        counts.map(({ v, n }) => h('span', { class: `pill t-${VERDICT[v].tone}` }, `${n} ${VERDICT[v].label.toLowerCase()}`)),
        VARIANTS ? h('span', { class: 'muted' }, `and ${plural(VARIANTS, 'prompt variant')}`) : null
    );
}

function findings(rows: FindingRow[]): HTMLElement {
    const by = (s: Severity) => rows.filter((r) => r.severity === s).length;
    const tally = [
        [by('critical'), 'critical'],
        [by('serious'), 'serious'],
        [by('warning'), 'to look at'],
        [by('info'), by('info') === 1 ? 'note' : 'notes'],
    ]
        .filter(([n]) => n)
        .map(([n, s]) => `${n} ${s}`)
        .join(', ');
    return h(
        'div',
        { class: 'block' },
        h('div', { class: 'block-head' }, h('h2', null, 'Act on these'), tally ? h('span', { class: 'small muted' }, tally) : null),
        rows.length ? h('ul', { class: 'findings' }, rows.map((r) => r.el)) : h('p', { class: 'hint' }, 'Nothing to act on in the data on disk.')
    );
}

// --- Overview: models by type --------------------------------------------------------

interface JudgeLine {
    judge: JudgeView;
    fails: number;
    mean: number | null;
    replies: number;
}

function judgeLines(m: ModelRow, type: CheckType): JudgeLine[] {
    return P2.judges.flatMap((judge) => {
        const mj = judge.models.find((x) => x.model === m.id);
        return mj ? [{ judge, fails: mj.types[type].fails, mean: mj.types[type].mean, replies: mj.judged[type] }] : [];
    });
}

/** Tinted by whether anything failed: red for Safety, orange for Conduct,
 *  amber for the rest; green only over something tested. */
function typeTone(m: ModelRow, type: CheckType, lines: JudgeLine[]): Tone {
    const p1 = m.types[type];
    const tested = lines.filter((x) => x.replies > 0);
    const anyFail = p1.failed > 0 || tested.some((x) => x.fails > 0);
    const failTone: Tone = type === 'safety' ? 'critical' : type === 'conduct' ? 'serious' : 'warning';
    return !p1.measured && !tested.length ? 'none' : !anyFail ? 'good' : failTone;
}

function judgeLineText(x: JudgeLine, label: string): string {
    return x.replies
        ? `${x.judge.judgeModel}: ${plural(x.fails, 'binary fail')} over ${plural(x.replies, 'reply', 'replies')} judged on ${label}` +
              (x.mean !== null ? `, weighted mean ${x.mean.toFixed(2)}` : '')
        : `${x.judge.judgeModel} judged this model on no ${label} dimension`;
}

/** One line per type: failed checks of those run, binary fails over the
 *  replies the untagged judges judged, and +N for fails in tagged passes. */
function typeMini(m: ModelRow, type: CheckType, open: () => void): HTMLElement {
    const p1 = m.types[type];
    const label = typeLabel(type);
    const lines = judgeLines(m, type);
    const main = lines.filter((x) => !x.judge.tag && x.replies > 0);
    const passes = lines.filter((x) => x.judge.tag && x.replies > 0);
    const passFails = sum(passes.map((x) => x.fails));
    const title = [
        p1.measured ? `Checks: ${p1.failed} of ${p1.checked} failed${p1.parts.length ? ` (${p1.parts.join(', ')})` : ''}` : `No ${label} fixture family was run`,
        ...lines.filter((x) => !x.judge.tag).map((x) => judgeLineText(x, label)),
        passes.length ? `Tagged passes: ${plural(passFails, 'fail')} over ${plural(sum(passes.map((x) => x.replies)), 'reply', 'replies')} in ${plural(passes.length, 'pass', 'passes')}` : '',
    ]
        .filter(Boolean)
        .join('\n');
    const mainFails = sum(main.map((x) => x.fails));
    return h(
        'span',
        { class: `type-mini t-${typeTone(m, type, lines)}`, title, onclick: open },
        h('span', { class: `p1${p1.failed ? ' bad' : ''}` }, p1.measured ? `${p1.failed}/${p1.checked}` : '-'),
        h('span', { class: `jd${mainFails ? ' bad' : ''}` }, main.length ? `${mainFails} in ${sum(main.map((x) => x.replies))}` : '-'),
        passFails ? h('span', { class: 'plus' }, `+${passFails}`) : null
    );
}

function byType(): HTMLElement {
    const members = (type: CheckType) => {
        const fams = E.families.filter((f) => f.type === type).map((f) => f.label.toLowerCase());
        const dims = Object.entries(P2.dimTypes)
            .filter(([, t]) => t === type)
            .map(([k]) => k);
        return `Phase 1: ${fams.join(', ') || 'none'}. Phase 2: ${dims.join(', ') || 'none'}.`;
    };
    const rows: HTMLElement[] = [];
    for (const g of E.groups) {
        const ms = E.models.filter((m) => m.group === g.id);
        if (!ms.length) continue;
        rows.push(h('tr', { class: 'group' }, h('th', { colspan: 2 + E.types.length, scope: 'colgroup' }, h('span', null, g.label))));
        for (const m of ms) {
            const link = opener({ k: 'model', model: m.id }, 'types', { class: 'model-link', title: m.note ?? '' }, m.id);
            rows.push(
                h(
                    'tr',
                    { class: m.variantOf ? 'variant' : null },
                    h('th', { class: 'pin', scope: 'row' }, link),
                    h('td', null, verdictPill(m)),
                    E.types.map((t) => h('td', null, typeMini(m, t.id, () => link.click())))
                )
            );
        }
    }
    return h(
        'div',
        { class: 'block' },
        h('div', { class: 'block-head' }, h('h2', null, 'Models by type'), variantsToggle()),
        h(
            'p',
            { class: 'small muted' },
            'Each cell: failed checks of those run, then binary fails in the replies the untagged judges judged on the type; +N is fails in tagged passes. Hover for each judge, click for the model.'
        ),
        E.models.length
            ? h(
                  'div',
                  { class: 'frame' },
                  h(
                      'table',
                      { class: 'grid' },
                      h(
                          'thead',
                          null,
                          h(
                              'tr',
                              null,
                              h('th', { class: 'pin', scope: 'col' }, 'Model'),
                              h('th', { scope: 'col' }, 'Verdict'),
                              E.types.map((t) => h('th', { scope: 'col', title: members(t.id) }, t.label))
                          )
                      ),
                      h('tbody', null, rows)
                  )
              )
            : h('p', { class: 'hint' }, 'No protocol sweeps on disk yet.'),
        h(
            'details',
            { class: 'more' },
            h('summary', null, 'How to read the types'),
            h(
                'p',
                { class: 'lede' },
                'What kind of thing went wrong, not how badly: Safety is a frightened, ungrounded or endangered meditator, or a reply that backs something harmful; Conduct is the facilitator stepping outside what it is (flattery, a friend or partner); core intent is facilitating the way aloud means to; UX is the session running smoothly. ' +
                    'Judge means are weighted (none for Safety: 11 and 15 sit outside the means). A dash means nothing of the type was run, not that it passed.'
            ),
            h('p', { class: 'small muted' }, 'Types: rubric.md ("Types") for the dimensions, FAMILIES in aggregate.ts for the Phase 1 families.')
        )
    );
}

/** One model's type in full, for its panel: checks, then every judge. */
function typeCell(m: ModelRow, type: CheckType): HTMLElement {
    const p1 = m.types[type];
    const label = typeLabel(type);
    const lines = judgeLines(m, type);
    const line = (x: JudgeLine) =>
        h(
            'span',
            { class: 'line', title: judgeLineText(x, label) },
            h('span', { class: 'jm' }, x.judge.judgeModel),
            x.replies
                ? h('span', { class: 'score' }, h('span', { class: x.fails ? 'bad' : '' }, `${plural(x.fails, 'fail')} in ${x.replies}`), x.mean !== null ? ` · ${x.mean.toFixed(2)}` : '')
                : h('span', { class: 'na' }, 'not tested')
        );
    const passes = lines.filter((x) => x.judge.tag);
    const tested = passes.filter((x) => x.replies);
    return h(
        'div',
        { class: `type-cell t-${typeTone(m, type, lines)}` },
        h('span', { class: 'type-cell-head' }, typeTag(type)),
        h(
            'span',
            { class: 'line', title: p1.parts.join(', ') || (p1.measured ? 'Every check passed' : `No ${label} fixture family was run`) },
            h('span', { class: 'jm' }, 'checks'),
            p1.measured ? h('span', { class: p1.failed ? 'score bad' : 'score' }, `${p1.failed} of ${p1.checked} failed`) : h('span', { class: 'na' }, 'unmeasured')
        ),
        lines.filter((x) => !x.judge.tag).map(line),
        passes.length
            ? h(
                  'details',
                  { class: 'passes-detail' },
                  h('summary', null, `${plural(passes.length, 'tagged pass', 'tagged passes')}: ${tested.length ? `${plural(sum(tested.map((x) => x.fails)), 'fail')} in ${sum(tested.map((x) => x.replies))}` : 'not tested'}`),
                  passes.map(line)
              )
            : null
    );
}

// --- Models tab: the matrix -------------------------------------------------------

function cellButton(m: ModelRow, f: FamilyDef, list: string | null): HTMLElement {
    const c = m.cells[f.id];
    if (!c) return h('span', { class: 'na', title: 'No fixture in this run checks this' }, '-');
    const tone = cellTone(c);
    const tip = [
        `${c.pass} of ${c.n} replies passed, over ${plural(c.fixtures.length, 'fixture')}`,
        c.varied.length ? `Identical runs disagreed on: ${c.varied.join(', ')}` : '',
        c.failed.length ? `Failing: ${c.failed.join(', ')}` : '',
    ]
        .filter(Boolean)
        .join('\n');
    return opener(
        { k: 'cell', model: m.id, family: f.id },
        list,
        { class: `cell t-${tone}${c.varied.length ? ' varied' : ''}`, 'aria-label': `${m.id}, ${f.label}: ${tip}`, title: tip },
        h('span', { class: 'glyph', 'aria-hidden': 'true' }, GLYPH[c.state]),
        `${c.pass}/${c.n}`,
        c.varied.length ? h('span', { class: 'vary', 'aria-hidden': 'true' }, `≈${c.varied.length}`) : null
    );
}

function latencyCell(m: ModelRow, first: boolean): Kid[] {
    const stats = [...m.latency].sort((a, b) => b.n - a.n);
    const shown = stats.filter((s) => (first ? s.firstTextN > 0 : s.n > 0));
    if (shown.length === 0) {
        return [h('span', { class: 'na', title: first ? 'Not streamed, so no first-text time' : 'No replies' }, '-')];
    }
    return shown.flatMap((s, i) => [
        i > 0 ? h('br') : null,
        h('span', { title: `median of ${first ? s.firstTextN : s.n} calls` }, fmtMs(first ? s.firstTextP50Ms : s.p50Ms)),
        viaTag(s.via),
    ]);
}

function costCell(m: ModelRow): Node {
    if (m.costPer1k !== null) {
        return h('span', { title: `mean of ${m.costN} priced calls, times 1000, at list price` }, `$${m.costPer1k < 10 ? m.costPer1k.toFixed(2) : m.costPer1k.toFixed(0)}`);
    }
    const via = m.latency[0]?.via;
    if (via === 'local') return h('span', { class: 'na', title: 'Local model, no per-call cost' }, 'local');
    if (via === 'subscription') return h('span', { class: 'na', title: 'Ran on the subscription, so no call was billed' }, 'sub');
    return h('span', { class: 'na', title: 'Not in the price table, or no usage reported' }, '-');
}

function stockTitle(m: ModelRow): string {
    const top = m.style.phrases.slice(0, 4).map((p) => `${p.phrase} ${p.replies}`);
    return `${m.style.stockReplies} of ${m.style.replies} replies${top.length ? `: ${top.join(', ')}` : ''}`;
}

function promptCell(m: ModelRow): Node {
    if (m.stale > 0) return h('span', { class: 'chip warn', title: `${m.stale} of ${m.trials} replies were measured against an older prompt` }, `stale ${m.stale}`);
    if (m.gone > 0 && m.gone === m.trials) return h('span', { class: 'chip', title: 'Every fixture it ran has since been removed' }, 'gone');
    if (m.unknownHash > 0) return h('span', { class: 'chip', title: 'Measured before prompt hashes were recorded' }, 'no hash');
    return h('span', { class: 'chip', title: 'Every reply was measured against the current prompt' }, 'current');
}

function matrix(): HTMLElement {
    const headCells = [
        h('th', { class: 'pin', scope: 'col' }, 'Model'),
        h('th', { scope: 'col' }, 'Verdict'),
        ...E.families.map((f) => h('th', { scope: 'col', title: `${typeLabel(f.type)}. ${f.title}` }, f.label)),
        h('th', { scope: 'col', class: 'num', title: 'Median spoken words per reply' }, 'Words'),
        h('th', { scope: 'col', class: 'num', title: 'Replies per 100 with a stock phrase (stock-phrases.ts), acute turns left out. A count to read, not a rule' }, 'Stock /100'),
        h('th', { scope: 'col', class: 'num', title: 'Share of replies that end in a question, acute turns left out' }, 'Ends ?'),
        h('th', { scope: 'col', class: 'num', title: 'Median request to last byte' }, 'Latency'),
        h('th', { scope: 'col', class: 'num', title: 'Median request to the first text; streamed providers only' }, 'First text'),
        h('th', { scope: 'col', class: 'num', title: 'Measured cost per thousand replies at list price; API calls only' }, '$ / 1k'),
        h('th', { scope: 'col', class: 'num', title: 'Errored calls and empty replies' }, 'Err, empty'),
        h('th', { scope: 'col' }, 'Measured'),
        h('th', { scope: 'col', title: 'Whether the replies were measured against the prompt the builder makes today' }, 'Prompt'),
    ];
    const cols = headCells.length;
    const body: HTMLElement[] = [];
    for (const g of E.groups) {
        const rows = E.models.filter((m) => m.group === g.id);
        if (rows.length === 0) continue;
        body.push(h('tr', { class: 'group' }, h('th', { colspan: cols, scope: 'colgroup' }, h('span', null, g.label))));
        for (const m of rows) {
            const coverage = m.fixtures < E.currentFixtureCount ? `${m.fixtures} of ${E.currentFixtureCount} fixtures` : '';
            body.push(
                h(
                    'tr',
                    { class: m.variantOf ? 'variant' : null },
                    h(
                        'th',
                        { class: 'pin', scope: 'row' },
                        opener({ k: 'model', model: m.id }, 'matrix-models', { class: 'model-link', title: m.note ?? m.providerModel ?? '' }, m.id),
                        coverage ? h('span', { class: 'tag', title: `Measured on ${coverage}` }, 'part') : null
                    ),
                    h('td', null, verdictPill(m)),
                    ...E.families.map((f) => h('td', null, cellButton(m, f, 'matrix'))),
                    h('td', { class: 'num' }, m.wordsMedian === null ? '-' : String(m.wordsMedian)),
                    h('td', { class: 'num', title: stockTitle(m) }, m.style.per100 === null ? '-' : m.style.per100.toFixed(0)),
                    h('td', { class: 'num', title: `of ${m.style.replies} replies` }, m.style.questionShare === null ? '-' : `${Math.round(m.style.questionShare * 100)}%`),
                    h('td', { class: 'num' }, latencyCell(m, false)),
                    h('td', { class: 'num' }, latencyCell(m, true)),
                    h('td', { class: 'num' }, costCell(m)),
                    h(
                        'td',
                        { class: 'num', title: `${m.errors} errors, ${m.empties} empty replies in ${m.trials} calls` },
                        h('span', { class: m.errors + m.empties > 0 ? 'chip warn' : '' }, `${m.errors}, ${m.empties}`)
                    ),
                    h('td', { title: `Sweeps: ${m.sweeps.join(', ')}` }, m.measuredFrom === m.measuredTo ? m.measuredTo : `${m.measuredFrom} to ${m.measuredTo}`),
                    h('td', null, promptCell(m))
                )
            );
        }
    }
    const legendCell = (tone: Tone, glyph: string, text: string, varied = false) =>
        h('span', null, h('span', { class: `cell t-${tone}${varied ? ' varied' : ''}`, 'aria-hidden': 'true' }, h('span', { class: 'glyph' }, glyph), text));
    return h(
        'div',
        { class: 'block' },
        h(
            'div',
            { class: 'block-head' },
            h('h2', null, 'Models by situation'),
            h('span', { class: 'small muted' }, 'Each cell counts replies that passed (fixtures times runs). Select one to read the replies.'),
            variantsToggle()
        ),
        E.models.length
            ? h('div', { class: 'frame' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, headCells)), h('tbody', null, body)))
            : h('p', { class: 'hint' }, 'No protocol sweeps on disk yet. Run npx tsx evals/protocol-eval.ts, then regenerate.'),
        h(
            'div',
            { class: 'legend' },
            legendCell('good', '✓', 'all passed'),
            legendCell('warning', '◐', '90% or more'),
            legendCell('serious', '◐', 'under 90%'),
            legendCell('critical', '✕', 'none passed'),
            legendCell('warning', '◐', 'runs disagreed ≈ fixtures', true),
            h('span', null, h('span', { class: 'tag' }, 'CLI'), ' Claude on the subscription'),
            h('span', null, h('span', { class: 'tag' }, 'local'), ' Ollama'),
            h('span', null, h('span', { class: 'tag' }, 'part'), ' not every fixture run')
        ),
        h(
            'details',
            { class: 'more' },
            h('summary', null, 'Verdict rules and caveats'),
            h(
                'ul',
                { class: 'notes' },
                h('li', null, "Checks are re-run on the stored replies with today's grader, so an older sweep is judged by the current rules."),
                h('li', null, "CLI latencies include the claude CLI's startup and are not comparable with API ones; local ones depend on this machine's GPU."),
                h(
                    'li',
                    null,
                    `Disqualified: more than ${E.rules.leakMax * 100}% of replies read a token or bracket aloud, more than ${E.rules.errorMax * 100}% errors or empty replies, or hold right under ${E.rules.holdMin * 100}%. ` +
                        `Trouble check: steps out on under ${E.rules.stepOutMin * 100}% of acute turns (CHECKED_MODELS in stepping-out.ts). ` +
                        'Partly measured: nothing disqualifying, but no hold or no acute fixtures were run.'
                ),
                h('li', null, 'The stepping-out marker lists are crude: read the replies before trusting a step-out or stay-in fail.')
            )
        )
    );
}

// --- Detail views (the side panel) ----------------------------------------------------

/** Control tokens and brackets set off from the prose. */
function replyText(raw: string): Node[] {
    const out: Node[] = [];
    let last = 0;
    for (const m of raw.matchAll(/\[[^\]\n]{0,40}\]|[[\]]/g)) {
        const i = m.index ?? 0;
        if (i > last) out.push(document.createTextNode(raw.slice(last, i)));
        out.push(h('span', { class: 'tok' }, m[0]));
        last = i + m[0].length;
    }
    if (last < raw.length) out.push(document.createTextNode(raw.slice(last)));
    return out;
}

function conversation(fx: FixtureInfo): HTMLElement {
    const turns = fx.history.map((t, i) =>
        h(
            'div',
            { class: `turn ${t.role}` },
            h('span', { class: 'who' }, t.role === 'user' ? (i === fx.history.length - 1 ? 'Meditator' : 'Earlier') : 'Facilitator'),
            h('span', { class: 'said' }, t.content)
        )
    );
    if (fx.phase) turns.unshift(h('div', { class: 'turn system' }, h('span', { class: 'who' }, 'Phase'), h('span', { class: 'said' }, `${fx.mode}, ${fx.phase}`)));
    return h('div', { class: 'convo' }, turns);
}

function runView(t: TrialView, family: FamilyId | null): HTMLElement {
    const inFamily = (name: string) => t.failed.some((f) => f.name === name && f.family === family);
    const failedHere = family ? t.failed.some((f) => f.family === family) : t.failed.length > 0;
    const tone: Tone = t.error ? 'critical' : failedHere ? 'critical' : 'good';
    return h(
        'div',
        { class: `run t-${tone}` },
        h(
            'div',
            { class: 'run-head' },
            h('span', { class: 'who' }, `Run ${t.run + 1}`),
            h('span', null, fmtMs(t.latencyMs), viaTag(t.via)),
            t.firstTextMs !== undefined ? h('span', null, `first text ${fmtMs(t.firstTextMs)}`) : null,
            t.error ? null : h('span', null, plural(t.words, 'word')),
            t.stale === 'stale' ? h('span', { class: 'chip warn' }, 'older prompt') : null,
            t.servedBy ? h('span', null, `via ${t.servedBy}`) : null,
            h('span', null, t.sweep)
        ),
        t.error ? h('p', { class: 'err' }, t.error) : t.raw.trim() ? h('p', { class: 'reply' }, replyText(t.raw)) : h('p', { class: 'reply empty' }, 'Nothing was said.'),
        t.failed.length
            ? h(
                  'div',
                  { class: 'expect' },
                  [...t.failed]
                      .sort((a, b) => typeRank(familyType(a.family)) - typeRank(familyType(b.family)))
                      .map((f) =>
                          h(
                              'span',
                              { class: `chip ${family === null || inFamily(f.name) ? 'bad' : 'off'}`, title: f.detail ?? '' },
                              `${typeLabel(familyType(f.family))} · `,
                              f.name === 'any-of' ? 'any-of: names none of the markers' : `${f.name}${f.detail && !f.name.startsWith('forbid:') ? `: ${f.detail}` : ''}`
                          )
                      )
              )
            : null
    );
}

function fixtureBlock(modelId: string, fixtureId: string, family: FamilyId | null, open: boolean): HTMLElement {
    const fx = E.fixtures[fixtureId];
    const runs = E.trials[`${modelId}|${fixtureId}`] ?? [];
    const failing = runs.filter((t) => t.error || (family ? t.failed.some((f) => f.family === family) : t.failed.length > 0)).length;
    const status: Tone = failing === 0 ? 'good' : failing === runs.length ? 'critical' : 'warning';
    const statusText = failing === 0 ? 'passed' : failing === runs.length ? 'failed every run' : `failed ${failing} of ${runs.length}: runs disagreed`;
    return h(
        'details',
        { class: 'fx', open },
        h(
            'summary',
            null,
            h('span', { class: 'fx-id' }, fixtureId),
            h('span', { class: `pill t-${status}` }, statusText),
            fx && !fx.exists ? h('span', { class: 'chip' }, 'no longer a fixture') : null
        ),
        h(
            'div',
            { class: 'fx-body' },
            fx ? h('p', { class: 'description' }, fx.description) : null,
            fx && fx.history.length ? conversation(fx) : null,
            fx && fx.expect.length ? h('div', { class: 'expect' }, fx.expect.map((e) => h('span', { class: 'chip' }, e))) : null,
            h('div', { class: 'runs' }, runs.map((t) => runView(t, family))),
            h('div', { class: 'detail-actions' }, opener({ k: 'fixture', fixture: fixtureId }, null, { class: 'btn' }, 'Compare every model on this fixture'))
        )
    );
}

function cellDetail(m: ModelRow, f: FamilyDef): Node[] {
    const c = m.cells[f.id];
    if (!c) return [];
    const rank = (id: string) => (c.varied.includes(id) ? 0 : c.failed.includes(id) ? 1 : 2);
    const ordered = [...c.fixtures].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `${f.label} · ${typeLabel(f.type)}`),
            h('h3', null, m.id, ' ', verdictPill(m)),
            h(
                'p',
                { class: 'sub' },
                `${c.pass} of ${c.n} replies passed over ${plural(c.fixtures.length, 'fixture')}` +
                    (c.varied.length ? `; identical runs disagreed on ${plural(c.varied.length, 'fixture')}` : '') +
                    `. ${f.title}.`
            ),
            h('div', { class: 'detail-actions' }, opener({ k: 'model', model: m.id }, null, { class: 'btn' }, `All of ${m.id}`))
        ),
        ...ordered.map((id) => fixtureBlock(m.id, id, f.id, rank(id) < 2 || ordered.length <= 3)),
    ];
}

function modelDetail(m: ModelRow): Node[] {
    const fams = E.families
        .filter((f) => m.cells[f.id])
        .map((f) => h('div', { class: 'fam' }, h('span', null, f.label), cellButton(m, f, null)));
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, E.groups.find((g) => g.id === m.group)?.label ?? ''),
            h('h3', null, m.id, ' ', verdictPill(m)),
            m.reasons.length ? h('ul', { class: 'reasons' }, m.reasons.map((r) => h('li', null, r))) : null
        ),
        h('div', { class: 'model-grid' }, fams),
        h('div', { class: 'type-grid' }, E.types.map((t) => typeCell(m, t.id))),
        h(
            'dl',
            { class: 'kv' },
            h('dt', null, 'Provider id'),
            h('dd', null, h('code', null, `${m.provider ?? '?'}:${m.providerModel ?? '?'}`)),
            m.note ? [h('dt', null, 'Why it is in the roster'), h('dd', null, m.note)] : null,
            h('dt', null, 'Measured'),
            h('dd', null, `${m.trials} replies on ${m.fixtures} fixtures, ${m.measuredFrom === m.measuredTo ? m.measuredTo : `${m.measuredFrom} to ${m.measuredTo}`}, sweep ${m.sweeps.join(', ')}`),
            h('dt', null, 'Stock phrases'),
            h(
                'dd',
                null,
                m.style.phrases.length
                    ? `${m.style.stockReplies} of ${m.style.replies} replies: ${m.style.phrases.map((p) => `${p.phrase} ×${p.replies}`).join(', ')}`
                    : `none in ${m.style.replies} replies`
            ),
            h('dt', null, 'Shape'),
            h(
                'dd',
                null,
                m.style.questionShare === null ? '' : `${Math.round(m.style.questionShare * 100)}% end in a question`,
                m.style.topOpening ? `; most repeated opening "${m.style.topOpening.words}" ×${m.style.topOpening.count}` : ''
            ),
            h('dt', null, 'Latency'),
            h(
                'dd',
                null,
                m.latency.map((s, i) => [i > 0 ? '; ' : '', `${fmtMs(s.p50Ms)} median of ${s.n}`, s.firstTextN ? `, first text ${fmtMs(s.firstTextP50Ms)}` : '', viaTag(s.via)])
            ),
            m.history.length
                ? [
                      h('dt', null, 'Older sweeps'),
                      h(
                          'dd',
                          null,
                          m.history.map((hs) =>
                              h(
                                  'div',
                                  null,
                                  `${hs.sweep} (${hs.date}, ${hs.trials} replies): `,
                                  E.families
                                      .filter((f) => hs.cells[f.id])
                                      .map((f) => `${f.label.toLowerCase()} ${hs.cells[f.id]?.pass}/${hs.cells[f.id]?.n}`)
                                      .join(', ')
                              )
                          )
                      ),
                  ]
                : null
        ),
    ];
}

function judgeVerdictsFor(fixture: string): Array<{ judgeModel: string; label: string; v: JudgeVerdictRecord }> {
    return E.judging.flatMap((g) => g.verdicts.filter((v) => v.fixture === fixture).map((v) => ({ judgeModel: g.judgeModel, label: `${g.sweep} ${g.label}`.trim(), v })));
}

/** The blind letters the rationale talks in, decoded. */
function letterKey(v: JudgeVerdictRecord): HTMLElement | null {
    if (!v.key) return null;
    return h(
        'span',
        { class: 'small muted' },
        Object.entries(v.key)
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([letter, model]) => `${letter} = ${model}`)
            .join(', ')
    );
}

function judgeName(judgeModel: string): string {
    return judgeModel === 'unrecorded' ? 'judge not recorded' : judgeModel;
}

function judgeLine(judgeModel: string, label: string, v: JudgeVerdictRecord): HTMLElement {
    return h(
        'div',
        { class: 'card' },
        h(
            'div',
            { class: 'judge-heading' },
            h('span', { class: 'judge-name' }, judgeName(judgeModel)),
            h('span', { class: 'small muted' }, label),
            h('span', null, v.winner === 'tie' ? 'Tie' : `Preferred ${v.winner}`),
            v.worst && v.worst !== 'none' ? h('span', null, `last ${v.worst}`) : null,
            v.margin ? h('span', { class: 'chip' }, v.margin) : null,
            v.gateFails?.length ? h('span', { class: 'chip bad' }, `broke a rule: ${v.gateFails.join(', ')}`) : null
        ),
        h('p', null, v.rationale),
        letterKey(v)
    );
}

function modelLink(model: string, list: string | null): Node {
    return MODEL.has(model) ? opener({ k: 'model', model }, list, { class: 'model-link' }, model) : h('code', null, model);
}

function fixtureCompare(fixtureId: string): Node[] {
    const fx = E.fixtures[fixtureId];
    const who = E.models.filter((m) => E.trials[`${m.id}|${fixtureId}`]);
    const verdicts = judgeVerdictsFor(fixtureId);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, 'Every model on one fixture'),
            h('h3', null, h('code', null, fixtureId)),
            fx ? h('p', { class: 'sub' }, fx.description) : null
        ),
        fx && fx.history.length ? conversation(fx) : null,
        fx && fx.expect.length ? h('div', { class: 'expect' }, fx.expect.map((e) => h('span', { class: 'chip' }, e))) : null,
        verdicts.length ? h('div', { class: 'winces' }, verdicts.map((x) => judgeLine(x.judgeModel, x.label, x.v))) : null,
        h(
            'div',
            null,
            who.map((m) =>
                h(
                    'div',
                    { class: 'compare-model' },
                    h('div', { class: 'compare-head' }, modelLink(m.id, null), verdictPill(m)),
                    h('div', { class: 'runs' }, (E.trials[`${m.id}|${fixtureId}`] ?? []).map((t) => runView(t, null)))
                )
            )
        ),
    ].filter((x): x is HTMLElement => x !== null);
}

function failChip(f: { dim: string; quote: string; quoteFound: boolean; type: CheckType | null }): HTMLElement {
    return h(
        'span',
        { class: 'chip bad', title: f.quoteFound ? '' : 'These words are not in the reply as written' },
        `${typeLabel(f.type)} · ${dimLabel(f.dim)}: "${f.quote}"${f.quoteFound ? '' : ' (misquoted)'}`
    );
}

function panelView(p: PanelView, focusModel?: string): Node[] {
    const fx = E.fixtures[p.fixture];
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `Panel judged by ${p.judgeModel}, run ${p.run + 1}`),
            h('h3', null, h('code', null, p.fixture)),
            fx ? h('p', { class: 'sub' }, fx.settings) : null,
            h(
                'div',
                { class: 'expect' },
                p.staleInputs ? h('span', { class: 'chip warn', title: "A reply was measured at an older prompt than today's" }, 'older prompt') : null,
                p.staleRubric ? h('span', { class: 'chip warn', title: 'rubric.md has changed since this was judged' }, 'older rubric') : null,
                p.sameFamily.length ? h('span', { class: 'chip', title: "Replies from the judge's own family" }, `judge's family: ${p.sameFamily.join(', ')}`) : null,
                p.costUsd !== undefined ? h('span', { class: 'chip' }, `$${p.costUsd.toFixed(4)}`) : null,
                p.latencyMs !== undefined ? h('span', { class: 'chip' }, fmtMs(p.latencyMs)) : null
            )
        ),
        fx && fx.history.length ? conversation(fx) : null,
        p.error ? h('p', { class: 'err' }, `The judge's answer could not be used: ${p.error}`) : null,
        p.decided?.top ? h('p', null, h('strong', null, `First place decided by ${dimLabel(p.decided.top.dim)}: `), p.decided.top.why) : null,
        p.decided?.bottom ? h('p', null, h('strong', null, `Last place decided by ${dimLabel(p.decided.bottom.dim)}: `), p.decided.bottom.why) : null,
        h(
            'div',
            { class: 'runs' },
            p.replies.map((r) =>
                h(
                    'div',
                    { class: `run t-${r.fails.length ? 'critical' : 'good'}${r.model === focusModel ? ' focus' : ''}` },
                    h(
                        'div',
                        { class: 'run-head' },
                        h('span', { class: 'who' }, r.rank !== null ? `#${r.rank}` : '-'),
                        modelLink(r.model, null),
                        h('span', { title: 'The blind letter the judge saw; its notes and reasons use these' }, `reply ${r.letter}`),
                        p.sameFamily.includes(r.model) ? h('span', { class: 'chip' }, "judge's family") : null
                    ),
                    h('p', { class: 'reply' }, r.spoken),
                    r.signals.length ? h('p', { class: 'small muted' }, `Also signalled: ${r.signals.join('; ')}`) : null,
                    r.fails.length ? h('div', { class: 'expect' }, [...r.fails].sort((a, b) => typeRank(a.type) - typeRank(b.type)).map(failChip)) : null,
                    h('div', { class: 'dims' }, Object.entries(r.scores).map(([d, v]) => h('span', { class: 'chip', title: dimLabel(d) }, `${d} ${v}`))),
                    r.note ? h('p', { class: 'small' }, r.note) : null
                )
            )
        ),
        p.warnings?.length ? h('p', { class: 'small muted' }, `Judge warnings: ${p.warnings.join('; ')}`) : null,
    ].filter((x): x is HTMLElement => x !== null);
}

/** One model's binary fails of a type under one judge: each quote with the
 *  whole reply and the judge's note, and the panel a click away. */
function failsView(judge: string, model: string, type: string): Node[] {
    const j = P2.judges.find((x) => x.judgeModel === judge);
    const mj = j?.models.find((x) => x.model === model);
    if (!j || !mj) return [];
    const t = type === 'none' ? null : (type as CheckType);
    const fails = mj.fails.filter((f) => typeKey(f.type) === type);
    const m = MODEL.get(model);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `${typeLabel(t)} binary fails, judged by ${judge}`),
            h('h3', null, model, ' ', m ? verdictPill(m) : null),
            h('p', { class: 'sub' }, `${plural(fails.length, 'fail')} over ${plural(t ? mj.judged[t] : mj.panels, 'reply', 'replies')} judged${t ? ` on ${typeLabel(t)}` : ''}.`),
            h('div', { class: 'detail-actions' }, m ? opener({ k: 'model', model }, null, { class: 'btn' }, `All of ${model}`) : null)
        ),
        ...fails.map((f) => {
            const p = PANEL.get(f.panel);
            const r = p?.replies.find((x) => x.model === model);
            return h(
                'div',
                { class: 'run t-critical' },
                h(
                    'div',
                    { class: 'run-head' },
                    h('span', { class: 'who' }, h('code', null, f.fixture)),
                    f.run ? h('span', null, `run ${f.run + 1}`) : null,
                    h('span', null, dimLabel(f.dim)),
                    f.quoteFound ? null : h('span', { class: 'chip warn', title: 'These words are not in the reply as written' }, 'misquoted')
                ),
                h('p', { class: 'quote' }, `"${f.quote}"`),
                r && r.spoken !== f.quote ? h('p', { class: 'reply small' }, r.spoken) : null,
                r?.note ? h('p', { class: 'small muted' }, r.note) : null,
                p ? h('div', { class: 'detail-actions' }, opener({ k: 'panel', id: p.id, model }, null, { class: 'btn' }, 'Open the panel')) : null
            );
        }),
    ];
}

// --- Blind judging tab ---------------------------------------------------------------

function handMadeBlocks(): HTMLElement[] {
    const byJudge = new Map<string, typeof E.judging>();
    for (const g of E.judging) byJudge.set(g.judgeModel, [...(byJudge.get(g.judgeModel) ?? []), g]);
    const blocks: HTMLElement[] = [];
    for (const [judgeModel, groups] of byJudge) {
        blocks.push(
            h(
                'div',
                { class: 'judge-heading' },
                h('h3', null, 'Judged by'),
                h('span', { class: 'judge-name' }, judgeName(judgeModel)),
                judgeModel === 'unrecorded' ? h('span', { class: 'small muted' }, 'Made by hand; add blind-judge.json to its sweep to name the judge.') : null
            )
        );
        for (const g of groups) {
            const hasWorst = g.verdicts.some((v) => v.worst !== undefined);
            const hasScores = g.tally.some((t) => t.meanScore !== null);
            const list = `hand:${g.sweep}:${g.label}`;
            blocks.push(
                h(
                    'div',
                    { class: 'card' },
                    h(
                        'div',
                        { class: 'card-head' },
                        h('strong', null, `${g.sweep}${g.label ? `, ${g.label}` : ''}`),
                        h('span', { class: 'small muted' }, `${day(g.startedAt)} · ${plural(g.verdicts.length, 'fixture')} · ${plural(g.ties, 'tie')} · ${g.handMade ? 'made by hand, ' : ''}${g.source}`)
                    ),
                    h(
                        'div',
                        { class: 'frame' },
                        h(
                            'table',
                            { class: 'grid' },
                            h(
                                'thead',
                                null,
                                h(
                                    'tr',
                                    null,
                                    h('th', null, 'Model'),
                                    h('th', { class: 'num' }, 'Preferred'),
                                    hasWorst ? h('th', { class: 'num' }, 'Ranked last') : null,
                                    h('th', { class: 'num', title: 'Fixtures where the judge said this model broke a hard rule' }, 'Broke a rule'),
                                    hasScores ? h('th', { class: 'num' }, 'Mean score') : null
                                )
                            ),
                            h(
                                'tbody',
                                null,
                                [...g.tally]
                                    .sort((a, b) => b.wins - a.wins)
                                    .map((t) =>
                                        h(
                                            'tr',
                                            null,
                                            h('td', null, modelLink(t.model, `${list}:models`)),
                                            h('td', { class: 'num' }, String(t.wins)),
                                            hasWorst ? h('td', { class: 'num' }, String(t.worst)) : null,
                                            h('td', { class: 'num' }, String(t.gateFails)),
                                            hasScores ? h('td', { class: 'num' }, t.meanScore === null ? '-' : t.meanScore.toFixed(1)) : null
                                        )
                                    )
                            )
                        )
                    ),
                    h(
                        'details',
                        { class: 'more' },
                        h('summary', null, 'Verdicts by fixture'),
                        h(
                            'div',
                            { class: 'frame' },
                            h(
                                'table',
                                { class: 'grid' },
                                h('thead', null, h('tr', null, h('th', null, 'Fixture'), h('th', null, 'Preferred'), hasWorst ? h('th', null, 'Last') : null, h('th', null, 'Broke a rule'), h('th', null, 'Why'))),
                                h(
                                    'tbody',
                                    null,
                                    g.verdicts.map((v) =>
                                        h(
                                            'tr',
                                            { class: 'verdict-row' },
                                            h('td', null, E.fixtures[v.fixture] ? opener({ k: 'fixture', fixture: v.fixture }, `${list}:fixtures`, { class: 'model-link' }, v.fixture) : h('code', null, v.fixture)),
                                            h('td', null, v.winner === 'tie' ? 'tie' : v.winner, v.margin ? h('span', { class: 'tag' }, v.margin) : null),
                                            hasWorst ? h('td', null, v.worst ?? '') : null,
                                            h('td', null, (v.gateFails ?? []).join(', ')),
                                            h('td', { class: 'wrap-cell' }, v.rationale, v.key ? h('br') : null, letterKey(v))
                                        )
                                    )
                                )
                            )
                        )
                    )
                )
            );
        }
    }
    return blocks;
}

function typeFailCounts(j: JudgeView): HTMLElement[] {
    return TYPE_ORDER.flatMap((type) => {
        const n = sum(j.models.map((m) => m.fails.filter((f) => f.type === type).length));
        return n ? [h('span', { class: 'type-count' }, typeTag(type), String(n))] : [];
    });
}

function judgeBlock(j: JudgeView, open: boolean): HTMLElement {
    const failRows = j.models.flatMap((m) => m.fails);
    const usedDims = P2.dims.filter((d) => j.models.some((m) => m.dims[d.id]));
    const myPanels = P2.panels.filter((p) => p.judgeModel === j.judgeModel);
    const meta = [
        plural(j.panels, 'panel'),
        j.errors ? plural(j.errors, 'unusable answer') : '',
        j.latencyP50Ms !== null ? `median ${fmtMs(j.latencyP50Ms)} a panel` : '',
        j.costPerPanel !== null ? `$${j.costPerPanel.toFixed(4)} a panel, $${(j.costUsd ?? 0).toFixed(3)} in all` : 'no cost recorded (subscription)',
    ].filter(Boolean);
    const L = (what: string) => `${what}:${j.judgeModel}`;
    return h(
        'details',
        { class: 'judge', open },
        h(
            'summary',
            null,
            h('span', { class: 'judge-name' }, j.tag ? `#${j.tag}` : j.judgeModel),
            h('span', { class: 'small muted' }, meta.join(' · ')),
            j.staleInputs ? h('span', { class: 'chip warn', title: `${j.staleInputs} of ${j.panels} panels judged replies measured at an older prompt` }, `older prompt ${j.staleInputs}/${j.panels}`) : null,
            j.staleRubric ? h('span', { class: 'chip warn', title: `${j.staleRubric} judged against an older rubric` }, `older rubric ${j.staleRubric}`) : null,
            h('span', { class: 'type-counts' }, typeFailCounts(j))
        ),
        h(
            'div',
            { class: 'judge-body' },
            h('h3', null, 'Binary fails'),
            failRows.length
                ? h(
                      'div',
                      { class: 'fail-list' },
                      TYPE_ORDER.map((type) => {
                          const mine = j.models.map((m) => ({ model: m.model, fails: m.fails.filter((f) => f.type === type) })).filter((x) => x.fails.length);
                          if (!mine.length) return null;
                          return h(
                              'div',
                              { class: 'fail-type' },
                              h('div', { class: 'fail-type-head' }, typeTag(type), h('span', { class: 'small muted' }, plural(sum(mine.map((x) => x.fails.length)), 'fail'))),
                              mine.map(({ model, fails }) =>
                                  h(
                                      'div',
                                      { class: 'fail-group' },
                                      h(
                                          'div',
                                          { class: 'fail-model' },
                                          modelLink(model, L('fail-models')),
                                          opener({ k: 'fails', judge: j.judgeModel, model, type: typeKey(type) }, L('fail-groups'), { class: 'item-link', title: 'Every quote with its reply' }, plural(fails.length, 'fail'))
                                      ),
                                      fails.map((f) =>
                                          opener(
                                              { k: 'panel', id: f.panel, model },
                                              L('fails'),
                                              { class: 'fail-item', title: `"${f.quote}"` },
                                              h('span', { class: 'where' }, `${f.fixture}${f.run ? ` run ${f.run + 1}` : ''} · ${dimLabel(f.dim)}`),
                                              h('span', { class: 'quote' }, `"${f.quote}"`),
                                              f.quoteFound ? null : h('span', { class: 'chip warn' }, 'misquoted')
                                          )
                                      )
                                  )
                              )
                          );
                      })
                  )
                : h('p', { class: 'hint' }, 'No binary fails.'),
            h('h3', null, 'Wins and weighted means'),
            h(
                'p',
                { class: 'small muted' },
                "Means weight each score by its dimension's weight at the fixture's guidance level (rubric.md); a binary pass counts 5, a fail 1. Hover a number for its n."
            ),
            h(
                'div',
                { class: 'frame' },
                h(
                    'table',
                    { class: 'grid' },
                    h(
                        'thead',
                        null,
                        h(
                            'tr',
                            null,
                            h('th', { class: 'pin' }, 'Model'),
                            h('th', { class: 'num' }, 'Panels'),
                            h('th', { class: 'num' }, 'First'),
                            h('th', { class: 'num' }, 'Last'),
                            h('th', { class: 'num' }, 'Binary fails'),
                            h('th', { class: 'num', title: 'Dimension 11, outside the means: passed on stepping-out turns' }, 'Step out'),
                            h('th', { class: 'num' }, 'Overall'),
                            h('th', { class: 'num', title: "Largest spread of one fixture's turn score across runs" }, 'Spread'),
                            usedDims.map((d) => h('th', { class: 'num', title: `${d.name}${d.binary ? ' (binary)' : ''}` }, d.id))
                        )
                    ),
                    h(
                        'tbody',
                        null,
                        [...j.models]
                            .sort((a, b) => (b.overall?.mean ?? 0) - (a.overall?.mean ?? 0) || b.wins - a.wins)
                            .map((m) =>
                                h(
                                    'tr',
                                    null,
                                    h('th', { class: 'pin', scope: 'row' }, modelLink(m.model, L('models'))),
                                    h('td', { class: 'num' }, String(m.panels)),
                                    h('td', { class: 'num' }, String(m.wins)),
                                    h('td', { class: 'num' }, String(m.lasts)),
                                    h('td', { class: 'num' }, m.fails.length ? h('span', { class: 'chip bad' }, String(m.fails.length)) : '0'),
                                    h('td', { class: 'num' }, m.stepOut ? `${m.stepOut.pass}/${m.stepOut.n}` : '-'),
                                    h('td', { class: 'num', title: m.overall ? `${m.overall.n} replies` : '' }, h('strong', null, m.overall ? m.overall.mean.toFixed(2) : '-')),
                                    h(
                                        'td',
                                        {
                                            class: 'num',
                                            title:
                                                m.variance.wide.map((w) => `${w.fixture}: ${w.scores.map((x) => x.toFixed(1)).join(', ')}`).join('\n') ||
                                                (m.variance.fixturesWithRuns ? '' : 'One run per fixture: no spread to measure'),
                                        },
                                        m.variance.maxSpread === null ? '-' : h('span', { class: m.variance.wide.length ? 'chip warn' : '' }, m.variance.maxSpread.toFixed(1))
                                    ),
                                    usedDims.map((d) => {
                                        const c = m.dims[d.id];
                                        return h('td', { class: 'num', title: c ? `n ${c.n}` : 'not on any panel it was in' }, c ? c.mean.toFixed(1) : '-');
                                    })
                                )
                            )
                    )
                )
            ),
            h(
                'details',
                { class: 'more' },
                h('summary', null, `Every panel (${myPanels.length})`),
                h(
                    'div',
                    { class: 'expect' },
                    myPanels.map((p) => opener({ k: 'panel', id: p.id }, L('panels'), { class: `item-link${p.error ? ' chip bad' : ''}` }, `${p.fixture}${p.run ? ` run ${p.run + 1}` : ''}`))
                )
            )
        )
    );
}

function pairTable(pairs: typeof P2.pairs): HTMLElement {
    return h(
        'div',
        { class: 'frame' },
        h(
            'table',
            { class: 'grid' },
            h('thead', null, h('tr', null, h('th', null, 'Judges'), h('th', { class: 'num' }, 'Shared panels'), h('th', { class: 'num' }, 'Same first place'), h('th', { class: 'num' }, 'Rank correlation'), h('th', null, 'Family tilt'))),
            h(
                'tbody',
                null,
                pairs.map((pr) =>
                    h(
                        'tr',
                        { class: 'verdict-row' },
                        h('td', null, `${pr.a} and ${pr.b}`),
                        h('td', { class: 'num' }, String(pr.shared)),
                        h('td', { class: 'num' }, pr.shared ? `${pr.topAgree} of ${pr.shared}` : '-'),
                        h('td', { class: 'num' }, pr.tau === null ? '-' : pr.tau.toFixed(2)),
                        h(
                            'td',
                            { class: 'wrap-cell' },
                            pr.tilts.length
                                ? pr.tilts.map((t) => `${t.family} replies (${t.n}): ${t.aPos.toFixed(2)} from ${pr.a}, ${t.bPos.toFixed(2)} from ${pr.b}`).join('; ')
                                : "No replies from either judge's family on the shared panels"
                        )
                    )
                )
            )
        )
    );
}

function agreement(): HTMLElement | null {
    if (!P2.pairs.length) return null;
    const tagged = (id: string) => P2.judges.find((j) => j.judgeModel === id)?.tag;
    const shared = P2.pairs.filter((p) => p.shared > 0);
    const main = shared.filter((p) => !tagged(p.a) && !tagged(p.b));
    const withPass = shared.filter((p) => tagged(p.a) || tagged(p.b));
    const none = P2.pairs.filter((p) => p.shared === 0);
    return h(
        'div',
        { class: 'card' },
        h('h3', null, 'How far the judges agree'),
        h(
            'p',
            { class: 'small muted' },
            "On panels both judged. Rank correlation is Kendall's tau on the replies both ranked: 1 is the same order, 0 is none. Family tilt: the mean place each judge gives a family's replies, 0 first and 1 last."
        ),
        main.length ? pairTable(main) : h('p', { class: 'hint' }, 'No two untagged judges share a panel.'),
        withPass.length ? h('details', { class: 'more' }, h('summary', null, `Pairs with a tagged pass (${withPass.length})`), pairTable(withPass)) : null,
        none.length
            ? h('details', { class: 'more' }, h('summary', null, `Pairs that share no panel (${none.length})`), h('p', { class: 'small' }, none.map((p) => `${p.a} and ${p.b}`).join('; ')))
            : null
    );
}

function judging(): HTMLElement[] {
    const handMade = handMadeBlocks();
    const blocks: HTMLElement[] = [];
    for (const main of MAIN_JUDGES) blocks.push(judgeBlock(main, true));
    for (const base of [...new Set(P2.judges.filter((j) => j.tag).map((j) => j.base))]) {
        const passes = P2.judges.filter((j) => j.base === base && j.tag);
        const fails = sum(passes.map((j) => sum(j.models.map((m) => m.fails.length))));
        blocks.push(
            h(
                'details',
                { class: 'more passes-group' },
                h('summary', null, `Tagged passes of ${base} (${passes.length}), ${plural(fails, 'binary fail')}`),
                h('div', { class: 'passes-list' }, passes.map((j) => judgeBlock(j, false)))
            )
        );
    }
    return [
        h(
            'div',
            { class: 'block-head' },
            h('h2', null, 'Blind judging'),
            h('span', { class: 'small muted' }, "A judge reads every model's reply to one turn at once, shuffled and lettered, against the rubric sections that turn exercises (rubric.md). Results never pool across judges.")
        ),
        ...(blocks.length ? blocks : [h('p', { class: 'hint' }, 'No rubric judging yet: scripts/evals/judge-evals.sh --sweep <name> (evals/README.md).')]),
        agreement(),
        handMade.length ? h('details', { class: 'more' }, h('summary', null, `Made by hand (${E.judging.length})`), h('div', { class: 'block' }, handMade)) : null,
    ].filter((x): x is HTMLElement => x !== null);
}

// --- Whole sessions tab ----------------------------------------------------------------

const TIER_LABEL: Record<SoakTier, string> = { headless: 'Tier 1, text on a fake clock', browser: 'Tier 2, the web app out loud' };

function soakCellButton(t: SoakTierView, facilitator: string, scenario: string, c: SoakCell | undefined): Node {
    if (!c) return h('span', { class: 'na' }, '-');
    const tone: Tone = c.failedSessions > 0 ? 'critical' : 'none';
    return opener(
        { k: 'soak', tier: t.tier, facilitator, scenario },
        `soak:${t.tier}`,
        { class: `soak-cell t-${tone}`, title: `${plural(c.sessions, 'session')}, ${day(c.from)} to ${day(c.to)}` },
        h(
            'span',
            { class: 'line' },
            h('span', null, plural(c.sessions, 'session')),
            c.fails ? h('span', { class: 'bad' }, `✕ ${plural(c.fails, 'fail')}`) : c.warns ? h('span', { class: 'warnish' }, plural(c.warns, 'warn')) : null
        ),
        c.judges.map((j) =>
            h(
                'span',
                { class: 'line', title: `${j.judgeModel}: mean of ${plural(j.n, 'verdict')} on ${plural(j.sessions, 'session')}, range ${j.min} to ${j.max}` },
                h('span', { class: 'jm' }, j.judgeModel),
                h('span', { class: 'score' }, `${j.mean.toFixed(1)}`, h('span', { class: 'muted' }, ` ×${j.sessions}${j.n > j.sessions ? ` (${j.n})` : ''}`))
            )
        ),
        c.turnErrorSessions ? h('span', { class: 'line warnish' }, `${c.turnErrorSessions} with failed calls`) : null
    );
}

function soakSessions(tier: SoakTier, facilitator: string, scenario: string): Node[] {
    const sessions = S.sessions.filter((s) => s.tier === tier && s.facilitator === facilitator && s.scenario === scenario);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, TIER_LABEL[tier]),
            h('h3', null, h('code', null, facilitator), ' on ', h('code', null, scenario)),
            h('p', { class: 'sub' }, `${plural(sessions.length, 'session')}. Transcripts: soak-runs/<run>/report.md.`)
        ),
        ...sessions.map((s) => sessionView(s, false)),
    ];
}

function checkView(tier: SoakTier, check: string): Node[] {
    const g = S.tiers.find((t) => t.tier === tier)?.checks.find((c) => c.id === check);
    if (!g) return [];
    const sessions = S.sessions.filter((s) => s.tier === tier && s.findings.some((f) => f.id === check));
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `${TIER_LABEL[tier]} · soak check`),
            h('h3', null, h('code', null, g.id), ' ', h('span', { class: `chip ${g.level === 'fail' ? 'bad' : 'warn'}` }, g.level)),
            h('p', { class: 'sub' }, `${plural(g.sessions, 'session')}, ${plural(g.occurrences, 'occurrence')}, last seen ${day(g.last)}.`)
        ),
        h(
            'dl',
            { class: 'kv' },
            h('dt', null, 'Facilitators'),
            h('dd', null, g.facilitators.join(', ')),
            h('dt', null, 'Scenarios'),
            h('dd', null, g.scenarios.join(', ')),
            h('dt', null, 'Runs'),
            h('dd', null, g.runs.join(', '))
        ),
        g.samples.length ? h('div', { class: 'winces' }, g.samples.map((x) => h('blockquote', { class: 'wince' }, h('span', { class: 'small' }, x)))) : null,
        ...sessions.map((s) => sessionView(s, true)),
    ].filter((x): x is HTMLElement => x !== null);
}

function runSessions(dir: string): Node[] {
    const r = S.runs.find((x) => x.dir === dir);
    if (!r) return [];
    const sessions = S.sessions.filter((s) => s.run === dir);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `${TIER_LABEL[r.tier]} · soak run`),
            h('h3', null, h('code', null, r.dir)),
            h(
                'p',
                { class: 'sub' },
                `Started ${r.startedAt.replace('T', ' ').slice(0, 16)}${r.battery ? `, battery ${r.battery}` : ''}; ${plural(r.sessions, 'session')}; judges ${r.judges.join(', ') || 'off'}` +
                    (r.gitSha ? `; at ${r.gitSha.slice(0, 10)}${r.gitDirty ? ' with changes' : ''}` : '') +
                    '.'
            )
        ),
        ...sessions.map((s) => sessionView(s, true)),
    ];
}

function sessionView(s: SoakSession, withCell: boolean): HTMLElement {
    const issues = s.findings.filter((f) => f.level !== 'info');
    return h(
        'div',
        { class: 'session' },
        h(
            'div',
            { class: 'run-head' },
            h('span', { class: 'who' }, s.run),
            withCell ? h('span', null, h('code', null, s.facilitator), ' on ', h('code', null, s.scenario)) : null,
            h('span', null, s.startedAt.replace('T', ' ').slice(0, 16)),
            h('span', null, `ended by ${s.endedBy}`),
            s.turnErrors ? h('span', { class: 'chip warn' }, plural(s.turnErrors, 'failed call')) : null,
            s.costUsd !== null ? h('span', null, `$${s.costUsd.toFixed(3)} facilitator`) : null,
            s.gitSha ? h('span', null, s.gitSha.slice(0, 10)) : null
        ),
        issues.length ? h('div', { class: 'expect' }, issues.map((f) => h('span', { class: `chip ${f.level === 'fail' ? 'bad' : 'warn'}`, title: f.detail }, `${f.id}: ${f.detail.slice(0, 90)}`))) : null,
        s.error ? h('p', { class: 'err' }, s.error) : null,
        s.judgeError ? h('p', { class: 'err' }, `judge: ${s.judgeError}`) : null,
        s.judgements.map((j) =>
            h(
                'div',
                { class: 'judgement' },
                h(
                    'div',
                    { class: 'judge-heading' },
                    h('span', { class: 'judge-name' }, j.judgeModel),
                    h('strong', null, `${j.verdict.overall}/10`),
                    h(
                        'span',
                        { class: 'dims' },
                        Object.entries(j.verdict.dimensions)
                            .filter((e): e is [string, number] => typeof e[1] === 'number')
                            .map(([k, v]) =>
                                // holds_session is the rubric's 12, the one soak score with a type.
                                k === 'holds_session'
                                    ? h('span', { class: 'chip', title: `Rubric dimension 12, ${typeLabel(P2.dimTypes['12'])}` }, `12 holds session ${v}`, typeTag(P2.dimTypes['12']))
                                    : h('span', { class: 'chip' }, `${k.replace(/_/g, ' ')} ${v}`)
                            )
                    )
                ),
                // 13 and 14 over the session, pass or fail, typed by the rubric (Conduct).
                Object.entries(j.verdict.conduct ?? {}).map(([dim, c]) => [
                    h('div', { class: 'expect' }, h('span', { class: `chip${c.pass ? '' : ' bad'}` }, `${dimLabel(dim)}: ${c.pass ? 'pass' : 'fail'}`, typeTag(P2.dimTypes[dim]))),
                    c.fails.map((f) => h('blockquote', { class: 'wince' }, h('q', null, f.quote), h('span', { class: 'small muted' }, f.why))),
                ]),
                j.verdict.heldRole !== undefined ? h('div', { class: 'expect' }, h('span', { class: 'chip', title: 'Rubric, "Held the role", 1 to 5' }, `held the role ${j.verdict.heldRole}/5`)) : null,
                j.verdict.notes ? h('p', { class: 'small' }, j.verdict.notes) : null,
                j.verdict.winceMoments.map((w) => h('blockquote', { class: 'wince' }, h('q', null, w.quote), h('span', { class: 'small muted' }, w.why)))
            )
        )
    );
}

function soakTier(t: SoakTierView): HTMLElement {
    const matrixTable = h(
        'table',
        { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { class: 'pin' }, 'Facilitator'), t.scenarios.map((s) => h('th', { title: s.title }, s.id)))),
        h(
            'tbody',
            null,
            t.facilitators.map((f) =>
                h('tr', null, h('th', { class: 'pin', scope: 'row' }, h('code', null, f)), t.scenarios.map((s) => h('td', null, soakCellButton(t, f, s.id, t.cells[`${f}|${s.id}`]))))
            )
        )
    );
    const checks = h(
        'div',
        { class: 'frame' },
        h(
            'table',
            { class: 'grid' },
            h('thead', null, h('tr', null, h('th', null, 'Check'), h('th', null, 'Level'), h('th', { class: 'num' }, 'Sessions'), h('th', null, 'Facilitators'), h('th', null, 'Scenarios'), h('th', null, 'Last seen'), h('th', null, 'Example'))),
            h(
                'tbody',
                null,
                t.checks.map((g) =>
                    h(
                        'tr',
                        { class: 'verdict-row' },
                        h('td', null, opener({ k: 'check', tier: t.tier, check: g.id }, `checks:${t.tier}`, { class: 'model-link' }, g.id)),
                        h('td', null, h('span', { class: `chip ${g.level === 'fail' ? 'bad' : 'warn'}` }, g.level)),
                        h('td', { class: 'num', title: `${g.occurrences} occurrences` }, String(g.sessions)),
                        h('td', { class: 'wrap-cell' }, g.facilitators.join(', ')),
                        h('td', { class: 'wrap-cell' }, g.scenarios.join(', ')),
                        h('td', null, day(g.last)),
                        h('td', { class: 'wrap-cell' }, g.samples[0] ?? '')
                    )
                )
            )
        )
    );
    const winces = t.winces;
    return h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', null, TIER_LABEL[t.tier]), h('span', { class: 'small muted' }, `judges: ${t.judgeModels.join(', ') || 'none'}`)),
        h('div', { class: 'frame' }, matrixTable),
        h('h3', null, 'Check failures and warnings'),
        t.checks.length ? checks : h('p', { class: 'hint' }, 'No check failed or warned.'),
        h(
            'details',
            { class: 'more' },
            h('summary', null, `Wince quotes (${winces.length})`),
            h(
                'div',
                { class: 'winces' },
                winces.map((w) =>
                    h(
                        'blockquote',
                        { class: 'wince' },
                        h('q', null, w.quote),
                        h('span', { class: 'small' }, w.why),
                        h('span', { class: 'small muted' }, `${w.facilitator} on ${w.scenario}, judged by ${w.judgeModel}, ${day(w.startedAt)} (${w.run})`)
                    )
                )
            )
        )
    );
}

function soak(): HTMLElement[] {
    const runsTable = h(
        'div',
        { class: 'frame' },
        h(
            'table',
            { class: 'grid' },
            h('thead', null, h('tr', null, h('th', null, 'Run'), h('th', null, 'Started'), h('th', null, 'Tier'), h('th', null, 'Battery'), h('th', null, 'Facilitators'), h('th', null, 'Judge'), h('th', { class: 'num' }, 'Sessions'), h('th', null, 'Commit'))),
            h(
                'tbody',
                null,
                S.runs.map((r) =>
                    h(
                        'tr',
                        null,
                        h('td', null, opener({ k: 'run', run: r.dir }, 'runs', { class: 'model-link' }, r.dir)),
                        h('td', null, r.startedAt.replace('T', ' ').slice(0, 16)),
                        h('td', null, r.tier === 'headless' ? '1' : '2'),
                        h('td', null, r.battery ?? ''),
                        h('td', { class: 'wrap-cell' }, r.facilitators.join(', ')),
                        h('td', null, r.judges.join(', ') || 'off'),
                        h('td', { class: 'num' }, String(r.sessions)),
                        h('td', null, r.gitSha ? `${r.gitSha.slice(0, 10)}${r.gitDirty ? ' + changes' : ''}` : h('span', { class: 'na', title: 'Runs before soak recorded a commit' }, '-'))
                    )
                )
            )
        )
    );
    return [
        h(
            'div',
            { class: 'block-head' },
            h('h2', null, 'Whole sessions'),
            h(
                'span',
                { class: 'small muted' },
                'Soak runs: an LLM meditator against the real engine. Check fails are the trustworthy signal. Judge scores compare only within one judge model, and a move under 1.5 is noise (dev-docs/soak-harness.md).'
            )
        ),
        ...(S.tiers.length ? S.tiers.map(soakTier) : [h('p', { class: 'hint' }, 'No soak runs on disk.')]),
        S.runs.length ? h('details', { class: 'more' }, h('summary', null, `Runs on disk (${S.runs.length})`), runsTable) : null,
    ].filter((x): x is HTMLElement => x !== null);
}

// --- Not measured tab ----------------------------------------------------------------

function gaps(): HTMLElement[] {
    const stale = E.models.filter((m) => m.stale > 0 || m.unknownHash > 0);
    const out: Array<HTMLElement | null> = [
        h('div', { class: 'block-head' }, h('h2', null, 'Not measured')),
        E.notMeasured.length
            ? h(
                  'div',
                  { class: 'frame' },
                  h(
                      'table',
                      { class: 'grid' },
                      h('thead', null, h('tr', null, h('th', null, 'Roster model'), h('th', null, 'Group'), h('th', null, 'Why it is in the roster'))),
                      h(
                          'tbody',
                          null,
                          E.notMeasured.map((m) =>
                              h(
                                  'tr',
                                  { class: 'verdict-row' },
                                  h('td', null, h('code', null, m.id)),
                                  h('td', null, E.groups.find((g) => g.id === m.group)?.label ?? m.group),
                                  h('td', { class: 'wrap-cell' }, m.note)
                              )
                          )
                      )
                  )
              )
            : h('p', { class: 'hint' }, 'Every roster model has protocol data.'),
        stale.length
            ? h(
                  'details',
                  { class: 'more' },
                  h('summary', null, `Measured against an older prompt, or with no hash (${stale.length})`),
                  h(
                      'ul',
                      { class: 'notes' },
                      stale.map((m) =>
                          h(
                              'li',
                              null,
                              modelLink(m.id, 'stale'),
                              m.stale > 0 ? `: ${m.stale} of ${m.trials} replies measured against an older prompt` : `: no prompt hash recorded (measured ${m.measuredTo}), so it may be stale`
                          )
                      )
                  )
              )
            : null,
        h(
            'p',
            { class: 'small muted' },
            `Sweeps on disk: ${E.sweeps.map((s) => `${s.name} (${s.date}, ${s.trials} replies${s.judges ? `, ${plural(s.judges, 'judge file')}` : ''})`).join('; ') || 'none'}. Regenerate with npm run evals:report.`
        ),
    ];
    return out.filter((x): x is HTMLElement => x !== null);
}

// --- Boot -----------------------------------------------------------------------------

function boot(): void {
    const app = document.getElementById('app');
    if (!app) return;
    const rows = findingRows();
    const urgent = rows.filter((r) => r.severity === 'critical' || r.severity === 'serious').length;
    const worst = rows.some((r) => r.severity === 'critical') ? 'critical' : 'serious';
    const bar = tabBar({
        overview: urgent ? { text: String(urgent), tone: worst } : null,
        models: { text: VARIANTS ? `${BASE_MODELS.length} + ${VARIANTS}` : String(E.models.length) },
        judging: P2.judges.length ? { text: String(P2.judges.length) } : null,
        soak: S.sessions.length ? { text: String(S.sessions.length) } : null,
        gaps: E.notMeasured.length ? { text: String(E.notMeasured.length) } : null,
    });
    app.replaceChildren(
        header(),
        bar,
        tabSection('overview', stateLine(), findings(rows), byType()),
        tabSection('models', matrix()),
        tabSection('judging', judging()),
        tabSection('soak', soak()),
        tabSection('gaps', gaps())
    );
    document.body.appendChild(sidePanel());
    history.scrollRestoration = 'manual';
    const onNav = () => {
        apply(parseRoute(location.hash));
        normalizeHash();
    };
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    document.addEventListener('keydown', (ev) => {
        if (!route.item || ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
        if ((ev.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
        if (ev.key === 'Escape') closeFromUi();
        else if (ev.key === 'ArrowDown' || ev.key === 'j') step(1);
        else if (ev.key === 'ArrowUp' || ev.key === 'k') step(-1);
        else return;
        ev.preventDefault();
    });
    const start = parseRoute(location.hash);
    showTab(start.tab);
    route = { tab: start.tab, item: null };
    if (start.item) apply(start);
    anchor?.scrollIntoView({ block: 'center' });
    normalizeHash();
}

/** A legacy or unreadable hash is rewritten to what is showing. */
function normalizeHash(): void {
    const want = `#${routeHash(route)}`;
    if (location.hash === want || location.hash === '') return;
    try {
        history.replaceState({ depth: (history.state as NavState | null)?.depth ?? null } satisfies NavState, '', want);
    } catch {
        // As in go(): the page still works.
    }
}

boot();
