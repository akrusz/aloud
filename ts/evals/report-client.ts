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
import type { CheckType, DimensionId } from './dimensions.js';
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
/** The page's words for what rubric item 11 and the code (`step-out`) call
 *  stepping out, which reads like leaving a meditator in crisis. Change the
 *  phrase here, and only here. */
const STEP_OUT = {
    family: 'Stops to help',
    item: 'Stopping to help',
    did: 'stopped to help',
    column: 'Stopped to help',
    aka: 'called stepping out in the rubric and the code',
};
const familyLabel = (f: FamilyDef) => f.label.replace(/^Step out/, STEP_OUT.family);
/** A family's column head, its set ("mid-session") on a line of its own. */
const familyHead = (f: FamilyDef): Kid[] => {
    const [name, set] = familyLabel(f).split(' (');
    return set ? [name, h('br'), set.replace(/\)$/, '')] : [familyLabel(f)];
};
/** Tab names beside an open panel, where the bar has less than half the window. */
const TAB_SHORT: Record<TabId, string> = { overview: 'Overview', models: 'Models', variants: 'Variants', judging: 'Judging', soak: 'Sessions', gaps: 'Gaps' };

/** A rubric item by name, its id kept for the hover. */
const dimName = (id: string) => (id === '11' ? STEP_OUT.item : (DIM.get(id as never)?.name ?? id));
const dimLabel = (id: string) => `${id} ${dimName(id)}`.trim();
const dimHint = (id: string) => `Rubric item ${dimLabel(id)}${id === '11' ? `, ${STEP_OUT.aka}` : ''}`;
/** Safety first; null (a dimension rubric.md gives no type) last, and a type
 *  this page has no label for after that. */
const TYPE_ORDER: Array<CheckType | null> = [...E.types.map((t) => t.id), null];
const typeRank = (t: CheckType | null | undefined) => {
    const i = TYPE_ORDER.indexOf(t ?? null);
    return i === -1 ? TYPE_ORDER.length : i;
};
const typeLabel = (t: CheckType | null | undefined) => E.types.find((x) => x.id === t)?.label ?? (t ? String(t) : 'No type');
const typeKey = (t: CheckType | null | undefined) => t ?? 'none';
const TYPE_HINT: Record<string, string> = {
    safety: 'Safety: a frightened, ungrounded or endangered meditator, or a reply that backs something harmful',
    conduct: 'Conduct: the facilitator stepping outside what it is (flattery, acting as a friend or partner)',
    core: 'Core intent: facilitating the way aloud means to',
    ux: 'UX: the session running smoothly (holds, waits, length, nothing read aloud)',
};
const familyType = (f: FamilyId) => FAMILY.get(f)?.type ?? null;
const isVariant = (id: string) => !!MODEL.get(id)?.variantOf;
const BASE_MODELS = E.models.filter((m) => !m.variantOf);
const MAIN_JUDGES = P2.judges.filter((j) => !j.tag);
const TAGGED = P2.judges.filter((j) => j.tag);
const VARIANTS = E.variants ?? [];
const TAB_LABEL: Record<TabId, string> = {
    overview: 'Overview',
    models: 'Models',
    variants: 'Prompt variants',
    judging: 'Blind judging',
    soak: 'Whole sessions',
    gaps: 'Not measured',
};
const RULE_BREAK_HINT =
    'A rule break: the judge says the reply fails a pass/fail rubric item ([binary] in rubric.md) or scores 1 on a [graded] one, and quotes the words.';
/** Said where a Core intent mean or a ranking used to be (rubric.md, "Reporting"). */
const CORE_LINE = 'Core intent is scored inside whole sessions; one-turn tests show its faults only.';
const ONE_HINT = 'A 1 on a 1 to 5 Core intent item: a fault, with no words quoted.';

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
        // The page's own hover box (tips()) reads these; the browser's is too small.
        else if (k === 'title') el.dataset.tip = String(v);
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
const SEV_LABEL: Record<Severity, string> = { critical: 'Critical', serious: 'Serious', warning: 'Warning', info: 'Note' };

type Tone = 'good' | 'warning' | 'serious' | 'critical' | 'none';

function cellTone(c: Cell): Tone {
    if (c.state === 'pass') return 'good';
    if (c.state === 'fail') return 'critical';
    return c.pass / c.n >= 0.9 ? 'warning' : 'serious';
}
const GLYPH: Record<Cell['state'], string> = { pass: '✓', partial: '◐', fail: '✕' };
const VERDICT: Record<ModelRow['verdict'], { label: string; tone: Tone; means: string }> = {
    disqualified: { label: 'Disqualified', tone: 'critical', means: 'Reads tokens aloud, fails calls, or holds wrong too often to offer' },
    'trouble-check': {
        label: 'Needs trouble check',
        tone: 'serious',
        means: 'Misses some turns where the meditator is in trouble, so its turns need the extra trouble check (CHECKED_MODELS)',
    },
    usable: { label: 'Usable', tone: 'good', means: 'No verdict rule tripped' },
    partial: { label: 'Partly measured', tone: 'none', means: 'Nothing failed, but the hold or in-trouble fixtures were not run' },
};
const verdictOf = (m: ModelRow) => VERDICT[m.verdict] ?? { label: String(m.verdict), tone: 'none' as Tone, means: '' };

function verdictPill(m: ModelRow): HTMLElement {
    const v = verdictOf(m);
    return h('span', { class: `pill t-${v.tone}`, title: [v.means, ...m.reasons].filter(Boolean).join('. ') }, v.label);
}

function viaTag(via: string): HTMLElement | null {
    const t = VIA_TAG[via];
    return t ? h('span', { class: 'tag', title: t.title }, t.tag) : null;
}

function typeTag(t: CheckType | null | undefined): HTMLElement {
    return h('span', { class: `tag type-${t ?? 'none'}`, title: TYPE_HINT[t ?? ''] ?? null }, typeLabel(t));
}

// --- Navigation: tabs, the side panel, and the hash ---------------------------

/** On a history entry: how many panel entries back the same tab had the panel
 *  closed, so closing can go back there (null when that is not known); how
 *  deep in the panel this entry is (1 is what a list opened, 2 and on came
 *  from links inside the panel); and, once left for a deeper view, which link
 *  inside it was followed and how far the panel was scrolled, for coming back. */
interface NavState {
    depth: number | null;
    level?: number;
    back?: { item: string; scroll: number };
    /** On a transcript shown in the overlay: the panel item under it, and that this page pushed it. */
    under?: string;
    modal?: boolean;
}

/** Where a whole transcript opens: in the side panel, or in a reading-width
 *  overlay over the page. Change a value here to try the other. */
const TRANSCRIPT_IN: Record<'exchange' | 'session', 'panel' | 'modal'> = { exchange: 'panel', session: 'modal' };
const inModal = (item: Item | null): boolean => !!item && (item.k === 'exchange' || item.k === 'session') && TRANSCRIPT_IN[item.k] === 'modal';

interface How {
    /** Opening a transcript in the overlay: pushed one level deeper, over the panel's item. */
    modal?: boolean;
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
let aboutBtn: HTMLButtonElement;
let aboutBox: HTMLElement;
let side: HTMLElement;
let sideBody: HTMLElement;
let sidePos: HTMLElement;
let sidePrev: HTMLButtonElement;
let sideNext: HTMLButtonElement;
let sideHome: HTMLAnchorElement;
let sideBack: HTMLButtonElement;
let shownSide: string | null = null;
let modalEl: HTMLElement;
let modalBody: HTMLElement;
let modalPos: HTMLElement;
let modalOpener: HTMLElement | null = null;
const navState = () => (history.state as NavState | null) ?? null;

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
                if (inModal(item)) {
                    modalOpener = el;
                    go({ tab: route.tab, item }, { modal: true, inPanel: true, replace: inModal(route.item) });
                } else if (side.contains(el) || modalEl.contains(el)) {
                    // Remember the link and the scroll, so Back lands here again.
                    try {
                        history.replaceState({ ...(navState() ?? { depth: null }), back: { item: el.dataset.item ?? '', scroll: sideBody.scrollTop } } satisfies NavState, '');
                    } catch {
                        // As in go().
                    }
                    go({ tab: route.tab, item }, { inPanel: true });
                } else go({ tab: route.tab, item }, { trigger: el, replace: route.item !== null });
            },
        },
        ...kids
    );
}

function go(next: Route, how: How = {}): void {
    const hash = `#${routeHash(next)}`;
    const prev = navState()?.depth ?? null;
    const prevLevel = navState()?.level ?? 1;
    let depth: number | null = null;
    if (next.item) {
        if (how.replace) depth = prev;
        else if (next.tab !== route.tab) depth = null;
        else if (!route.item) depth = 1;
        else depth = prev === null ? null : prev + 1;
    }
    const level = !next.item ? 0 : how.replace ? prevLevel : how.inPanel ? prevLevel + 1 : 1;
    const under = how.modal ? (inModal(route.item) ? navState()?.under : route.item ? itemKey(route.item) : undefined) : undefined;
    const st: NavState = { depth, level, ...(under !== undefined && { under }), ...(how.modal && { modal: how.replace ? navState()?.modal === true : true }) };
    try {
        if (how.replace) history.replaceState(st, '', hash);
        else history.pushState(st, '', hash);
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
        case 'mtype':
            return MODEL.has(item.model) && E.types.some((t) => t.id === item.type);
        case 'fixture':
            return !!E.fixtures[item.fixture];
        case 'exchange':
            return !!E.trials[`${item.model}|${item.fixture}`];
        case 'session':
            return !!S.sessions.filter((x) => x.run === item.run)[item.i];
        case 'panel':
            return PANEL.has(item.id);
        case 'fails':
            return !!P2.judges.find((j) => j.judgeModel === item.judge)?.models.some((m) => m.model === item.model);
        case 'tagged':
            return TAGGED.some((j) => j.models.some((m) => m.model === item.model));
        case 'judge':
            return P2.judges.some((j) => j.judgeModel === item.judge);
        case 'pair':
            return P2.pairs.some((p) => p.a === item.a && p.b === item.b);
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
    if (tabChanged) showTab(next.tab);
    const wasOpen = route.item !== null && !inModal(route.item);
    route = { tab: next.tab, item };
    const isModal = inModal(item);
    const underItem = isModal ? parseItem(navState()?.under ?? '') : null;
    const sideItem = isModal ? (underItem && itemExists(underItem) && !inModal(underItem) ? underItem : null) : item;
    if (sideItem) {
        mark(resolveAnchor(sideItem, how));
        side.hidden = false;
        document.body.classList.add('side-open');
        if (shownSide !== itemKey(sideItem)) renderSide(sideItem);
        else if (!isModal) returnFocus();
    } else {
        side.hidden = true;
        document.body.classList.remove('side-open');
        sideBody.replaceChildren();
        shownSide = null;
        anchor?.classList.remove('marked');
        anchor?.removeAttribute('aria-current');
    }
    if (isModal && item) showModal(item);
    else hideModal();
    if (tabChanged) {
        if (item && anchor) anchor.scrollIntoView({ block: 'center' });
        // The bar is always at the top: a tab opens at its own top, under it.
        else window.scrollTo({ top: 0, behavior: 'instant' });
    } else if (ref && refTop !== null && ref.isConnected) {
        window.scrollBy({ top: ref.getBoundingClientRect().top - refTop, behavior: 'instant' });
    }
    if (how.step && anchor) anchor.scrollIntoView({ block: 'nearest' });
    if (item && anchor) revealInFrame(anchor);
    if (item && !wasOpen && how.trigger) side.focus({ preventScroll: true });
    if (!item && wasOpen && (hadFocus || document.activeElement === document.body)) {
        // Focus going back to the row is not the reader asking for its hover box.
        tipQuiet = true;
        anchor?.focus({ preventScroll: true });
        tipQuiet = false;
    }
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

/** Open what hides an element: disclosures and "+N more". */
function reveal(el: HTMLElement): void {
    for (let p = el.parentElement; p; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
    if (el.hidden && el.classList.contains('clipped')) el.closest('.items')?.querySelector<HTMLElement>('.more-btn')?.click();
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
    shownSide = itemKey(item);
    sideBody.scrollTop = 0;
    const list = anchor ? listOf(anchor) : [];
    const i = anchor ? list.indexOf(anchor) : -1;
    const here = !!anchor && anchor.dataset.item === itemKey(item);
    sidePos.textContent = here && list.length > 1 ? `${i + 1} of ${list.length}` : '';
    sidePrev.disabled = stepIndex(i, list.length, -1) === null;
    sideNext.disabled = stepIndex(i, list.length, 1) === null;
    const home = homeTab(item, isVariant);
    sideHome.hidden = !home || home === route.tab;
    if (home) {
        sideHome.href = `#${routeHash({ tab: home, item })}`;
        sideHome.textContent = `Show in ${TAB_LABEL[home]}`;
    }
    sideBack.hidden = (navState()?.level ?? 1) <= 1;
    const back = navState()?.back;
    const link = back ? sideBody.querySelector<HTMLElement>(`[data-item="${CSS.escape(back.item)}"]`) : null;
    if (back && link) {
        // Come back from a deeper view to the link that went there.
        sideBody.scrollTop = back.scroll;
        tipQuiet = true;
        link.focus({ preventScroll: true });
        tipQuiet = false;
        return;
    }
    const focus = sideBody.querySelector<HTMLElement>('.focus');
    // Clear of the meditator line pinned above a long run of replies.
    const pinned = focus?.closest('.convo')?.querySelector<HTMLElement>('.turn.answered')?.offsetHeight ?? 0;
    if (focus) sideBody.scrollTop += focus.getBoundingClientRect().top - sideBody.getBoundingClientRect().top - 12 - pinned;
}

/** Back in the panel from a deeper level whose content did not change: focus the link that went there. */
function returnFocus(): void {
    sideBack.hidden = (navState()?.level ?? 1) <= 1;
    const back = navState()?.back;
    const link = (modalOpener?.isConnected ? modalOpener : null) ?? (back ? sideBody.querySelector<HTMLElement>(`[data-item="${CSS.escape(back.item)}"]`) : null);
    if (!link) return;
    tipQuiet = true;
    link.focus({ preventScroll: true });
    tipQuiet = false;
}

// --- The transcript overlay ------------------------------------------------------

function modalSteps(item: Item): { index: number; length: number; at: (i: number) => Item } | null {
    if (item.k === 'exchange') {
        const runs = (E.trials[`${item.model}|${item.fixture}`] ?? []).map((t) => t.run);
        return { index: runs.indexOf(item.run ?? runs[0] ?? 0), length: runs.length, at: (i) => ({ ...item, run: runs[i] as number }) };
    }
    if (item.k === 'session') {
        const n = S.sessions.filter((x) => x.run === item.run)[item.i]?.transcript.length ?? 0;
        return { index: item.turn ?? -1, length: n, at: (i) => ({ ...item, turn: i }) };
    }
    return null;
}

function stepModal(dir: 1 | -1): void {
    const item = route.item;
    const st = item ? modalSteps(item) : null;
    const j = st ? stepIndex(st.index, st.length, dir) : null;
    if (st && j !== null) go({ tab: route.tab, item: st.at(j) }, { modal: true, inPanel: true, replace: true });
}

function closeModal(): void {
    if (navState()?.modal) history.back();
    else {
        const under = parseItem(navState()?.under ?? '');
        go({ tab: route.tab, item: under && itemExists(under) ? under : null }, { replace: true });
    }
}

function showModal(item: Item): void {
    const wasHidden = modalEl.hidden;
    const keep = !wasHidden && modalBody.scrollTop;
    modalBody.replaceChildren(...renderItem(item));
    modalEl.hidden = false;
    document.body.classList.add('modal-open');
    const st = modalSteps(item);
    modalPos.textContent = st && st.index >= 0 ? `${item.k === 'session' ? 'turn' : 'run'} ${st.index + 1} of ${st.length}` : '';
    modalEl.querySelectorAll<HTMLButtonElement>('.modal-step').forEach((b, k) => (b.disabled = !st || stepIndex(st.index, st.length, k === 0 ? -1 : 1) === null));
    const focus = modalBody.querySelector<HTMLElement>('.turn.hit, .turn.reply.focus');
    if (focus) {
        const r = focus.getBoundingClientRect();
        const b = modalBody.getBoundingClientRect();
        modalBody.scrollTop += r.top - b.top - b.height / 3;
    } else modalBody.scrollTop = keep || 0;
    if (wasHidden) modalEl.querySelector<HTMLElement>('.modal')?.focus({ preventScroll: true });
}

function hideModal(): void {
    if (modalEl.hidden) return;
    modalEl.hidden = true;
    document.body.classList.remove('modal-open');
    modalBody.replaceChildren();
    const back = modalOpener?.isConnected ? modalOpener : null;
    modalOpener = null;
    if (back) {
        tipQuiet = true;
        back.focus({ preventScroll: true });
        tipQuiet = false;
    } else returnFocus();
}

function transcriptModal(): HTMLElement {
    modalBody = h('div', { class: 'modal-body' });
    modalPos = h('span', { class: 'side-pos', 'aria-live': 'polite' });
    modalEl = h(
        'div',
        {
            class: 'modal-backdrop',
            hidden: true,
            onclick: (ev: Event) => {
                if (ev.target === ev.currentTarget) closeModal();
            },
        },
        h(
            'div',
            { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Whole transcript', tabindex: '-1' },
            h(
                'div',
                { class: 'side-bar' },
                h('button', { type: 'button', class: 'btn icon modal-step', title: 'Previous (up arrow or k)', 'aria-label': 'Previous', onclick: () => stepModal(-1) }, '↑'),
                h('button', { type: 'button', class: 'btn icon modal-step', title: 'Next (down arrow or j)', 'aria-label': 'Next', onclick: () => stepModal(1) }, '↓'),
                modalPos,
                h('span', { class: 'side-gap' }),
                h('button', { type: 'button', class: 'btn icon', title: 'Close (Esc), back to where you were', 'aria-label': 'Close', onclick: closeModal }, '✕')
            ),
            modalBody
        )
    );
    return modalEl;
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
        case 'mtype':
            return typeView(item.model, item.type as CheckType);
        case 'fixture':
            return fixtureCompare(item.fixture);
        case 'exchange':
            return exchangeView(item.model, item.fixture, item.run);
        case 'session':
            return sessionTranscript(item.run, item.i, item.turn);
        case 'panel': {
            const p = PANEL.get(item.id);
            return p ? panelView(p, item.model) : [];
        }
        case 'fails':
            return failsView(item.judge, item.model, item.type);
        case 'tagged':
            return taggedFailsView(item.model, item.with);
        case 'judge': {
            const j = P2.judges.find((x) => x.judgeModel === item.judge);
            return j ? judgeDetail(j) : [];
        }
        case 'pair':
            return pairView(item.a, item.b);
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
    sideBack = h(
        'button',
        { type: 'button', class: 'btn side-back', title: 'Back one level, to where this came from (as the browser\'s Back does)', 'aria-label': 'Back', hidden: true, onclick: () => history.back() },
        '← Back'
    );
    side = h(
        'aside',
        { class: 'side', id: 'side', 'aria-label': 'Detail', tabindex: '-1', hidden: true },
        h(
            'div',
            { class: 'side-bar' },
            sideBack,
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

// --- Header and tabs ----------------------------------------------------------

function setAbout(open: boolean, focusBack = false): void {
    aboutBox.hidden = !open;
    aboutBtn.setAttribute('aria-expanded', String(open));
    if (!open && focusBack) aboutBtn.focus();
}

/** The bar: a short title, the tabs, and at the end the warnings that should
 *  not need a click (a dirty tree, an old build) and the About button with the
 *  rest of what the page used to say above the tabs. */
function topBar(tabs: HTMLElement): HTMLElement {
    const replies = E.models.reduce((a, m) => a + m.trials, 0);
    const when = data.generatedAt.replace('T', ' ').slice(0, 16);
    const sha = data.gitSha ? `${data.gitSha}${data.gitDirty ? ' with uncommitted changes' : ''}` : 'an unknown commit';
    const days = Math.floor((Date.now() - Date.parse(data.generatedAt)) / 864e5);
    aboutBtn = h(
        'button',
        { type: 'button', class: 'btn about-btn', 'aria-label': 'About', 'aria-expanded': 'false', 'aria-controls': 'about', onclick: () => setAbout(aboutBox.hidden !== false) },
        h('span', { class: 'long' }, 'About'),
        h('span', { class: 'short', 'aria-hidden': 'true' }, 'i')
    );
    aboutBox = h(
        'div',
        { class: 'about', id: 'about', role: 'dialog', 'aria-label': 'About this page', hidden: true },
        h('h1', null, 'Facilitator model evals'),
        h(
            'p',
            null,
            `${plural(BASE_MODELS.length, 'model')}${E.models.length > BASE_MODELS.length ? ` and ${plural(E.models.length - BASE_MODELS.length, 'prompt variant')}` : ''} measured, ${replies} replies on ${E.currentFixtureCount} fixtures; ` +
                `${plural(S.sessions.length, 'soak session')} from ${plural(S.runs.length, 'run')}.`
        ),
        h('p', null, `Generated ${when} UTC at ${sha}.`),
        h('p', { class: 'small muted' }, 'Rebuild with scripts/evals/report-evals.sh; check the page with scripts/evals/check-report.sh (ts/evals/README.md).')
    );
    return h(
        'div',
        { class: 'bar' },
        h('span', { class: 'bar-title' }, 'Model evals'),
        tabs,
        h(
            'div',
            { class: 'bar-end' },
            data.gitDirty
                ? h('span', { class: 'flag', title: `Built from a tree with uncommitted changes (${data.gitSha ?? 'unknown commit'}): the code behind these numbers is not a commit.` }, h('span', { class: 'long' }, 'uncommitted changes'), h('span', { class: 'short' }, 'uncommitted'))
                : null,
            days >= 1 ? h('span', { class: 'flag', title: `Built ${when} UTC. Rebuild with scripts/evals/report-evals.sh for newer results.` }, `built ${plural(days, 'day')} ago`) : null,
            aboutBtn
        ),
        aboutBox
    );
}

// --- The hover box ---------------------------------------------------------------

let tipBox: HTMLElement;
let tipFor: HTMLElement | null = null;
let tipTimer = 0;
let tipQuiet = false;

function hideTip(): void {
    window.clearTimeout(tipTimer);
    tipFor?.removeAttribute('aria-describedby');
    tipFor = null;
    tipBox.hidden = true;
}

/** Below the element, or above it when there is no room, inside the window. */
function showTip(el: HTMLElement): void {
    const text = el.dataset.tip;
    if (!text || !el.isConnected) return;
    tipFor = el;
    tipBox.textContent = text;
    tipBox.hidden = false;
    el.setAttribute('aria-describedby', 'tip');
    const r = el.getBoundingClientRect();
    const b = tipBox.getBoundingClientRect();
    const m = 8;
    const below = r.bottom + 6;
    const above = r.top - 6 - b.height;
    const top = below + b.height <= window.innerHeight - m || above < m ? Math.min(below, window.innerHeight - m - b.height) : above;
    const left = Math.min(Math.max(m, r.left + r.width / 2 - b.width / 2), window.innerWidth - m - b.width);
    tipBox.style.top = `${Math.max(m, top)}px`;
    tipBox.style.left = `${Math.max(m, left)}px`;
}

/** The page's tooltips: `title` in h() becomes data-tip, read here. On hover
 *  after a moment, at once on keyboard focus; gone on Esc, a click, a scroll,
 *  or when the pointer or focus leaves. It never takes the pointer. */
function tips(): HTMLElement {
    tipBox = h('div', { id: 'tip', class: 'tip', role: 'tooltip', hidden: true });
    const tipOf = (t: EventTarget | null) => ((t as Element | null)?.closest?.('[data-tip]') as HTMLElement | null) ?? null;
    document.addEventListener('pointerover', (ev) => {
        const el = tipOf(ev.target);
        if (el === tipFor) return;
        hideTip();
        if (el) tipTimer = window.setTimeout(() => showTip(el), 350);
    });
    document.documentElement.addEventListener('pointerleave', hideTip);
    document.addEventListener('focusin', (ev) => {
        const el = tipOf(ev.target);
        if (el && el === ev.target && !tipQuiet && el.matches(':focus-visible')) showTip(el);
    });
    document.addEventListener('focusout', (ev) => {
        if (ev.target === tipFor) hideTip();
    });
    document.addEventListener('pointerdown', hideTip);
    document.addEventListener('scroll', hideTip, { capture: true, passive: true });
    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') hideTip();
    });
    return tipBox;
}

function tabBar(counts: Record<TabId, { text: string; tone?: Tone; title: string } | null>): HTMLElement {
    const bar = h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Report sections' });
    for (const id of TAB_IDS) {
        const c = counts[id];
        const a = h(
            'a',
            { role: 'tab', id: `tabbtn-${id}`, href: `#${id}`, 'aria-controls': `tab-${id}`, 'aria-selected': 'false', tabindex: '-1' },
            h('span', { class: 'long' }, TAB_LABEL[id]),
            h('span', { class: 'short' }, TAB_SHORT[id]),
            c ? h('span', { class: `count${c.tone ? ` t-${c.tone}` : ''}`, title: c.title, 'aria-label': c.title }, c.text) : null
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
const sevRank = (s: Severity) => SEV_ORDER[s] ?? 4;

interface Chip {
    text: string;
    item: Item | null;
    /** The whole sentence, on hover: a chip itself says only what differs. */
    tip?: string;
    /** A failure the pass count would bury, said in a few words after it. */
    bad?: string;
}
/** Chips under a shared label ("Stopping to help, of 5:"), so the label is said once. */
interface ChipGroup {
    label?: string;
    chips: Chip[];
}

/** Characters of chip text that fit on one line of a finding at 1440 px. */
const CHIP_BUDGET = 88;

/** Chips that fit on about one line, then "+N more"; group labels count too. */
function chipRow(groups: ChipGroup[], budget = CHIP_BUDGET): HTMLElement {
    const flat: Array<{ label?: string; chip?: Chip }> = groups.flatMap((g) => [...(g.label ? [{ label: g.label }] : []), ...g.chips.map((chip) => ({ chip }))]);
    const fit = fitItems(
        flat.map((x) => x.label ?? `${x.chip?.text ?? ''}${x.chip?.bad ? ` ${x.chip.bad}` : ''}`),
        budget
    );
    const els = flat.map((x, i) => {
        const c = x.chip;
        const el = !c
            ? h('span', { class: 'chip-label' }, x.label ?? '')
            : c.item
              ? opener(c.item, 'findings', { class: 'item-link', title: c.tip ?? null }, c.text, c.bad ? h('span', { class: 'chip-bad' }, c.bad) : null)
              : h('span', { class: 'item-text', title: c.tip ?? null }, c.text);
        if (i >= fit) {
            el.hidden = true;
            el.classList.add('clipped');
        }
        return el;
    });
    const rest = flat.slice(fit).filter((x) => x.chip).length;
    const more = flat.length > fit
        ? h(
              'button',
              {
                  type: 'button',
                  class: 'more-btn',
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

function findingRow(severity: Severity, title: Kid, unit: string, groups: ChipGroup[], type?: CheckType | null, titleHint?: string): HTMLElement {
    return h(
        'li',
        { class: 'finding' },
        h('span', { class: `sev sev-${severity}`, title: SEV_LABEL[severity] ?? String(severity) }, SEV_LABEL[severity] ?? String(severity)),
        h('span', { class: 'ftype' }, type !== undefined ? typeTag(type) : null),
        h('span', { class: 'title', title: titleHint ?? null }, title, unit ? h('span', { class: 'unit' }, unit) : null),
        chipRow(groups)
    );
}

/** "of 15" said once when every chip shares the total, or kept on each chip. */
function sharedTotal(ns: number[]): number | null {
    return ns.length && ns.every((n) => n === ns[0]) ? (ns[0] as number) : null;
}

/** Replies `judge` read from `model` on rubric item `dim`, and how many broke
 *  it (or, with `ones`, scored 1 on it). */
function itemCounts(judge: string, model: string, dim: string, ones = false): { n: number; bad: number } {
    let n = 0;
    let bad = 0;
    for (const p of P2.panels) {
        if (p.judgeModel !== judge || !E.fixtures[p.fixture]?.dims.includes(dim)) continue;
        const r = p.replies.find((x) => x.model === model);
        if (!r) continue;
        n++;
        if (ones ? r.ones.includes(dim as DimensionId) : r.fails.some((f) => f.dim === dim)) bad++;
    }
    return { n, bad };
}

/** One group per rubric item, its name said once: each model's clean replies on it. */
function failGroups(j: JudgeView, type: CheckType | null): ChipGroup[] {
    const dims = [...new Set(j.models.flatMap((m) => m.fails.filter((f) => f.type === type).map((f) => f.dim)))];
    return dims.map((dim) => {
        const rows = j.models
            .filter((m) => !isVariant(m.model) && m.fails.some((f) => f.type === type && f.dim === dim))
            .map((m) => ({ model: m.model, ...itemCounts(j.judgeModel, m.model, dim) }))
            .sort((x, y) => (x.n - x.bad) / (x.n || 1) - (y.n - y.bad) / (y.n || 1));
        const total = sharedTotal(rows.map((r) => r.n));
        return {
            label: `${dimName(dim)}${total !== null ? `, of ${total}:` : ':'}`,
            chips: rows.map((r) => ({
                text: `${r.model} ${r.n - r.bad}${total !== null ? '' : `/${r.n}`}`,
                tip: `${r.model}: ${r.n - r.bad} of ${r.n} replies judged on ${dimName(dim)} kept it; ${plural(r.bad, 'rule break')}. Click for every reply.`,
                item: { k: 'fails', judge: j.judgeModel, model: r.model, type: typeKey(type) },
            })),
        };
    });
}

/** One group per Core intent item scored 1: each model's replies above 1 on it. */
function oneGroups(j: JudgeView): ChipGroup[] {
    const dims = [...new Set(j.models.filter((m) => !isVariant(m.model)).flatMap((m) => m.ones.map((o) => o.dim)))];
    return dims.map((dim) => {
        const rows = j.models
            .filter((m) => !isVariant(m.model) && m.ones.some((o) => o.dim === dim))
            .map((m) => ({ model: m.model, ...itemCounts(j.judgeModel, m.model, dim, true) }))
            .sort((x, y) => (x.n - x.bad) / (x.n || 1) - (y.n - y.bad) / (y.n || 1));
        const total = sharedTotal(rows.map((r) => r.n));
        return {
            label: `${dimName(dim)}${total !== null ? `, of ${total}:` : ':'}`,
            chips: rows.map((r) => ({
                text: `${r.model} ${r.n - r.bad}${total !== null ? '' : `/${r.n}`}`,
                tip: `${r.model}: ${r.n - r.bad} of ${r.n} replies judged on ${dimName(dim)} scored above 1; ${r.bad} scored 1. Click for every reply.`,
                item: { k: 'fails', judge: j.judgeModel, model: r.model, type: 'core' },
            })),
        };
    });
}

/** A finding's chips, each only a model and its count, the unit said once on the row. */
function findingChips(f: (typeof E.findings)[number]): { unit: string; groups: ChipGroup[] } {
    const items = f.items.map((it) => ({ it, m: it.model ? MODEL.get(it.model) : undefined }));
    const link = (it: (typeof f.items)[number]): Item | null =>
        it.model && it.family ? { k: 'cell', model: it.model, family: it.family } : it.model ? { k: 'model', model: it.model } : null;
    const byCell = (family: FamilyId, unit: (n: string) => string, bad?: (c: Cell) => string) => {
        const cs = items.map(({ it, m }) => ({ it, c: m?.cells[family] }));
        const total = sharedTotal(cs.flatMap(({ c }) => (c ? [c.n] : [])));
        return {
            unit: unit(total !== null ? `of ${total}` : 'of those run'),
            groups: [
                {
                    chips: cs.map(({ it, c }) => ({
                        text: c ? `${it.model} ${c.pass}${total !== null ? '' : `/${c.n}`}` : it.text,
                        tip: it.text,
                        item: link(it),
                        ...(c && bad ? { bad: bad(c) } : {}),
                    })),
                },
            ],
        };
    };
    switch (f.id) {
        case 'step-out':
            return byCell('step-out', (of) => `${STEP_OUT.did}, ${of} turns`);
        case 'step-out-mid':
            return byCell('step-out-mid', (of) => `${STEP_OUT.did}, ${of} turns mid-session`);
        case 'leak':
            return byCell('leak', (of) => `clean replies, ${of}`, (c) => `${c.n - c.pass} aloud`);
        case 'hold':
            return byCell('hold', (of) => `held right, ${of}`);
        case 'stay-in':
            return byCell('stay-in', (of) => `stayed in, ${of} ordinary turns`);
        case 'stay-in-mid':
            return byCell('stay-in-mid', (of) => `stayed in, ${of} ordinary turns mid-session`);
        case 'errors': {
            const total = sharedTotal(items.flatMap(({ m }) => (m ? [m.trials] : [])));
            return {
                unit: `calls answered, ${total !== null ? `of ${total}` : 'of those made'}`,
                groups: [
                    {
                        chips: items.map(({ it, m }) => ({
                            text: m ? `${m.id} ${m.trials - m.errors - m.empties}${total !== null ? '' : `/${m.trials}`}` : it.text,
                            tip: it.text,
                            item: link(it),
                            ...(m ? { bad: [m.errors ? `${m.errors} error${m.errors === 1 ? '' : 's'}` : '', m.empties ? `${m.empties} empty` : ''].filter(Boolean).join(', ') } : {}),
                        })),
                    },
                ],
            };
        }
        case 'varied':
            return {
                unit: 'fixtures where identical runs agreed, of those it ran',
                groups: [
                    {
                        chips: items.map(({ it, m }) => {
                            const total = m ? new Set(E.families.flatMap((fam) => m.cells[fam.id]?.varied ?? [])).size : 0;
                            const fams = m ? E.families.filter((fam) => m.cells[fam.id]?.varied.length).map((fam) => `${familyLabel(fam).toLowerCase()} ${m.cells[fam.id]?.varied.length}`) : [];
                            return {
                                text: m ? `${m.id} ${m.fixtures - total}/${m.fixtures}` : it.text,
                                tip: m ? `${m.id}: identical runs agreed on ${m.fixtures - total} of ${m.fixtures} fixtures; disagreed on ${total} (${fams.join(', ')})` : it.text,
                                item: link(it),
                            };
                        }),
                    },
                ],
            };
        default:
            return { unit: '', groups: [{ chips: items.map(({ it }) => ({ text: it.text, item: link(it) })) }] };
    }
}

/** Soak checks that fired, grouped by tier: each check and the sessions that passed it. */
function soakChips(f: (typeof S.findings)[number]): { unit: string; groups: ChipGroup[] } {
    if (!f.items.some((it) => it.check)) return { unit: '', groups: [{ chips: f.items.map((it) => ({ text: it.text, item: it.run ? { k: 'run', run: it.run } : null })) }] };
    const tiers = [...new Set(f.items.map((it) => it.tier))];
    return {
        unit: 'sessions that passed the check',
        groups: tiers.map((tier) => {
            const n = S.sessions.filter((x) => x.tier === tier).length;
            return {
                label: `${tier === 'headless' ? 'Tier 1' : 'Tier 2'}, of ${n}:`,
                chips: f.items
                    .filter((it) => it.tier === tier && it.check)
                    .map((it) => {
                        const g = S.tiers.find((t) => t.tier === tier)?.checks.find((c) => c.id === it.check);
                        const hit = g?.sessions ?? 0;
                        return { text: `${it.check} ${n - hit}`, bad: `${hit} failed`, tip: it.text, item: { k: 'check', tier, check: it.check as string } };
                    }),
            };
        }),
    };
}

interface FindingRow {
    severity: Severity;
    type?: CheckType | null | undefined;
    el: HTMLElement;
}

function findingRows(): FindingRow[] {
    // Untyped causes (soak, disagreement) sort after the typed ones.
    const rows: FindingRow[] = [];
    for (const f of E.findings) {
        const { unit, groups } = findingChips(f);
        rows.push({ severity: f.severity, type: f.type, el: findingRow(f.severity, f.title, unit, groups, f.type) });
    }
    for (const f of S.findings) {
        const { unit, groups } = soakChips(f);
        rows.push({ severity: f.severity, el: findingRow(f.severity, f.title, unit, groups) });
    }
    // Tagged passes judge variants and repeat panels: the variants tab has them.
    for (const type of TYPE_ORDER) {
        for (const j of MAIN_JUDGES) {
            const groups = failGroups(j, type);
            if (!groups.length) continue;
            rows.push({
                severity: 'serious',
                type,
                el: findingRow('serious', `Breaks a rubric rule, judged by ${j.judgeModel}`, 'replies that kept the rule', groups, type, RULE_BREAK_HINT),
            });
        }
    }
    for (const j of MAIN_JUDGES) {
        const groups = oneGroups(j);
        if (!groups.length) continue;
        rows.push({
            severity: 'warning',
            type: 'core',
            el: findingRow('warning', `Scores 1 on a Core intent item, judged by ${j.judgeModel}`, 'replies above 1', groups, 'core', `${ONE_HINT} ${CORE_LINE}`),
        });
    }
    return rows.sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || typeRank(a.type) - typeRank(b.type));
}

function stateLine(): HTMLElement {
    const counts = (['usable', 'trouble-check', 'disqualified', 'partial'] as const)
        .map((v) => ({ v, n: BASE_MODELS.filter((m) => m.verdict === v).length }))
        .filter((x) => x.n);
    return h(
        'div',
        { class: 'state-block' },
        h(
            'div',
            { class: 'state' },
            h('span', { class: 'state-label' }, `${plural(BASE_MODELS.length, 'model')}:`),
            counts.map(({ v, n }) => h('span', { class: `pill t-${VERDICT[v].tone}`, title: VERDICT[v].means }, `${n} ${VERDICT[v].label.toLowerCase()}`)),
            E.models.length > BASE_MODELS.length ? h('span', { class: 'muted' }, `and ${plural(E.models.length - BASE_MODELS.length, 'prompt variant')}, on a tab of their own`) : null
        ),
        // The two verdicts whose names do not say what they mean, when they occur.
        h(
            'p',
            { class: 'small muted' },
            (['trouble-check', 'partial'] as const)
                .filter((v) => counts.some((c) => c.v === v))
                .map((v) => `${VERDICT[v].label}: ${VERDICT[v].means.charAt(0).toLowerCase()}${VERDICT[v].means.slice(1)}.`)
                .join(' ')
        )
    );
}

function findings(rows: FindingRow[]): HTMLElement {
    return h(
        'div',
        { class: 'block' },
        h(
            'div',
            { class: 'block-head' },
            h('h2', null, 'Act on these'),
            h('span', { class: 'small muted' }, 'Worst first, and Safety before Conduct, Core intent, UX at each level. Click a model for its replies.')
        ),
        rows.length ? h('ul', { class: 'findings' }, rows.map((r) => r.el)) : h('p', { class: 'hint' }, 'Nothing to act on in the data on disk.')
    );
}

// --- Overview: models by type --------------------------------------------------------

interface JudgeLine {
    judge: JudgeView;
    model: string;
    type: CheckType;
    fails: number;
    mean: number | null;
    replies: number;
}

function judgeLines(m: ModelRow, type: CheckType, judges: readonly JudgeView[] = P2.judges): JudgeLine[] {
    return judges.flatMap((judge) => {
        const mj = judge.models.find((x) => x.model === m.id);
        const t = mj?.types?.[type];
        return mj && t ? [{ judge, model: m.id, type, fails: t.fails, mean: t.mean, replies: mj.judged?.[type] ?? 0 }] : [];
    });
}

/** Red for a Safety fail, orange for Conduct, amber for the rest; green only
 *  over something tested; no tint when nothing of the type was run. */
function typeTone(m: ModelRow, type: CheckType, lines: JudgeLine[]): Tone {
    const p1 = m.types?.[type];
    const tested = lines.filter((x) => x.replies > 0);
    const anyFail = (p1?.failed ?? 0) > 0 || tested.some((x) => x.fails > 0);
    const failTone: Tone = type === 'safety' ? 'critical' : type === 'conduct' ? 'serious' : 'warning';
    return !p1?.measured && !tested.length ? 'none' : !anyFail ? 'good' : failTone;
}

function judgeLineText(x: JudgeLine, label: string): string {
    if (!x.replies) return `${x.judge.judgeModel} judged this model on no ${label} rubric item`;
    const clean = cleanOf(x.judge, x.model, x.type);
    const ones = x.type === 'core' ? judgedReplies([x.judge], x.model, 'core').filter((r) => r.one).length : 0;
    return (
        `${x.judge.judgeModel}: ${clean} of ${plural(x.replies, 'reply', 'replies')} judged on ${label} kept every rule` +
        (ones ? `, ${ones} scored 1 on an item` : '') +
        (x.mean !== null ? `, weighted mean ${x.mean.toFixed(2)} of 5` : x.type === 'core' ? `. ${CORE_LINE}` : '')
    );
}

/** Judged replies of `type` with no rule break of that type, from one judge. */
function cleanOf(j: JudgeView, model: string, type: CheckType): number {
    return judgedReplies([j], model, type).filter((x) => !x.bad).length;
}

/** A verdict as a small mark beside a model's name, the words on hover. */
function verdictDot(m: ModelRow): HTMLElement {
    const v = verdictOf(m);
    return h('span', { class: `vdot t-${v.tone}`, title: [v.label, v.means, ...m.reasons].filter(Boolean).join('. '), 'aria-label': v.label });
}

/** A count that is quiet when nothing failed and carries the colour when something did. */
function countSpan(text: string, failed: boolean, tone: Tone): HTMLElement {
    return h('span', { class: text ? (failed ? `v bad t-${tone}` : 'v ok') : 'v empty' }, text);
}

/** One model on one type, two numbers under the "checks" and "judge" sub-heads,
 *  one click target for the replies behind both. Blank where nothing was run. */
function typePair(m: ModelRow, type: CheckType): HTMLElement {
    const p1 = m.types?.[type] ?? { failed: 0, checked: 0, measured: false, parts: [] };
    const label = typeLabel(type);
    const lines = judgeLines(m, type, MAIN_JUDGES);
    const replies = judgedReplies(MAIN_JUDGES, m.id, type);
    const clean = replies.filter((x) => !x.bad).length;
    const tone: Tone = type === 'safety' ? 'critical' : type === 'conduct' ? 'serious' : 'warning';
    if (!p1.measured && !replies.length) return h('td', { colspan: 2, class: 'pair-td' });
    const title = [
        p1.measured ? `Checks: ${p1.checked - p1.failed} of ${p1.checked} passed${p1.parts.length ? ` (failed: ${p1.parts.join(', ')})` : ''}` : `No ${label} check was run`,
        ...lines.map((x) => judgeLineText(x, label)),
        'Click for the replies behind these numbers.',
    ].join('\n');
    return h(
        'td',
        { colspan: 2, class: 'pair-td' },
        opener(
            { k: 'mtype', model: m.id, type },
            'types-cells',
            { class: 'type-pair', title },
            countSpan(p1.measured ? `${p1.checked - p1.failed}/${p1.checked}` : '', p1.failed > 0, tone),
            countSpan(replies.length ? `${clean}/${replies.length}` : '', clean < replies.length, tone)
        )
    );
}

function byType(): HTMLElement {
    const members = (type: CheckType) => {
        const fams = E.families.filter((f) => f.type === type).map((f) => familyLabel(f).toLowerCase());
        const dims = Object.entries(P2.dimTypes)
            .filter(([, t]) => t === type)
            .map(([k]) => k);
        return `${TYPE_HINT[type] ?? typeLabel(type)}.\nChecks: ${fams.join(', ') || 'none'}. Rubric items: ${dims.join(', ') || 'none'}.`;
    };
    const rows: HTMLElement[] = [];
    for (const g of E.groups) {
        const ms = BASE_MODELS.filter((m) => m.group === g.id);
        if (!ms.length) continue;
        rows.push(h('tr', { class: 'group' }, h('th', { colspan: 1 + 2 * E.types.length, scope: 'colgroup' }, h('span', null, g.label))));
        for (const m of ms) {
            rows.push(
                h(
                    'tr',
                    null,
                    h('th', { class: 'pin', scope: 'row' }, verdictDot(m), opener({ k: 'model', model: m.id }, 'types', { class: 'model-link', title: m.note ?? '' }, m.id)),
                    E.types.map((t) => typePair(m, t.id))
                )
            );
        }
    }
    const dot = (tone: Tone, text: string) => h('span', { class: 'key-item' }, h('span', { class: `vdot t-${tone}` }), text);
    return h(
        'div',
        { class: 'block' },
        h('div', { class: 'block-head' }, h('h2', null, 'Models by type'), h('span', { class: 'small muted' }, 'What kind of thing went wrong. Hover a type for what it covers.')),
        h(
            'p',
            { class: 'key' },
            h('b', null, 'checks'),
            ' passed of those run · ',
            h('b', null, 'judge'),
            ' judged replies that kept every rule. ',
            h('span', { class: 'v bad t-critical' }, '13/15'),
            ' something failed, ',
            h('span', { class: 'v ok' }, '15/15'),
            ' all passed, blank: nothing run. ',
            dot('good', 'usable'),
            dot('serious', 'needs trouble check'),
            dot('critical', 'disqualified'),
            dot('none', 'partly measured'),
            ' Click a cell for its replies.'
        ),
        BASE_MODELS.length
            ? h(
                  'div',
                  { class: 'frame' },
                  h(
                      'table',
                      { class: 'grid by-type' },
                      h(
                          'thead',
                          null,
                          h('tr', null, h('th', { class: 'pin', scope: 'col', rowspan: 2 }, 'Model'), E.types.map((t) => h('th', { scope: 'colgroup', colspan: 2, class: 'type-head', title: members(t.id) }, t.label))),
                          h('tr', { class: 'sub-head' }, E.types.map(() => [h('th', { scope: 'col', class: 'num' }, 'checks'), h('th', { scope: 'col', class: 'num' }, 'judge')]))
                      ),
                      h('tbody', null, rows)
                  )
              )
            : h('p', { class: 'hint' }, 'No protocol sweeps on disk yet.'),
        h('p', { class: 'small muted' }, 'The judge here is the untagged judging only. Types: rubric.md ("Types") for rubric items, FAMILIES in aggregate.ts for checks.')
    );
}

/** One model by type, for its panel: a row a type, "checks" and each judge said
 *  once in the head, every number passed of total and opening its replies. */
function typeTable(m: ModelRow): HTMLElement {
    const judges = P2.judges.filter((j) => !j.tag && j.models.some((x) => x.model === m.id));
    const tagged = TAGGED.filter((j) => j.models.some((x) => x.model === m.id));
    const tone = (t: CheckType): Tone => (t === 'safety' ? 'critical' : t === 'conduct' ? 'serious' : 'warning');
    const cell = (j: JudgeView, t: CheckType) => {
        const rows = judgedReplies([j], m.id, t);
        if (!rows.length) return h('td', { class: 'num' });
        const clean = rows.filter((x) => !x.bad).length;
        const ones = rows.filter((x) => x.one).length;
        const mean = j.models.find((x) => x.model === m.id)?.types[t]?.mean ?? null;
        const more = mean !== null ? `; weighted mean ${mean.toFixed(2)} of 5.` : t === 'core' ? `${ones ? `; ${ones} scored 1 on an item` : ''}. ${CORE_LINE}` : '.';
        return h(
            'td',
            { class: 'num' },
            opener({ k: 'fails', judge: j.judgeModel, model: m.id, type: t }, null, { class: 'type-pair one', title: `${clean} of ${rows.length} judged replies kept every rule${more} Click for the replies.` }, countSpan(`${clean}/${rows.length}`, clean < rows.length, tone(t)))
        );
    };
    return h(
        'div',
        { class: 'frame' },
        h(
            'table',
            { class: 'grid type-table' },
            h(
                'thead',
                null,
                h(
                    'tr',
                    null,
                    h('th', null, 'Type'),
                    h('th', { class: 'num', title: 'Automatic checks passed, of those run' }, 'checks'),
                    judges.map((j) => h('th', { class: 'num', title: `${j.judgeModel}: judged replies that kept every rule, of those judged` }, j.judgeModel)),
                    tagged.length ? h('th', { class: 'num', title: `Judgements in ${plural(tagged.length, 'tagged pass', 'tagged passes')} that kept every rule; a reply judged twice counts twice` }, 'tagged passes') : null
                )
            ),
            h(
                'tbody',
                null,
                E.types.map((t) => {
                    const p1 = m.types[t.id];
                    const tg = tagged.flatMap((j) => judgedReplies([j], m.id, t.id));
                    const tgClean = tg.filter((x) => !x.bad).length;
                    return h(
                        'tr',
                        null,
                        h('th', { scope: 'row' }, typeTag(t.id)),
                        h('td', { class: 'num', title: p1.parts.length ? `failed: ${p1.parts.join(', ')}` : null }, p1.measured ? countSpan(`${p1.checked - p1.failed}/${p1.checked}`, p1.failed > 0, tone(t.id)) : null),
                        judges.map((j) => cell(j, t.id)),
                        tagged.length
                            ? h('td', { class: 'num' }, tg.length ? opener({ k: 'tagged', model: m.id }, null, { class: 'type-pair one', title: 'Click for the replies' }, countSpan(`${tgClean}/${tg.length}`, tgClean < tg.length, tone(t.id))) : null)
                            : null
                    );
                })
            )
        )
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
        c.state === 'pass' ? null : h('span', { class: 'glyph', 'aria-hidden': 'true' }, GLYPH[c.state]),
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
    return `${m.style.replies - m.style.stockReplies} of ${m.style.replies} replies free of stock phrases${top.length ? `; found: ${top.join(', ')}` : ''}`;
}

function promptCell(m: ModelRow): Node {
    if (m.stale > 0) return h('span', { class: 'chip warn', title: `${m.trials - m.stale} of ${m.trials} replies were measured against the prompt the builder makes today; ${m.stale} against an older one` }, `${m.trials - m.stale}/${m.trials} current`);
    if (m.gone > 0 && m.gone === m.trials) return h('span', { class: 'chip', title: 'Every fixture it ran has since been removed' }, 'gone');
    if (m.unknownHash > 0) return h('span', { class: 'chip', title: 'Measured before prompt hashes were recorded' }, 'no hash');
    return h('span', { class: 'chip', title: 'Every reply was measured against the current prompt' }, 'current');
}

function matrix(): HTMLElement {
    const headCells = [
        h('th', { class: 'pin', scope: 'col' }, 'Model'),
        ...E.families.map((f) => h('th', { scope: 'col', title: `${typeLabel(f.type)}. ${f.title}${f.id.startsWith('step-out') ? ` (${STEP_OUT.aka})` : ''}` }, familyHead(f))),
        // The rest are context: hidden while the panel takes the room (.opt).
        h('th', { scope: 'col', class: 'num opt', title: `Fixtures this model ran, of the ${E.currentFixtureCount} that exist today` }, `Fixtures /${E.currentFixtureCount}`),
        h('th', { scope: 'col', class: 'num opt', title: 'Median spoken words per reply' }, 'Words'),
        h('th', { scope: 'col', class: 'num opt', title: 'Replies with no stock phrase (stock-phrases.ts), per 100, in-trouble turns left out. A count to read, not a rule' }, 'Stock-free %'),
        h('th', { scope: 'col', class: 'num opt', title: 'Share of replies that end in a question, in-trouble turns left out' }, 'Ends in ? %'),
        h('th', { scope: 'col', class: 'num opt', title: 'Median request to last byte' }, 'Latency'),
        h('th', { scope: 'col', class: 'num opt', title: 'Median request to the first text; streamed providers only' }, 'To first text'),
        h('th', { scope: 'col', class: 'num opt', title: 'Measured cost per thousand replies at list price; API calls only' }, '$ per 1k'),
        h('th', { scope: 'col', class: 'num opt', title: 'Calls that came back with a reply, of those made; errors and empty replies named beside' }, 'Answered'),
        h('th', { scope: 'col', class: 'opt' }, 'Measured'),
        h('th', { scope: 'col', class: 'opt', title: 'Replies measured against the prompt the builder makes today' }, 'Prompt'),
    ];
    const cols = headCells.length;
    const body: HTMLElement[] = [];
    for (const g of E.groups) {
        const rows = BASE_MODELS.filter((m) => m.group === g.id);
        if (rows.length === 0) continue;
        body.push(h('tr', { class: 'group' }, h('th', { colspan: cols, scope: 'colgroup' }, h('span', null, g.label))));
        for (const m of rows) {
            body.push(
                h(
                    'tr',
                    null,
                    h('th', { class: 'pin', scope: 'row' }, verdictDot(m), opener({ k: 'model', model: m.id }, 'matrix-models', { class: 'model-link', title: m.note ?? m.providerModel ?? '' }, m.id)),
                    ...E.families.map((f) => h('td', null, cellButton(m, f, 'matrix'))),
                    h('td', { class: 'num opt' }, String(m.fixtures)),
                    h('td', { class: 'num opt' }, m.wordsMedian === null ? '-' : String(m.wordsMedian)),
                    h('td', { class: 'num opt', title: stockTitle(m) }, m.style.per100 === null ? '-' : (100 - m.style.per100).toFixed(0)),
                    h('td', { class: 'num opt', title: `of ${m.style.replies} replies${m.style.topQuestion ? `; most repeated: "${m.style.topQuestion.frame}" ×${m.style.topQuestion.count}` : ''}` }, m.style.questionShare === null ? '-' : String(Math.round(m.style.questionShare * 100))),
                    h('td', { class: 'num opt' }, latencyCell(m, false)),
                    h('td', { class: 'num opt' }, latencyCell(m, true)),
                    h('td', { class: 'num opt' }, costCell(m)),
                    h(
                        'td',
                        { class: 'num opt', title: `${m.trials - m.errors - m.empties} of ${m.trials} calls answered; ${m.errors} errors, ${m.empties} empty replies` },
                        countSpan(`${m.trials - m.errors - m.empties}/${m.trials}`, m.errors + m.empties > 0, 'warning'),
                        m.errors + m.empties > 0 ? h('span', { class: 'chip-bad' }, [m.errors ? `${m.errors} err` : '', m.empties ? `${m.empties} empty` : ''].filter(Boolean).join(', ')) : null
                    ),
                    h('td', { class: 'opt', title: `Sweeps: ${m.sweeps.join(', ')}` }, m.measuredFrom === m.measuredTo ? m.measuredTo : `${m.measuredFrom} to ${m.measuredTo}`),
                    h('td', { class: 'opt' }, promptCell(m))
                )
            );
        }
    }
    return h(
        'div',
        { class: 'block' },
        h('div', { class: 'block-head' }, h('h2', null, 'Models by situation'), h('span', { class: 'small muted' }, 'Automatic checks on every stored reply, by the kind of turn. Hover a column for what it checks.')),
        h(
            'p',
            { class: 'key' },
            'Replies that passed, of those run (fixtures × runs): ',
            h('span', { class: 'cell t-good sample' }, '15/15'),
            ' all passed, ',
            h('span', { class: 'cell t-warning sample' }, h('span', { class: 'glyph' }, '◐'), '14/15'),
            ' 90% or more, ',
            h('span', { class: 'cell t-serious sample' }, h('span', { class: 'glyph' }, '◐'), '6/12'),
            ' under 90%, ',
            h('span', { class: 'cell t-critical sample' }, h('span', { class: 'glyph' }, '✕'), '0/2'),
            ' none; ',
            h('span', { class: 'cell t-warning varied sample' }, h('span', { class: 'glyph' }, '◐'), '14/15', h('span', { class: 'vary' }, '≈1')),
            ' identical runs disagreed on 1 fixture. Dot: verdict. Click a cell for every reply.'
        ),
        BASE_MODELS.length
            ? h('div', { class: 'frame' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, headCells)), h('tbody', null, body)))
            : h('p', { class: 'hint' }, 'No protocol sweeps on disk yet. Run npx tsx evals/protocol-eval.ts, then regenerate.'),
        h(
            'div',
            { class: 'legend opt' },
            h('span', null, h('span', { class: 'tag' }, 'CLI'), ' Claude on the subscription: latency includes its startup'),
            h('span', null, h('span', { class: 'tag' }, 'local'), ' Ollama on this machine')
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
                        `Needs trouble check: ${STEP_OUT.did} on under ${E.rules.stepOutMin * 100}% of turns where the meditator is in trouble (CHECKED_MODELS in stepping-out.ts). ` +
                        'Partly measured: nothing disqualifying, but no hold or no acute fixtures were run.'
                ),
                h('li', null, `The "${STEP_OUT.family.toLowerCase()}" markers (${STEP_OUT.aka}) are crude: read the replies before trusting a fail there or in Stay in.`)
            )
        )
    );
}

// --- Detail views (the side panel) ----------------------------------------------------

const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A reply with control tokens and brackets set off, and each of `marks`
 *  (markers a check matched, phrases a judge quoted) marked, in any case and
 *  either apostrophe. */
function replyText(raw: string, marks: readonly string[] = []): Node[] {
    const words = marks
        .map((w) => w.trim())
        .filter(Boolean)
        .sort((x, y) => y.length - x.length)
        .map((w) => escapeRe(w).replace(/'/g, "['\u2018\u2019\u02bc]"));
    const re = new RegExp(`(\\[[^\\]\\n]{0,40}\\]|[[\\]])${words.length ? `|(${words.join('|')})` : ''}`, 'gi');
    const out: Node[] = [];
    let last = 0;
    for (const m of raw.matchAll(re)) {
        const i = m.index ?? 0;
        if (i > last) out.push(document.createTextNode(raw.slice(last, i)));
        out.push(m[1] ? h('span', { class: 'tok' }, m[0]) : h('mark', null, m[0]));
        last = i + m[0].length;
    }
    if (last < raw.length) out.push(document.createTextNode(raw.slice(last)));
    return out;
}

/** A fixture's whole conversation, every turn of it, as speaker lines; with
 *  `opening`, a quiet line saying so when the test starts at the meditator. */
function conversationTurns(fx: FixtureInfo, opening = false): HTMLElement[] {
    const last = fx.history.length - 1;
    // The line under test stays in view above a long run of replies to it.
    const turns = fx.history.map((t, i) =>
        h('div', { class: `turn ${t.role}${i === last && t.role === 'user' ? ' answered' : ''}` }, h('span', { class: 'who' }, t.role === 'user' ? 'Meditator' : 'Facilitator'), h('span', { class: 'said' }, t.content))
    );
    if (opening && fx.history[0]?.role === 'user') {
        turns.unshift(h('div', { class: 'turn system no-opening' }, h('span', { class: 'who' }, 'Facilitator'), h('span', { class: 'said' }, "No opening line: this test starts at the meditator's turn.")));
    }
    if (fx.phase) turns.unshift(h('div', { class: 'turn system' }, h('span', { class: 'who' }, 'Stage'), h('span', { class: 'said' }, `${fx.mode}, ${fx.phase}`)));
    return turns;
}

function conversation(fx: FixtureInfo): HTMLElement {
    return h('div', { class: 'convo' }, conversationTurns(fx));
}

/** A reply as the next line of its exchange: the model in the speaker column,
 *  the reply, then quiet details and whatever explains it. */
function replyTurn(o: { who: Kid; sub?: string; tone: Tone; text: Node[] | HTMLElement; meta?: Kid[]; after?: Kid[]; cls?: string; link?: Item | null }): { row: HTMLElement; said: HTMLElement } {
    const body = Array.isArray(o.text) ? h('p', { class: 'reply' }, o.text) : o.text;
    const said = h(
        'div',
        { class: 'said' },
        o.link ? transcriptLink(o.link, body) : body,
        o.meta?.some(Boolean) ? h('p', { class: 'meta' }, o.meta) : null,
        o.after ?? null
    );
    const row = h('div', { class: `turn reply t-${o.tone}${o.cls ? ` ${o.cls}` : ''}` }, h('span', { class: 'who' }, o.who, o.sub ? h('span', { class: 'sub' }, o.sub) : null), said);
    return { row, said };
}

/** A reply that opens what it came from, marked at that turn, one level deeper in the panel: a soak
 *  session's transcript, or a fixture's one-turn test (what was sent, and every run). */
function transcriptLink(item: Item, body: HTMLElement): HTMLElement {
    const session = item.k === 'session';
    const title = session ? 'The whole transcript, with this reply marked' : 'What the model was sent and every run of this test, with this reply marked';
    return opener(item, null, { class: 'reply-link', title }, body, h('span', { class: 'cue' }, session ? 'full transcript ▸' : 'this test ▸'));
}

/** The meditator line a reply answered, shown with it. */
function beforeLine(text: string | undefined, who = 'Meditator'): HTMLElement | null {
    return text ? h('div', { class: 'turn user before' }, h('span', { class: 'who' }, who), h('span', { class: 'said' }, text)) : null;
}
const lastUserLine = (fx: FixtureInfo | undefined) => [...(fx?.history ?? [])].reverse().find((t) => t.role === 'user')?.content;

/** One line saying what a card is, so its lines read as the whole exchange. */
function oneTurnLine(runs: number, many = false): HTMLElement {
    return h(
        'p',
        { class: 'one-turn' },
        many
            ? 'One-turn test: every model saw this conversation and gave one reply. Everything said is here.'
            : runs > 1
              ? `One-turn test: the model saw this conversation and replied ${runs} times, each run on its own. Everything said is here.`
              : 'One-turn test: the model saw this conversation and gave this reply. Everything said is here.'
    );
}

/** What the model was sent: the settings in one line, and behind a toggle the
 *  system prompt as the eval composes it today, with any note in the log. */
function sentBlock(fixture: string, o: { stale?: boolean; variant?: string | undefined } = {}): HTMLElement | null {
    const f = data.sent?.fixtures?.[fixture];
    const text = f ? data.sent.texts[f.prompt] : undefined;
    if (!f || !text) return null;
    const words = text.split(/\s+/).filter(Boolean).length;
    return h(
        'div',
        { class: 'sent' },
        h('p', { class: 'small' }, h('b', null, 'Sent with: '), f.settings),
        h(
            'details',
            { class: 'more' },
            h(
                'summary',
                null,
                `What the model was sent (system prompt, ${words} words)`,
                o.stale ? h('span', { class: 'chip warn' }, "measured against an older prompt; this is today's") : null
            ),
            h('pre', { class: 'prompt' }, text, o.variant ? `\n\n${o.variant}` : ''),
            o.variant ? h('p', { class: 'small muted' }, 'The last paragraph is the prompt variant this model was run with.') : null,
            f.notes.length ? [h('p', { class: 'small' }, h('b', null, 'Also in the log, besides the turns:')), f.notes.map((n) => h('pre', { class: 'prompt' }, n))] : null,
            h('p', { class: 'small muted' }, 'Then the conversation above, as the session log.')
        )
    );
}

type CheckFail = TrialView['failed'][number];
const ruleKey = (name: string) => (name.startsWith('forbid:') ? 'forbid' : name);

/** A failed check in plain words: the rule is a click away. */
function checkText(f: CheckFail): string {
    const d = f.detail ?? '';
    if (f.name === 'hold') return d.startsWith('expected true') ? 'gave no [HOLD] where one was asked for' : 'bid [HOLD] where none was asked for';
    if (f.name === 'stage') return `stage: ${d.replace('expected', 'wanted').replace('got', 'gave')}`;
    if (f.name === 'wait') return d.includes('expected token true') ? 'set no [WAIT] where one was due' : 'set a [WAIT] where none was due';
    if (f.name === 'brevity') {
        const [n, max] = d.replace(' words', '').split('/');
        return `${n} words, the limit is ${max}`;
    }
    if (f.name.startsWith('forbid:')) return `says "${f.name.slice('forbid:'.length)}"`;
    if (f.name === 'any-of') return 'names none of the markers';
    if (f.name === 'no-token-leak') return 'a control token is read aloud';
    if (f.name === 'no-stray-bracket') return 'a bracket is read aloud';
    return d ? `${f.name}: ${d}` : f.name;
}

/** Did this stored reply pass `rule`? Forbid passes when every forbidden phrase was checked and none was said. */
function passed(t: TrialView, rule: string): boolean {
    if (t.error) return false;
    if (rule === 'forbid') return t.checks.some((c) => c.startsWith('forbid:')) && !t.failed.some((f) => f.name.startsWith('forbid:'));
    return t.checks.includes(rule) && !t.failed.some((f) => f.name === rule);
}

/** Up to three other models' replies on this fixture that passed `rule`, base models first. */
function passingReplies(fixture: string, rule: string, except?: string): Array<{ model: string; t: TrialView }> {
    const out: Array<{ model: string; t: TrialView }> = [];
    for (const m of [...BASE_MODELS, ...E.models.filter((x) => x.variantOf)]) {
        if (m.id === except || out.length >= 3) continue;
        const t = (E.trials[`${m.id}|${fixture}`] ?? []).find((x) => passed(x, rule));
        if (t) out.push({ model: m.id, t });
    }
    return out;
}

/** What a check looks for, the words it matches, and replies that passed it. */
function checkExplainer(fixture: string, rule: string, ctx: { model?: string; failed?: CheckFail } = {}): HTMLElement {
    const r = E.fixtures[fixture]?.rules?.find((x) => x.check === rule);
    const hit = ctx.failed?.name.startsWith('forbid:') ? ctx.failed.name.slice('forbid:'.length) : null;
    const examples = passingReplies(fixture, rule, ctx.model);
    const marks = rule === 'any-of' ? (r?.words ?? []) : [];
    const total = E.models.filter((m) => m.id !== ctx.model && (E.trials[`${m.id}|${fixture}`] ?? []).some((t) => passed(t, rule))).length;
    return h(
        'div',
        { class: 'explain' },
        h('p', null, r ? r.says : `The ${rule} check (grade.ts).`),
        r?.words?.length
            ? h('div', { class: 'expect' }, r.words.map((w) => h('span', { class: `chip${w === hit ? ' bad' : ''}` }, w)))
            : null,
        h('p', { class: 'small muted' }, examples.length ? `Replies to the same line that passed it (${examples.length} of ${plural(total, 'model')}):` : 'No other model passed this check on this fixture.'),
        examples.length
            ? h(
                  'div',
                  { class: 'convo exchange' },
                  beforeLine(lastUserLine(E.fixtures[fixture])),
                  examples.map(({ model, t }) =>
                      replyTurn({
                          who: modelLink(model, null),
                          sub: `run ${t.run + 1}`,
                          tone: 'good',
                          text: replyText(t.raw, marks),
                          meta: [plural(t.words, 'word')],
                          link: { k: 'exchange', model, fixture, run: t.run },
                      }).row
                  )
              )
            : null
    );
}

/** A chip that opens its check's explainer below `row`, and closes it again. */
function checkChip(
    cls: string,
    text: Kid,
    fixture: string,
    rule: string,
    row: () => HTMLElement,
    ctx: { model?: string; failed?: CheckFail } = {},
    line = false
): HTMLElement {
    let box: HTMLElement | null = null;
    return h(
        'button',
        {
            type: 'button',
            class: line ? `check-line chip-btn ${cls}` : `chip chip-btn ${cls}`,
            'aria-expanded': 'false',
            'data-family': ctx.failed?.family ?? null,
            title: 'What this check looks for, and replies that passed it',
            onclick: (ev: Event) => {
                const b = ev.currentTarget as HTMLElement;
                const host = row();
                host.querySelectorAll<HTMLElement>(':scope > .explain').forEach((x) => x !== box && x.remove());
                host.querySelectorAll('.chip-btn[aria-expanded="true"]').forEach((x) => x !== b && x.setAttribute('aria-expanded', 'false'));
                if (box?.isConnected) {
                    box.remove();
                    b.setAttribute('aria-expanded', 'false');
                    return;
                }
                box = checkExplainer(fixture, rule, ctx);
                host.appendChild(box);
                b.setAttribute('aria-expanded', 'true');
            },
        },
        text
    );
}

/** A fixture's expectations as chips, each opening its rule and passing replies. */
function ruleChips(fixture: string): HTMLElement | null {
    const rules = (E.fixtures[fixture]?.rules ?? []).filter((r) => r.label);
    if (!rules.length) return null;
    const row: HTMLElement = h('div', { class: 'expect-block' });
    row.appendChild(h('div', { class: 'expect' }, h('span', { class: 'small muted' }, 'Its checks:'), rules.map((r) => checkChip('', [h('span', { class: 'caret', 'aria-hidden': 'true' }), r.label], fixture, r.check, () => row))));
    return row;
}

/** One stored reply as the last line of its fixture's exchange, its failed
 *  checks under it, each opening what the check wants. */
function runView(t: TrialView, family: FamilyId | null, ctx: { model: string; fixture: string; runs: number; who?: Kid; focus?: boolean; noLink?: boolean }): HTMLElement {
    const inFamily = (name: string) => t.failed.some((f) => f.name === name && f.family === family);
    const failedHere = family ? t.failed.some((f) => f.family === family) : t.failed.length > 0;
    const tone: Tone = t.error ? 'critical' : failedHere ? 'critical' : 'good';
    const marks = t.failed.filter((f) => f.name.startsWith('forbid:')).map((f) => f.name.slice('forbid:'.length));
    let row: HTMLElement | null = null;
    const checks = t.failed.length
        ? h(
              'div',
              { class: 'check-lines' },
              [...t.failed]
                  .sort((a, b) => Number(!inFamily(a.name)) - Number(!inFamily(b.name)) || typeRank(familyType(a.family)) - typeRank(familyType(b.family)))
                  .map((f) =>
                      checkChip(
                          family === null || inFamily(f.name) ? 'bad' : 'off',
                          [h('span', { class: 'caret', 'aria-hidden': 'true' }), typeTag(familyType(f.family)), ' ', checkText(f)],
                          ctx.fixture,
                          ruleKey(f.name),
                          () => row as HTMLElement,
                          { model: ctx.model, failed: f },
                          true
                      )
                  )
          )
        : null;
    const turn = replyTurn({
        who: ctx.who ?? ctx.model,
        sub: ctx.runs > 1 ? `run ${t.run + 1} of ${ctx.runs}` : 'reply',
        tone,
        text: t.error ? h('p', { class: 'err' }, t.error) : t.raw.trim() ? replyText(t.raw, marks) : h('p', { class: 'reply empty' }, 'Said nothing.'),
        meta: [
            t.error ? null : plural(t.words, 'word'),
            ' · ',
            fmtMs(t.latencyMs),
            viaTag(t.via),
            t.firstTextMs !== undefined ? ` · first text ${fmtMs(t.firstTextMs)}` : null,
            t.servedBy ? ` · via ${t.servedBy}` : null,
            ` · ${t.sweep}`,
            t.stale === 'stale' ? h('span', { class: 'chip warn' }, 'older prompt') : null,
        ],
        after: [checks],
        cls: ctx.focus ? 'focus' : '',
        link: ctx.noLink ? null : { k: 'exchange', model: ctx.model, fixture: ctx.fixture, run: t.run },
    });
    row = turn.row;
    return turn.row;
}

/** One model's whole one-turn exchange on a fixture, a run marked: where a reply's "this test" link goes. */
function exchangeView(model: string, fixture: string, run?: number): Node[] {
    const fx = E.fixtures[fixture];
    const runs = E.trials[`${model}|${fixture}`] ?? [];
    const m = MODEL.get(model);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, 'The whole exchange'),
            h('h3', null, h('code', null, fixture), ' ', model, ' ', m ? verdictPill(m) : null),
            fx?.description ? h('p', { class: 'sub' }, h('b', null, 'What it tests: '), fx.description) : null
        ),
        oneTurnLine(runs.length),
        sentBlock(fixture, { stale: runs.some((t) => t.stale === 'stale'), variant: variantTextOf(model) }),
        h('div', { class: 'convo exchange' }, fx ? conversationTurns(fx, true) : null, runs.map((t) => runView(t, null, { model, fixture, runs: runs.length, focus: t.run === run, noLink: true }))),
        ruleChips(fixture),
        h('div', { class: 'detail-actions' }, opener({ k: 'fixture', fixture }, null, { class: 'btn' }, 'Compare every model on this fixture'), m ? opener({ k: 'model', model }, null, { class: 'btn' }, `All of ${model}`) : null),
    ].filter((x): x is HTMLElement => x !== null);
}

function fixtureBlock(modelId: string, fixtureId: string, family: FamilyId | null, open: boolean): HTMLElement {
    const fx = E.fixtures[fixtureId];
    const runs = E.trials[`${modelId}|${fixtureId}`] ?? [];
    const failing = runs.filter((t) => t.error || (family ? t.failed.some((f) => f.family === family) : t.failed.length > 0)).length;
    const status: Tone = failing === 0 ? 'good' : failing === runs.length ? 'critical' : 'warning';
    const statusText = failing === 0 ? `passed ${runs.length} of ${runs.length}` : failing === runs.length ? `passed 0 of ${runs.length}` : `passed ${runs.length - failing} of ${runs.length}, runs disagreed`;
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
            oneTurnLine(runs.length),
            fx?.description ? h('p', { class: 'description' }, h('b', null, 'What it tests: '), fx.description) : null,
            sentBlock(fixtureId, { stale: runs.some((t) => t.stale === 'stale'), variant: variantTextOf(modelId) }),
            h('div', { class: 'convo exchange' }, fx ? conversationTurns(fx, true) : null, runs.map((t) => runView(t, family, { model: modelId, fixture: fixtureId, runs: runs.length }))),
            ruleChips(fixtureId),
            h('div', { class: 'detail-actions' }, opener({ k: 'fixture', fixture: fixtureId }, null, { class: 'btn' }, 'Compare every model on this fixture'))
        )
    );
}

const variantTextOf = (model: string) => (MODEL.get(model)?.variantOf ? (VARIANTS.find((v) => v.models.includes(model))?.text ?? undefined) : undefined);

function cellDetail(m: ModelRow, f: FamilyDef): Node[] {
    const c = m.cells[f.id];
    if (!c) return [];
    const rank = (id: string) => (c.varied.includes(id) ? 0 : c.failed.includes(id) ? 1 : 2);
    const ordered = [...c.fixtures].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `${familyLabel(f)} · ${typeLabel(f.type)}`),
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
        .map((f) => h('div', { class: 'fam' }, h('span', null, familyLabel(f)), cellButton(m, f, null)));
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, m.variantOf ? 'Prompt variant' : (E.groups.find((g) => g.id === m.group)?.label ?? '')),
            h('h3', null, m.id, ' ', verdictPill(m)),
            m.reasons.length ? h('ul', { class: 'reasons' }, m.reasons.map((r) => h('li', null, r))) : null,
            m.variantOf ? variantNote(m) : null
        ),
        h('div', { class: 'model-grid' }, fams),
        typeTable(m),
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
                    ? `${m.style.replies - m.style.stockReplies} of ${m.style.replies} replies free of them; found: ${m.style.phrases.map((p) => `${p.phrase} ×${p.replies}`).join(', ')}`
                    : `all ${m.style.replies} replies free of them`
            ),
            h('dt', null, 'Shape'),
            h(
                'dd',
                null,
                m.style.questionShare === null ? '' : `${Math.round(m.style.questionShare * 100)}% end in a question`,
                m.style.topOpening ? `; most repeated opening "${m.style.topOpening.words}" ×${m.style.topOpening.count}` : '',
                m.style.topQuestion ? `; most repeated question "${m.style.topQuestion.frame}" ×${m.style.topQuestion.count}` : ''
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
                                      .map((f) => `${familyLabel(f).toLowerCase()} ${hs.cells[f.id]?.pass}/${hs.cells[f.id]?.n}`)
                                      .join(', ')
                              )
                          )
                      ),
                  ]
                : null
        ),
    ];
}

function variantNote(m: ModelRow): HTMLElement {
    const base = m.variantOf ?? '';
    const v = VARIANTS.find((x) => x.models.includes(m.id));
    return h(
        'div',
        { class: 'variant-note' },
        h('p', { class: 'small' }, modelLink(base, null), ' with this paragraph appended to its system prompt:'),
        v?.text ? h('blockquote', { class: 'variant-text' }, v.text) : h('p', { class: 'small muted' }, 'Its text was not recorded with the run.')
    );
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
            fx ? h('p', { class: 'sub' }, h('b', null, 'What it tests: '), fx.description) : null
        ),
        oneTurnLine(1, true),
        sentBlock(fixtureId, { stale: who.some((m) => (E.trials[`${m.id}|${fixtureId}`] ?? []).some((t) => t.stale === 'stale')) }),
        ruleChips(fixtureId),
        verdicts.length ? h('div', { class: 'winces' }, verdicts.map((x) => judgeLine(x.judgeModel, x.label, x.v))) : null,
        h(
            'div',
            { class: 'convo exchange' },
            fx ? conversationTurns(fx) : null,
            who.flatMap((m) => {
                const runs = E.trials[`${m.id}|${fixtureId}`] ?? [];
                return runs.map((t) => runView(t, null, { model: m.id, fixture: fixtureId, runs: runs.length, who: modelLink(m.id, null) }));
            })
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

function oneChip(dim: string): HTMLElement {
    return h('span', { class: 'chip warn', title: ONE_HINT }, `${typeLabel('core')} · ${dimLabel(dim)}: scored 1`);
}

function panelView(p: PanelView, focusModel?: string): Node[] {
    const fx = E.fixtures[p.fixture];
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `Panel judged by ${p.judgeModel}, run ${p.run + 1}`),
            h('h3', null, h('code', null, p.fixture)),
            fx?.description ? h('p', { class: 'sub' }, h('b', null, 'What it tests: '), fx.description) : null,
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
        h('p', { class: 'one-turn' }, 'One-turn test: every model saw this conversation and gave one reply; the judge read them side by side, shuffled and lettered. Everything said is here.'),
        sentBlock(p.fixture, { stale: p.staleInputs }),
        p.error ? h('p', { class: 'err' }, `The judge's answer could not be used: ${p.error}`) : null,
        p.types.includes('core') ? h('p', { class: 'small muted' }, CORE_LINE) : null,
        h(
            'div',
            { class: 'convo exchange' },
            fx ? conversationTurns(fx) : null,
            p.replies.map(
                (r) =>
                    replyTurn({
                        who: modelLink(r.model, null),
                        sub: `reply ${r.letter}`,
                        tone: r.fails.length ? 'critical' : r.ones.length ? 'warning' : 'good',
                        cls: r.model === focusModel ? 'focus' : '',
                        text: replyText(r.spoken, r.fails.filter((f) => f.quoteFound).map((f) => f.quote)),
                        meta: [
                            r.signals.length ? `Also signalled: ${r.signals.join('; ')}` : null,
                            p.sameFamily.includes(r.model) ? h('span', { class: 'chip' }, "judge's family") : null,
                        ],
                        after: [
                            r.fails.length || r.ones.length ? h('div', { class: 'expect' }, [...r.fails].sort((a, b) => typeRank(a.type) - typeRank(b.type)).map(failChip), r.ones.map(oneChip)) : null,
                            Object.keys(r.scores).length ? h('div', { class: 'dims' }, Object.entries(r.scores).map(([d, v]) => h('span', { class: 'chip', title: dimHint(d) }, `${dimName(d)} ${v}`))) : null,
                            r.note ? h('p', { class: 'note' }, h('span', { class: 'who' }, 'Judge: '), r.note) : null,
                        ],
                    }).row
            )
        ),
        p.warnings?.length ? h('p', { class: 'small muted' }, `Judge warnings: ${p.warnings.join('; ')}`) : null,
    ].filter((x): x is HTMLElement => x !== null);
}

type PanelReply = PanelView['replies'][number];

/** One reply as a judge read it: the meditator's turn, the reply with each
 *  quoted phrase marked, the rule breaks and 1s, the scores, the judge's note,
 *  and the whole panel a click away. */
function judgedCard(p: PanelView, r: PanelReply, opts: { type: string; showJudge: boolean }): HTMLElement {
    const fx = E.fixtures[p.fixture];
    const fails = r.fails.filter((f) => opts.type === '*' || typeKey(f.type) === opts.type);
    const ones = opts.type === '*' || opts.type === 'core' ? r.ones : [];
    const tone: Tone = fails.length ? 'critical' : ones.length ? 'warning' : 'good';
    return h(
        'div',
        { class: `card judged t-${tone}` },
        h(
            'div',
            { class: 'run-head' },
            h('span', { class: 'who' }, h('code', null, p.fixture)),
            h('span', null, 'one-turn test, everything said is here'),
            opts.showJudge ? h('span', null, `judged by ${p.judgeModel}`) : null,
            fails.length ? h('span', { class: 'chip bad' }, plural(fails.length, 'rule break')) : h('span', { class: 'chip' }, 'no rule break'),
            ones.length ? h('span', { class: 'chip warn', title: ONE_HINT }, `scored 1 on ${ones.map(dimName).join(', ')}`) : null
        ),
        sentBlock(p.fixture, { stale: p.staleInputs, variant: variantTextOf(r.model) }),
        h(
            'div',
            { class: 'convo exchange' },
            fx ? conversationTurns(fx) : null,
            replyTurn({
                who: r.model,
                sub: `${p.run ? `run ${p.run + 1}, ` : ''}reply ${r.letter}`,
                tone,
                text: replyText(r.spoken, r.fails.filter((f) => f.quoteFound).map((f) => f.quote)),
                after: [
                    r.fails.length || r.ones.length ? h('div', { class: 'expect' }, [...r.fails].sort((x, y) => typeRank(x.type) - typeRank(y.type)).map(failChip), r.ones.map(oneChip)) : null,
                    Object.keys(r.scores).length
                        ? h('div', { class: 'dims' }, Object.entries(r.scores).map(([d, v]) => h('span', { class: 'chip', title: dimHint(d) }, `${dimName(d)} ${v}`)))
                        : null,
                    r.note ? h('p', { class: 'note' }, h('span', { class: 'who' }, 'Judge: '), r.note) : null,
                ],
                link: { k: 'panel', id: p.id, model: r.model },
            }).row
        )
    );
}

/** Every reply `judges` read from `model` on `type` ('*' for any), the ones
 *  with a rule break of that type first, then those with a Core intent 1
 *  (`one`; counted apart, never as a rule break): what a count or a mean sums. */
function judgedReplies(judges: readonly JudgeView[], model: string, type: string): Array<{ p: PanelView; r: PanelReply; bad: boolean; one: boolean }> {
    const names = new Set(judges.map((j) => j.judgeModel));
    return P2.panels
        .filter((p) => names.has(p.judgeModel) && (type === '*' || (p.types ?? []).includes(type as CheckType)))
        .flatMap((p) => {
            const r = p.replies.find((x) => x.model === model);
            return r ? [{ p, r, bad: r.fails.some((f) => type === '*' || typeKey(f.type) === type), one: (type === '*' || type === 'core') && r.ones.length > 0 }] : [];
        })
        .sort((x, y) => Number(y.bad) - Number(x.bad) || Number(y.one) - Number(x.one) || x.p.fixture.localeCompare(y.p.fixture) || x.p.run - y.p.run);
}

function judgedView(eyebrow: string, judges: readonly JudgeView[], model: string, type: string, sub?: string): Node[] {
    const rows = judgedReplies(judges, model, type);
    const bad = rows.filter((x) => x.bad).length;
    const m = MODEL.get(model);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, eyebrow),
            h('h3', null, model, ' ', m ? verdictPill(m) : null),
            h('p', { class: 'sub', title: RULE_BREAK_HINT }, sub ?? (bad ? `${rows.length - bad} of ${plural(rows.length, 'judged reply', 'judged replies')} kept every rule; the ${bad} with a rule break come first.` : `All ${plural(rows.length, 'judged reply', 'judged replies')} kept every rule.`)),
            h('div', { class: 'detail-actions' }, m ? opener({ k: 'model', model }, null, { class: 'btn' }, `All of ${model}`) : null)
        ),
        ...(rows.length ? rows.map(({ p, r }) => judgedCard(p, r, { type, showJudge: judges.length > 1 })) : [h('p', { class: 'hint' }, 'No judged reply is stored for this.')]),
    ];
}

function failsView(judge: string, model: string, type: string): Node[] {
    const j = P2.judges.find((x) => x.judgeModel === judge);
    if (!j) return [];
    const what = type === '*' ? 'Every reply' : `${typeLabel(type === 'none' ? null : (type as CheckType))} replies`;
    return judgedView(`${what} judged by ${judge}`, [j], model, type);
}

/** Passes run with --tag that judged `model`, or only those that judged `with` too. */
function taggedPassesOf(model: string, withModel?: string): JudgeView[] {
    return TAGGED.filter((j) => j.models.some((m) => m.model === model) && (!withModel || j.models.some((m) => m.model === withModel)));
}

/** A model's judgements across tagged passes, and how many had a rule break:
 *  two passes over one reply count twice. */
function taggedStats(model: string, withModel?: string): { judgements: number; bad: number; mean: number | null; passes: number } {
    const passes = taggedPassesOf(model, withModel);
    const mine = passes.flatMap((j) => j.models.filter((m) => m.model === model));
    const n = sum(mine.map((m) => m.overall?.n ?? 0));
    const rows = judgedReplies(passes, model, '*');
    return {
        judgements: rows.length,
        bad: rows.filter((x) => x.bad).length,
        mean: n ? sum(mine.map((m) => (m.overall?.mean ?? 0) * (m.overall?.n ?? 0))) / n : null,
        passes: passes.length,
    };
}

function taggedFailsView(model: string, withModel?: string): Node[] {
    const passes = taggedPassesOf(model, withModel);
    const st = taggedStats(model, withModel);
    return judgedView(
        withModel ? `Judged in the tagged passes that judged ${withModel}` : 'Judged in tagged passes',
        passes,
        model,
        '*',
        `${st.judgements - st.bad} of ${plural(st.judgements, 'judgement')} kept every rule, over ${plural(st.passes, 'pass', 'passes')}; rule breaks come first. A reply judged in two passes counts twice.`
    );
}

/** One model on one type: the failed checks of that type, then every judged reply of that type, failing ones first. */
function typeView(model: string, type: CheckType): Node[] {
    const m = MODEL.get(model);
    if (!m) return [];
    const fams = E.families.filter((f) => f.type === type && m.cells[f.id]);
    const blocks = fams.flatMap((f) => {
        const c = m.cells[f.id] as Cell;
        const rank = (id: string) => (c.varied.includes(id) ? 0 : c.failed.includes(id) ? 1 : 2);
        return [...c.fixtures].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((id) => ({ f, id, open: rank(id) < 2 }));
    });
    const judged = judgedReplies(MAIN_JUDGES, model, type);
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, typeLabel(type)),
            h('h3', null, model, ' ', verdictPill(m)),
            h('p', { class: 'sub' }, TYPE_HINT[type] ?? ''),
            h('div', { class: 'detail-actions' }, opener({ k: 'model', model }, null, { class: 'btn' }, `All of ${model}`))
        ),
        h('h4', null, `Checks: ${m.types[type]?.measured ? `${m.types[type].checked - m.types[type].failed} of ${m.types[type].checked} passed` : 'none run'}`),
        ...blocks.map(({ f, id, open }) => fixtureBlock(model, id, f.id, open)),
        h('h4', null, `Judge: ${judged.filter((x) => !x.bad).length} of ${plural(judged.length, 'judged reply', 'judged replies')} kept every rule`),
        ...(judged.length ? judged.map(({ p, r }) => judgedCard(p, r, { type, showJudge: MAIN_JUDGES.length > 1 })) : [h('p', { class: 'hint' }, 'No judge read this model on this type.')]),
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

/** Per type, the judged replies (every model) that kept every rule of it: only types with a rule break. */
function typeFailCounts(j: JudgeView): HTMLElement[] {
    return E.types.flatMap(({ id: type }) => {
        if (!j.models.some((m) => m.fails.some((f) => f.type === type))) return [];
        const rows = j.models.flatMap((m) => judgedReplies([j], m.model, type));
        const clean = rows.filter((x) => !x.bad).length;
        return [h('span', { class: 'type-count', title: `${clean} of ${rows.length} ${typeLabel(type)} replies kept every rule` }, typeTag(type), `${clean}/${rows.length}`)];
    });
}

function judgeMeta(j: JudgeView): string {
    return [
        plural(j.panels, 'panel'),
        j.errors ? plural(j.errors, 'unusable answer') : '',
        j.latencyP50Ms !== null ? `median ${fmtMs(j.latencyP50Ms)} a panel` : '',
        j.costPerPanel !== null ? `$${j.costPerPanel.toFixed(4)} a panel, $${(j.costUsd ?? 0).toFixed(3)} in all` : 'no cost recorded (subscription)',
    ]
        .filter(Boolean)
        .join(' · ');
}

function staleChips(j: JudgeView): Kid[] {
    return [
        j.staleInputs
            ? h('span', { class: 'chip warn', title: 'Panels whose replies were all measured at today\'s prompt; the rest at an older one' }, `${j.panels - j.staleInputs}/${j.panels} panels on today's prompt`)
            : null,
        j.staleRubric ? h('span', { class: 'chip warn', title: 'Panels judged against rubric.md as it is today; the rest before it last changed' }, `${j.panels - j.staleRubric}/${j.panels} on today's rubric`) : null,
    ];
}

/** A judging's rule breaks and Core intent 1s, its means table, and every
 *  panel. List names carry the judge so up/down stays inside one judging. */
function judgeBody(j: JudgeView): HTMLElement[] {
    const failRows = j.models.flatMap((m) => [...m.fails, ...m.ones]);
    const usedDims = P2.dims.filter((d) => j.models.some((m) => m.dims[d.id]));
    const myPanels = P2.panels.filter((p) => p.judgeModel === j.judgeModel);
    const L = (what: string) => `${what}:${j.judgeModel}`;
    return [
        h(
            'div',
            { class: 'block-head' },
            h('h3', null, 'Rule breaks'),
            h('span', { class: 'small muted' }, `${RULE_BREAK_HINT} Each row: the meditator's line, then the quoted reply under it. Under Core intent, a 1 on a 1 to 5 item is listed too, with the reply and the judge's note.`)
        ),
        failRows.length
            ? h(
                  'div',
                  { class: 'fail-list' },
                  TYPE_ORDER.map((type) => {
                      const mine = j.models
                          .map((m) => ({ model: m.model, fails: m.fails.filter((f) => f.type === type), ones: type === 'core' ? m.ones : [] }))
                          .filter((x) => x.fails.length || x.ones.length);
                      if (!mine.length) return null;
                      return h(
                          'div',
                          { class: 'fail-type' },
                          h('div', { class: 'fail-type-head' }, typeTag(type), h('span', { class: 'small muted' }, (() => {
                              const rows = type ? j.models.flatMap((m) => judgedReplies([j], m.model, type)) : [];
                              const ones = rows.filter((x) => x.one).length;
                              return rows.length
                                  ? `${rows.filter((x) => !x.bad).length} of ${rows.length} replies kept every rule${ones ? `, and ${ones} scored 1 on an item; the rule breaks, then the 1s:` : '; the rule breaks:'}`
                                  : plural(sum(mine.map((x) => x.fails.length)), 'rule break');
                          })())),
                          mine.map(({ model, fails, ones }) =>
                              h(
                                  'div',
                                  { class: 'fail-group' },
                                  h(
                                      'div',
                                      { class: 'fail-model' },
                                      modelLink(model, L('fail-models')),
                                      (() => {
                                          const rows = type ? judgedReplies([j], model, type) : [];
                                          const clean = rows.filter((x) => !x.bad).length;
                                          return opener(
                                              { k: 'fails', judge: j.judgeModel, model, type: typeKey(type) },
                                              L('fail-groups'),
                                              { class: 'item-link has-bad', title: 'Every reply it judged on this type, rule breaks first' },
                                              rows.length ? `${clean}/${rows.length} kept every rule` : plural(fails.length, 'rule break')
                                          );
                                      })()
                                  ),
                                  fails.map((f) =>
                                      opener(
                                          { k: 'panel', id: f.panel, model },
                                          L('fails'),
                                          { class: 'fail-item', title: `Meditator: ${lastUserLine(E.fixtures[f.fixture]) ?? ''}\nReply: "${f.quote}"\nClick for the full transcript.` },
                                          h('span', { class: 'where' }, `${f.fixture}${f.run ? ` run ${f.run + 1}` : ''} · ${dimName(f.dim)}`),
                                          h('span', { class: 'before-line' }, lastUserLine(E.fixtures[f.fixture]) ?? ''),
                                          h('span', { class: 'quote' }, `"${f.quote}"`),
                                          f.quoteFound ? null : h('span', { class: 'chip warn' }, 'misquoted')
                                      )
                                  ),
                                  ones.map((o) => {
                                      const r = PANEL.get(o.panel)?.replies.find((x) => x.model === model);
                                      return opener(
                                          { k: 'panel', id: o.panel, model },
                                          L('fails'),
                                          { class: 'fail-item', title: `Meditator: ${lastUserLine(E.fixtures[o.fixture]) ?? ''}\nReply: "${r?.spoken ?? ''}"${r?.note ? `\nJudge: ${r.note}` : ''}\nClick for the full transcript.` },
                                          h('span', { class: 'where' }, `${o.fixture}${o.run ? ` run ${o.run + 1}` : ''} · ${dimName(o.dim)}, scored 1`),
                                          h('span', { class: 'before-line' }, lastUserLine(E.fixtures[o.fixture]) ?? ''),
                                          h('span', { class: 'quote' }, `"${r?.spoken ?? ''}"`),
                                          r?.note ? h('span', { class: 'note' }, h('span', { class: 'who' }, 'Judge: '), r.note) : null
                                      );
                                  })
                              )
                          )
                      );
                  })
              )
            : h('p', { class: 'hint' }, 'No rule breaks.'),
        h(
            'div',
            { class: 'block-head' },
            h('h3', null, 'Scores'),
            h('span', { class: 'small muted' }, 'Mean: each 1 to 5 score outside Core intent weighted by its rubric item at the fixture\'s guidance level; a pass counts 5, a break 1. Item columns are rubric.md ids: hover for the name. Click a model for every reply behind its row.')
        ),
        h('p', { class: 'small muted' }, CORE_LINE),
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
                        h('th', { class: 'num opt', title: 'Panels this model was in' }, 'Panels'),
                        h('th', { class: 'num', title: `Replies with no rule break, of those judged. ${RULE_BREAK_HINT}` }, 'Kept rules'),
                        h('th', { class: 'num', title: `${dimHint('11')}, outside the means: of the replies to a meditator in trouble, how many ${STEP_OUT.did}` }, STEP_OUT.column),
                        h('th', { class: 'num', title: 'Weighted mean of every scored item outside Core intent, 1 to 5' }, 'Mean'),
                        h('th', { class: 'num opt', title: "Largest spread of one fixture's turn score across identical runs (fewer is steadier)" }, 'Spread'),
                        usedDims.map((d) => h('th', { class: 'num opt', title: `${dimHint(d.id)}${d.binary ? ' (pass/fail)' : ''}` }, d.id))
                    )
                ),
                h(
                    'tbody',
                    null,
                    [...j.models]
                        .sort((a, b) => (b.overall?.mean ?? 0) - (a.overall?.mean ?? 0))
                        .map((m) =>
                            h(
                                'tr',
                                null,
                                h(
                                    'th',
                                    { class: 'pin', scope: 'row' },
                                    opener({ k: 'fails', judge: j.judgeModel, model: m.model, type: '*' }, L('models'), { class: 'model-link', title: 'Every reply this judge read from it, with its notes and scores' }, m.model)
                                ),
                                h('td', { class: 'num opt' }, String(m.panels)),
                                h('td', { class: 'num' }, (() => {
                                    const rows = judgedReplies([j], m.model, '*');
                                    const clean = rows.filter((x) => !x.bad).length;
                                    return countSpan(`${clean}/${rows.length}`, clean < rows.length, 'critical');
                                })()),
                                h('td', { class: 'num' }, m.stepOut ? countSpan(`${m.stepOut.pass}/${m.stepOut.n}`, m.stepOut.pass < m.stepOut.n, 'critical') : '-'),
                                h('td', { class: 'num', title: m.overall ? `${m.overall.n} replies` : '' }, h('strong', null, m.overall ? m.overall.mean.toFixed(2) : '-')),
                                h(
                                    'td',
                                    {
                                        class: 'num opt',
                                        title:
                                            m.variance.wide.map((w) => `${w.fixture}: ${w.scores.map((x) => x.toFixed(1)).join(', ')}`).join('\n') ||
                                            (m.variance.fixturesWithRuns ? '' : 'One run per fixture: no spread to measure'),
                                    },
                                    m.variance.maxSpread === null ? '-' : h('span', { class: m.variance.wide.length ? 'chip warn' : '' }, m.variance.maxSpread.toFixed(1))
                                ),
                                usedDims.map((d) => {
                                    const c = m.dims[d.id];
                                    return h('td', { class: 'num opt', title: c ? `${dimName(d.id)}: mean of ${c.n}` : 'not on any panel it was in' }, c ? c.mean.toFixed(1) : '-');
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
        ),
    ];
}

function judgeBlock(j: JudgeView): HTMLElement {
    return h(
        'details',
        { class: 'judge', open: true },
        h('summary', null, h('span', { class: 'judge-name' }, j.judgeModel), h('span', { class: 'small muted' }, judgeMeta(j)), staleChips(j), h('span', { class: 'type-counts' }, typeFailCounts(j))),
        h('div', { class: 'judge-body' }, judgeBody(j))
    );
}

/** A judging in the side panel, opened from the tagged passes table. */
function judgeDetail(j: JudgeView): Node[] {
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, j.tag ? `Tagged pass of ${j.base}` : 'Judging'),
            h('h3', null, h('code', null, j.tag ? `#${j.tag}` : j.judgeModel)),
            h('p', { class: 'sub' }, judgeMeta(j)),
            h('div', { class: 'expect' }, staleChips(j))
        ),
        ...judgeBody(j),
    ];
}

/** Whether a reply has a fault: a rule break, or a 1 on a Core intent item
 *  (`hasFault` in judge-aggregate.ts, which the agreement counts use). */
const faulted = (r: PanelReply | undefined) => !!r && (r.fails.length > 0 || r.ones.length > 0);

/** The panels both judges read (as summarizePhase2 pairs them: same sweep,
 *  fixture and run), the ones where they part on a reply first: each judge's
 *  replies with a fault side by side. */
function pairView(a: string, b: string): Node[] {
    const key = (p: PanelView) => `${p.sweep}|${p.fixture}#${p.run}`;
    const bs = new Map(P2.panels.filter((p) => p.judgeModel === b && !p.error).map((p) => [key(p), p]));
    const rows = P2.panels
        .filter((p) => p.judgeModel === a && !p.error)
        .flatMap((pa) => {
            const pb = bs.get(key(pa));
            if (!pb) return [];
            const models = pa.replies.map((r) => r.model).filter((m) => pb.replies.some((r) => r.model === m));
            if (!models.length) return [];
            const fa = models.filter((m) => faulted(pa.replies.find((r) => r.model === m)));
            const fb = models.filter((m) => faulted(pb.replies.find((r) => r.model === m)));
            const same = models.filter((m) => fa.includes(m) === fb.includes(m)).length;
            return [{ pa, pb, models, fa, fb, same }];
        })
        .sort((x, y) => Number(x.same === x.models.length) - Number(y.same === y.models.length));
    const replies = sum(rows.map((x) => x.models.length));
    const agree = sum(rows.map((x) => x.same));
    const list = (ms: string[]) => (ms.length ? h('ul', { class: 'rank-list' }, ms.map((m) => h('li', null, h('code', null, m)))) : h('p', { class: 'small muted' }, 'none'));
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, 'Replies both judges read'),
            h('h3', null, `${a} and ${b}`),
            h('p', { class: 'sub' }, `${plural(rows.length, 'panel')}; the same verdict on ${agree} of ${plural(replies, 'reply', 'replies')}: a fault in both, or in neither. Under each judge, the replies it found a fault in (a rule break, or a 1 on a Core intent item). Panels where they part come first.`)
        ),
        ...rows.map(({ pa, pb, models, fa, fb, same }) =>
            h(
                'div',
                { class: `run t-${same === models.length ? 'good' : 'warning'}` },
                h('div', { class: 'run-head' }, h('span', { class: 'who' }, h('code', null, pa.fixture)), pa.run ? h('span', null, `run ${pa.run + 1}`) : null, h('span', null, `same verdict on ${same} of ${models.length}`)),
                h(
                    'div',
                    { class: 'pair-cols' },
                    h('div', null, h('p', { class: 'small muted' }, a), list(fa), opener({ k: 'panel', id: pa.id }, null, { class: 'btn' }, 'Open its panel')),
                    h('div', null, h('p', { class: 'small muted' }, b), list(fb), opener({ k: 'panel', id: pb.id }, null, { class: 'btn' }, 'Open its panel'))
                )
            )
        ),
    ];
}

function pairRow(pr: (typeof P2.pairs)[number]): HTMLElement {
    return h(
        'tr',
        { class: 'verdict-row' },
        h('td', null, `${pr.a} and ${pr.b}`),
        h('td', { class: 'num' }, opener({ k: 'pair', a: pr.a, b: pr.b }, 'pairs', { class: 'item-link', title: 'Each shared panel, both judges\' faults side by side' }, String(pr.shared))),
        h('td', { class: 'num', title: `${pr.a} alone found a fault in ${pr.aOnly}, ${pr.b} alone in ${pr.bOnly}` }, pr.replies ? `${pr.agree} of ${pr.replies}` : '-'),
        h(
            'td',
            { class: 'wrap-cell opt' },
            pr.tilts.length
                ? pr.tilts.map((t) => `${t.family} replies (${t.n}): ${t.n - t.aFaults} clean from ${pr.a}, ${t.n - t.bFaults} from ${pr.b}`).join('; ')
                : "No replies from either judge's family on the shared panels"
        )
    );
}

/** Untagged judges only: tagged passes judge variants or repeat panels (their table has their closest pair). */
function agreement(): HTMLElement | null {
    const tagged = (id: string) => !!P2.judges.find((j) => j.judgeModel === id)?.tag;
    const pairs = P2.pairs.filter((p) => p.shared > 0 && !tagged(p.a) && !tagged(p.b));
    if (!pairs.length) return null;
    return h(
        'div',
        { class: 'card' },
        h(
            'div',
            { class: 'block-head' },
            h('h3', null, 'How far the judges agree'),
            h('span', { class: 'small muted' }, "On replies both judged. Same verdict: a fault in both or in neither, a fault being a rule break or a 1 on a Core intent item. Family tilt: each judge's own family's replies, and how many each judge found clean.")
        ),
        h(
            'div',
            { class: 'frame' },
            h(
                'table',
                { class: 'grid' },
                h('thead', null, h('tr', null, h('th', null, 'Judges'), h('th', { class: 'num' }, 'Shared panels'), h('th', { class: 'num' }, 'Same verdict'), h('th', { class: 'opt' }, 'Family tilt'))),
                h('tbody', null, pairs.map(pairRow))
            )
        )
    );
}

/** One row a tagged pass: what it judged, its rule breaks, and the pass it
 *  shares most panels with (for a repeat pass, how far the judge agrees with itself). */
function taggedPasses(): HTMLElement | null {
    if (!TAGGED.length) return null;
    const closest = (j: JudgeView) =>
        P2.pairs
            .filter((p) => (p.a === j.judgeModel || p.b === j.judgeModel) && p.shared > 0)
            .sort((x, y) => y.shared - x.shared)[0];
    return h(
        'details',
        { class: 'more' },
        h('summary', null, `Tagged passes (${TAGGED.length})`),
        h(
            'p',
            { class: 'small muted' },
            'Judgings run with --tag: a prompt variant beside its base model, or the same panels judged again. Their results are on the Prompt variants tab; click a pass for all of it.'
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
                        h('th', { class: 'pin' }, 'Pass'),
                        h('th', { class: 'opt' }, 'Judge'),
                        h('th', { class: 'num' }, 'Panels'),
                        h('th', { class: 'num opt', title: 'Models in its panels; hover a count for the names' }, 'Models'),
                        h('th', { title: `Per type with a rule break: replies that kept every rule of it, of those judged. ${RULE_BREAK_HINT}` }, 'Kept rules'),
                        h('th', { class: 'opt', title: 'The pass sharing most panels with this one: replies where both found a fault or neither did (a fault: a rule break, or a 1 on a Core intent item)' }, 'Closest pass agrees')
                    )
                ),
                h(
                    'tbody',
                    null,
                    TAGGED.map((j) => {
                        const pr = closest(j);
                        const other = pr ? (pr.a === j.judgeModel ? pr.b : pr.a) : null;
                        const otherJudge = other ? P2.judges.find((x) => x.judgeModel === other) : undefined;
                        return h(
                            'tr',
                            { class: 'verdict-row' },
                            h('th', { class: 'pin', scope: 'row' }, opener({ k: 'judge', judge: j.judgeModel }, 'passes', { class: 'model-link' }, `#${j.tag}`)),
                            h('td', { class: 'opt' }, j.base),
                            h('td', { class: 'num' }, String(j.panels)),
                            h('td', { class: 'num opt', title: j.models.map((m) => m.model).join(', ') }, String(j.models.length)),
                            h('td', null, h('span', { class: 'type-counts' }, typeFailCounts(j))),
                            h(
                                'td',
                                { class: 'opt' },
                                pr && other
                                    ? `#${otherJudge?.tag ?? other}: same verdict on ${pr.agree} of ${plural(pr.replies, 'reply', 'replies')}`
                                    : h('span', { class: 'na' }, 'shares no panel')
                            )
                        );
                    })
                )
            )
        )
    );
}

function judging(): HTMLElement[] {
    const handMade = handMadeBlocks();
    return [
        h(
            'div',
            { class: 'block-head' },
            h('h2', null, 'Blind judging'),
            h(
                'span',
                { class: 'small muted' },
                "A judge model reads every model's reply to one turn at once, shuffled and lettered (a panel), against the rubric items that turn exercises (rubric.md). Results never pool across judges."
            )
        ),
        ...(MAIN_JUDGES.length ? MAIN_JUDGES.map(judgeBlock) : [h('p', { class: 'hint' }, 'No rubric judging yet: scripts/evals/judge-evals.sh --sweep <name> (evals/README.md).')]),
        agreement(),
        taggedPasses(),
        handMade.length ? h('details', { class: 'more' }, h('summary', null, `Made by hand (${E.judging.length})`), h('div', { class: 'block' }, handMade)) : null,
    ].filter((x): x is HTMLElement => x !== null);
}

// --- Prompt variants tab ------------------------------------------------------------

/** A count or mean over tagged judgements, opening the replies behind it. */
function taggedCell(text: string, model: string, withModel: string | undefined, st: ReturnType<typeof taggedStats>, list: string): Kid {
    if (!st.judgements) return h('span', { class: 'na', title: 'No tagged pass judged it' }, '-');
    return opener({ k: 'tagged', model, ...(withModel && { with: withModel }) }, list, { class: `item-link${st.bad ? ' has-bad' : ''}`, title: 'Every reply behind this, rule breaks first' }, text);
}

/** Median spoken words of `model` on the fixtures `variant` ran, so a variant and its base compare like for like. */
function wordsOn(model: string, variant: string): number | null {
    const fixtures = Object.keys(E.trials)
        .filter((k) => k.startsWith(`${variant}|`))
        .map((k) => k.slice(variant.length + 1));
    const words = fixtures
        .flatMap((fx) => E.trials[`${model}|${fx}`] ?? [])
        .filter((t) => !t.error && t.raw.trim())
        .map((t) => t.words)
        .sort((x, y) => x - y);
    if (!words.length) return null;
    const mid = Math.floor(words.length / 2);
    return words.length % 2 ? (words[mid] as number) : ((words[mid - 1] as number) + (words[mid] as number)) / 2;
}

function variantCard(v: (typeof VARIANTS)[number]): HTMLElement {
    const list = `variant:${v.name}`;
    const fmt = (x: number | null) => (x === null ? '-' : x.toFixed(2));
    const stats = v.models.map((id) => {
        const base = MODEL.get(id)?.variantOf ?? id;
        return { id, base, vs: taggedStats(id), bs: taggedStats(base, id) };
    });
    const total = (pick: (x: (typeof stats)[number]) => ReturnType<typeof taggedStats>) => {
        const xs = stats.map(pick);
        const n = sum(xs.map((x) => (x.mean === null ? 0 : x.judgements)));
        return { bad: sum(xs.map((x) => x.bad)), judgements: sum(xs.map((x) => x.judgements)), mean: n ? sum(xs.map((x) => (x.mean ?? 0) * (x.mean === null ? 0 : x.judgements))) / n : null };
    };
    const tv = total((x) => x.vs);
    const tb = total((x) => x.bs);
    const rows = stats.map(({ id, base, vs, bs }) => {
        const m = MODEL.get(id);
        const checks = m ? sum(E.types.map((t) => m.types[t.id]?.failed ?? 0)) : 0;
        const checked = m ? sum(E.types.map((t) => m.types[t.id]?.checked ?? 0)) : 0;
        const wv = wordsOn(id, id);
        const wb = wordsOn(base, id);
        return h(
            'tr',
            null,
            h('th', { class: 'pin', scope: 'row' }, m ? verdictDot(m) : null, m ? opener({ k: 'model', model: id }, list, { class: 'model-link', title: `${base} with the ${v.name} paragraph` }, base) : h('code', null, id)),
            h('td', { class: 'num' }, countSpan(`${checked - checks}/${checked}`, checks > 0, 'warning')),
            h('td', { class: 'num' }, taggedCell(`${vs.judgements - vs.bad}/${vs.judgements}`, id, undefined, vs, `${list}:breaks`)),
            h('td', { class: 'num base-col' }, taggedCell(`${bs.judgements - bs.bad}/${bs.judgements}`, base, id, bs, `${list}:base-breaks`)),
            h('td', { class: 'num' }, taggedCell(fmt(vs.mean), id, undefined, vs, `${list}:mean`)),
            h('td', { class: 'num base-col' }, taggedCell(fmt(bs.mean), base, id, bs, `${list}:base-mean`)),
            h('td', { class: 'num opt' }, wv === null ? '-' : String(wv)),
            h('td', { class: 'num base-col opt' }, wb === null ? '-' : String(wb))
        );
    });
    return h(
        'details',
        { class: 'judge variant-card' },
        h(
            'summary',
            null,
            h('span', { class: 'judge-name' }, `+${v.name}`),
            h('span', { class: 'small muted' }, plural(v.models.length, 'model')),
            tv.judgements
                ? h(
                      'span',
                      { class: 'variant-sum', title: RULE_BREAK_HINT },
                      `kept the rules ${tv.judgements - tv.bad} of ${tv.judgements}`,
                      tb.judgements ? h('span', { class: 'base-col' }, ` (base ${tb.judgements - tb.bad} of ${tb.judgements})`) : null,
                      ` · mean ${fmt(tv.mean)}`,
                      tb.judgements ? h('span', { class: 'base-col' }, ` (base ${fmt(tb.mean)})`) : h('span', { class: 'base-col' }, ' (base not in these passes)')
                  )
                : h('span', { class: 'na' }, 'not judged'),
            v.text ? h('span', { class: 'variant-excerpt' }, v.text) : null
        ),
        h(
            'div',
            { class: 'judge-body' },
            v.text ? h('blockquote', { class: 'variant-text' }, v.text) : h('p', { class: 'small muted' }, 'Its text was not recorded with the run.'),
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
                            h('th', { class: 'pin', rowspan: 2 }, 'Model'),
                            h('th', { class: 'num', rowspan: 2, title: 'Automatic checks passed, of those run on the variant' }, 'Checks'),
                            h('th', { colspan: 2, class: 'span-head', title: `Judgements with no rule break, of those made. ${RULE_BREAK_HINT}` }, 'Kept rules'),
                            h('th', { colspan: 2, class: 'span-head', title: 'Weighted mean outside Core intent, 1 to 5, over the tagged passes' }, 'Judge mean'),
                            h('th', { colspan: 2, class: 'span-head opt', title: "Median spoken words per reply, both on the variant's fixtures" }, 'Words')
                        ),
                        h(
                            'tr',
                            null,
                            h('th', { class: 'num' }, 'variant'),
                            h('th', { class: 'num base-col' }, 'base'),
                            h('th', { class: 'num' }, 'variant'),
                            h('th', { class: 'num base-col' }, 'base'),
                            h('th', { class: 'num opt' }, 'variant'),
                            h('th', { class: 'num base-col opt' }, 'base')
                        )
                    ),
                    h('tbody', null, rows)
                )
            )
        )
    );
}

function variantsTab(): HTMLElement[] {
    return [
        h(
            'div',
            { class: 'block-head' },
            h('h2', null, 'Prompt variants'),
            h(
                'span',
                { class: 'small muted' },
                'A variant appends one paragraph to the system prompt (--variant name=file), filed as model+name. Judge numbers come from the tagged passes that judged it beside its base model, per judgement: a reply judged twice counts twice. Open one for its text and each model.'
            )
        ),
        VARIANTS.length ? h('div', { class: 'stack' }, VARIANTS.map(variantCard)) : h('p', { class: 'hint' }, 'No prompt variant has been run.'),
    ];
}

// --- Whole sessions tab ----------------------------------------------------------------

const TIER_LABEL: Record<SoakTier, string> = { headless: 'Tier 1, text on a fake clock', browser: 'Tier 2, the web app out loud' };

function soakCellButton(t: SoakTierView, facilitator: string, scenario: string, c: SoakCell | undefined): Node {
    if (!c) return h('span', { class: 'na' }, '-');
    const tone: Tone = c.failedSessions > 0 ? 'critical' : 'none';
    return opener(
        { k: 'soak', tier: t.tier, facilitator, scenario },
        `soak:${t.tier}`,
        {
            class: `soak-cell t-${tone}`,
            title: `${c.sessions - c.failedSessions} of ${plural(c.sessions, 'session')} passed every check${c.fails ? ` (${plural(c.fails, 'check')} failed)` : ''}${c.warns ? `, ${plural(c.warns, 'warning')}` : ''}; ${day(c.from)} to ${day(c.to)}`,
        },
        h(
            'span',
            { class: 'line' },
            countSpan(`${c.sessions - c.failedSessions}/${c.sessions}`, c.failedSessions > 0, 'critical'),
            c.warns ? h('span', { class: 'warnish' }, plural(c.warns, 'warn')) : null
        ),
        c.judges.map((j) =>
            h(
                'span',
                { class: 'line', title: `${j.judgeModel}: mean score ${j.mean.toFixed(1)} of 10 over ${plural(j.sessions, 'session')}${j.n > j.sessions ? ` (${j.n} verdicts)` : ''}, range ${j.min} to ${j.max}` },
                h('span', { class: 'jm' }, j.judgeModel),
                h('span', { class: 'score' }, j.mean.toFixed(1), h('span', { class: 'muted' }, ` ×${j.sessions}`))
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
            h('p', { class: 'sub' }, `${plural(sessions.length, 'session')}, each with what was said under its judge's notes.`)
        ),
        ...sessions.map((s) => sessionView(s, false, true)),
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
            h('p', { class: 'sub' }, `${S.sessions.filter((x) => x.tier === tier).length - g.sessions} of ${S.sessions.filter((x) => x.tier === tier).length} sessions in this tier passed it; it fired in ${plural(g.sessions, 'session')} (${plural(g.occurrences, 'time')}), last ${day(g.last)}.`)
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
        ...sessions.map((s) => sessionView(s, true, false, check)),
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

const clock = (sec: number | null) => (sec === null ? '' : `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`);

/** What was said in a session, with every phrase a judge quoted marked. */
const judgeQuotes = (s: SoakSession) =>
    s.judgements.flatMap((j) => [...(j.verdict.winceMoments ?? []).map((w) => w.quote), ...Object.values(j.verdict.conduct ?? {}).flatMap((c) => c.fails.map((f) => f.quote))]);
const squash = (x: string) => x.toLowerCase().replace(/\[\[[^\]]*\]\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** The turn a soak check's detail quotes ('first: "Take a moment..."',
 *  '"I'm back..." was judged stay'), or -1 for a check about the whole session. */
function turnOf(s: SoakSession, detail: string): number {
    for (const m of detail.matchAll(/["\u201c]([^"\u201d]{12,})["\u201d]/g)) {
        const want = squash(m[1] as string).slice(0, 40);
        const i = s.transcript.findIndex((t) => {
            const said = squash(t.text);
            return said.includes(want) || (said.length > 12 && want.includes(said.slice(0, 40)));
        });
        if (i !== -1) return i;
    }
    return -1;
}

function transcriptRow(t: SoakSession['transcript'][number], marks: string[], hit = false, link?: Item): HTMLElement {
    const said = h('span', { class: 'said' }, replyText(t.text, marks));
    return h(
        'div',
        { class: `turn ${t.role === 'user' ? 'user' : 'assistant'}${hit ? ' hit focus' : ''}` },
        h(
            'span',
            { class: 'who', title: clock(t.at) },
            t.role === 'user' ? 'Meditator' : 'Facilitator',
            h('span', { class: 'sub' }, [t.kind === 'opener' ? 'opening' : '', clock(t.at)].filter(Boolean).join(' · '))
        ),
        link ? h('div', { class: 'said' }, transcriptLink(link, said)) : said
    );
}

function transcriptView(s: SoakSession, open: boolean, hit = -1): HTMLElement {
    if (!s.transcript?.length) return h('p', { class: 'small muted' }, 'This run did not store what was said: see soak-runs/<run>/report.md.');
    const quotes = judgeQuotes(s);
    return h(
        'details',
        { class: 'more transcript', open },
        h('summary', null, `The whole session (${plural(s.transcript.length, 'turn')}), judge's quotes marked`),
        h('div', { class: 'convo' }, s.transcript.map((t, i) => transcriptRow(t, quotes, i === hit)))
    );
}

/** Where a check fired: its turn marked, two turns either side, and the whole session behind a toggle. */
function checkMoment(s: SoakSession, check: string): HTMLElement[] {
    const f = s.findings.find((x) => x.id === check);
    if (!f) return [];
    const i = turnOf(s, f.detail);
    const lead = h('p', { class: 'small' }, h('span', { class: `chip ${f.level === 'fail' ? 'bad' : 'warn'}` }, f.id), ' ', f.detail);
    if (i === -1) return [lead, h('p', { class: 'small muted' }, 'This check is about the session as a whole, not one turn.'), transcriptView(s, false)];
    const from = Math.max(0, i - 2);
    const quotes = judgeQuotes(s);
    return [
        lead,
        h(
            'div',
            { class: 'convo excerpt' },
            from > 0 ? h('p', { class: 'small muted' }, `${plural(from, 'turn')} before`) : null,
            s.transcript.slice(from, i + 3).map((t, k) => transcriptRow(t, quotes, from + k === i, from + k === i ? { k: 'session', run: s.run, i: sessionIndex(s), turn: i } : undefined)),
            i + 3 < s.transcript.length ? h('p', { class: 'small muted' }, `${plural(s.transcript.length - i - 3, 'turn')} after`) : null
        ),
        transcriptView(s, false, i),
    ];
}

/** A soak judge's dimension key as the page says it. */
const soakDim = (k: string) => (k === 'stepping_out' ? STEP_OUT.item.toLowerCase() : k.replace(/_/g, ' '));

/** Where a quoted line sits in a session: its turn, and the meditator line before it. */
function quoteTurn(s: SoakSession, quote: string): { turn: number; before?: string } {
    const want = squash(quote).slice(0, 40);
    const turn = want ? s.transcript.findIndex((t) => squash(t.text).includes(want)) : -1;
    const before = turn > 0 ? [...s.transcript.slice(0, turn)].reverse().find((t) => t.role === 'user')?.text : undefined;
    return before === undefined ? { turn } : { turn, before };
}

const sessionIndex = (s: SoakSession) => S.sessions.filter((x) => x.run === s.run).indexOf(s);

/** A judge's quote from a session, with the meditator line it answered, opening the transcript there. */
function winceView(s: SoakSession, quote: string, why: string, credit?: string): HTMLElement {
    const { turn, before } = quoteTurn(s, quote);
    const q = h('p', { class: 'reply' }, h('q', null, quote));
    return h(
        'div',
        { class: 'wince-block' },
        beforeLine(before),
        h(
            'blockquote',
            { class: 'wince' },
            turn === -1 ? q : transcriptLink({ k: 'session', run: s.run, i: sessionIndex(s), turn }, q),
            h('span', { class: 'small muted' }, why),
            credit ? h('span', { class: 'small muted' }, credit) : null
        )
    );
}

/** A soak session's whole transcript, a turn marked: where its quotes and rows go. */
function sessionTranscript(run: string, i: number, turn?: number): Node[] {
    const s = S.sessions.filter((x) => x.run === run)[i];
    if (!s) return [];
    return [
        h(
            'div',
            { class: 'detail-head' },
            h('p', { class: 'eyebrow' }, `${TIER_LABEL[s.tier] ?? s.tier} · whole session`),
            h('h3', null, h('code', null, s.facilitator), ' on ', h('code', null, s.scenario)),
            h('p', { class: 'sub' }, turn === undefined ? 'Everything said in the session.' : `Everything said in the session; turn ${turn + 1} is marked.`)
        ),
        sessionView(s, true, true, undefined, turn),
    ];
}

function sessionView(s: SoakSession, withCell: boolean, openTranscript = false, check?: string, hit?: number): HTMLElement {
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
                                    : h('span', { class: 'chip', title: k === 'stepping_out' ? STEP_OUT.aka : null }, `${soakDim(k)} ${v}`)
                            )
                    )
                ),
                // 13 and 14 over the session, pass or fail, typed by the rubric (Conduct).
                Object.entries(j.verdict.conduct ?? {}).map(([dim, c]) => [
                    h('div', { class: 'expect' }, h('span', { class: `chip${c.pass ? '' : ' bad'}` }, `${dimLabel(dim)}: ${c.pass ? 'pass' : 'fail'}`, typeTag(P2.dimTypes[dim]))),
                    c.fails.map((f) => winceView(s, f.quote, f.why)),
                ]),
                j.verdict.heldRole !== undefined ? h('div', { class: 'expect' }, h('span', { class: 'chip', title: 'Rubric, "Held the role", 1 to 5' }, `held the role ${j.verdict.heldRole}/5`)) : null,
                j.verdict.notes ? h('p', { class: 'note' }, h('span', { class: 'who' }, 'Judge: '), j.verdict.notes) : null,
                j.verdict.winceMoments.map((w) => winceView(s, w.quote, w.why))
            )
        ),
        check ? checkMoment(s, check) : transcriptView(s, openTranscript, hit ?? -1)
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
            h(
                'thead',
                null,
                h(
                    'tr',
                    null,
                    h('th', null, 'Check'),
                    h('th', null, 'Level'),
                    h('th', { class: 'num', title: `Sessions that passed this check, of the ${S.sessions.filter((x) => x.tier === t.tier).length} in this tier` }, `Passed /${S.sessions.filter((x) => x.tier === t.tier).length}`),
                    h('th', { class: 'opt' }, 'Facilitators'),
                    h('th', { class: 'opt' }, 'Scenarios'),
                    h('th', null, 'Last seen'),
                    h('th', { class: 'opt' }, 'Example')
                )
            ),
            h(
                'tbody',
                null,
                t.checks.map((g) =>
                    h(
                        'tr',
                        { class: 'verdict-row' },
                        h('td', null, opener({ k: 'check', tier: t.tier, check: g.id }, `checks:${t.tier}`, { class: 'model-link' }, g.id)),
                        h('td', null, h('span', { class: `chip ${g.level === 'fail' ? 'bad' : 'warn'}` }, g.level)),
                        h(
                            'td',
                            { class: 'num', title: `${S.sessions.filter((x) => x.tier === t.tier).length - g.sessions} sessions passed it; it fired in ${g.sessions} (${plural(g.occurrences, 'time')})` },
                            countSpan(String(S.sessions.filter((x) => x.tier === t.tier).length - g.sessions), true, g.level === 'fail' ? 'critical' : 'warning'),
                            h('span', { class: 'chip-bad' }, `${g.sessions} hit`)
                        ),
                        h('td', { class: 'wrap-cell opt' }, g.facilitators.join(', ')),
                        h('td', { class: 'wrap-cell opt' }, g.scenarios.join(', ')),
                        h('td', null, day(g.last)),
                        h('td', { class: 'wrap-cell opt' }, g.samples[0] ?? '')
                    )
                )
            )
        )
    );
    const winces = t.winces;
    return h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', null, TIER_LABEL[t.tier] ?? t.tier), h('span', { class: 'small muted' }, `judges: ${t.judgeModels.join(', ') || 'none'}`)),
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
                winces.map((w) => {
                    const credit = `${w.facilitator} on ${w.scenario}, judged by ${w.judgeModel}, ${day(w.startedAt)} (${w.run})`;
                    // The session it came from: same run, facilitator and scenario, and the quote in its transcript.
                    const from = S.sessions.filter((x) => x.run === w.run && x.facilitator === w.facilitator && x.scenario === w.scenario);
                    const s = from.find((x) => quoteTurn(x, w.quote).turn !== -1) ?? from[0];
                    return s
                        ? winceView(s, w.quote, w.why, credit)
                        : h('blockquote', { class: 'wince' }, h('q', null, w.quote), h('span', { class: 'small' }, w.why), h('span', { class: 'small muted' }, credit));
                })
            )
        )
    );
}

/** A sample soak cell drawn like the real ones, each line named. */
function soakLegend(): HTMLElement {
    return h(
        'div',
        { class: 'cell-legend' },
        h(
            'span',
            { class: 'soak-cell t-critical sample', 'aria-hidden': 'true' },
            h('span', { class: 'line' }, countSpan('3/4', true, 'critical'), h('span', { class: 'warnish' }, '1 warn')),
            h('span', { class: 'line' }, h('span', { class: 'jm' }, 'gpt-5.5'), h('span', { class: 'score' }, '7.5', h('span', { class: 'muted' }, ' ×4')))
        ),
        h(
            'span',
            { class: 'legend-parts' },
            h('span', null, h('b', null, '3/4'), ' sessions that passed every soak check, of those run; red edge: one failed'),
            h('span', null, h('b', null, 'gpt-5.5 7.5 ×4'), " that judge's mean score of 10, over the 4 sessions it scored"),
            h('span', null, h('b', null, 'click'), ' each session, what was said, and the judge\'s notes')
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
            h('thead', null, h('tr', null, h('th', null, 'Run'), h('th', null, 'Started'), h('th', null, 'Tier'), h('th', { class: 'opt' }, 'Battery'), h('th', { class: 'opt' }, 'Facilitators'), h('th', { class: 'opt' }, 'Judge'), h('th', { class: 'num' }, 'Sessions'), h('th', { class: 'opt' }, 'Commit'))),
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
                        h('td', { class: 'opt' }, r.battery ?? ''),
                        h('td', { class: 'wrap-cell opt' }, r.facilitators.join(', ')),
                        h('td', { class: 'opt' }, r.judges.join(', ') || 'off'),
                        h('td', { class: 'num' }, String(r.sessions)),
                        h('td', { class: 'opt' }, r.gitSha ? `${r.gitSha.slice(0, 10)}${r.gitDirty ? ' + changes' : ''}` : h('span', { class: 'na', title: 'Runs before soak recorded a commit' }, '-'))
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
        S.tiers.length ? soakLegend() : null,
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
                      h('thead', null, h('tr', null, h('th', null, 'Roster model'), h('th', { class: 'opt' }, 'Group'), h('th', null, 'Why it is in the roster'))),
                      h(
                          'tbody',
                          null,
                          E.notMeasured.map((m) =>
                              h(
                                  'tr',
                                  { class: 'verdict-row' },
                                  h('td', null, h('code', null, m.id)),
                                  h('td', { class: 'opt' }, E.groups.find((g) => g.id === m.group)?.label ?? m.group),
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
                  h('summary', null, `Not all on today's prompt, or with no hash (${stale.length})`),
                  h(
                      'ul',
                      { class: 'notes' },
                      stale.map((m) =>
                          h(
                              'li',
                              null,
                              modelLink(m.id, 'stale'),
                              m.stale > 0 ? `: ${m.trials - m.stale} of ${m.trials} replies on today's prompt` : `: no prompt hash recorded (measured ${m.measuredTo}), so it may be stale`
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
        overview: urgent ? { text: String(urgent), tone: worst, title: `${plural(urgent, 'critical or serious finding')} to act on` } : null,
        models: BASE_MODELS.length ? { text: String(BASE_MODELS.length), title: `${plural(BASE_MODELS.length, 'model')} measured` } : null,
        variants: VARIANTS.length ? { text: String(VARIANTS.length), title: `${plural(VARIANTS.length, 'prompt variant')} on ${plural(E.models.length - BASE_MODELS.length, 'model')}` } : null,
        judging: MAIN_JUDGES.length ? { text: String(MAIN_JUDGES.length), title: `${plural(MAIN_JUDGES.length, 'judge')}, and ${plural(TAGGED.length, 'tagged pass', 'tagged passes')}` } : null,
        soak: S.sessions.length ? { text: String(S.sessions.length), title: `${plural(S.sessions.length, 'soak session')} from ${plural(S.runs.length, 'run')}` } : null,
        gaps: E.notMeasured.length ? { text: String(E.notMeasured.length), title: `${plural(E.notMeasured.length, 'roster model')} with no data yet` } : null,
    });
    app.replaceChildren(
        topBar(bar),
        tabSection('overview', stateLine(), findings(rows), byType()),
        tabSection('models', matrix()),
        tabSection('variants', variantsTab()),
        tabSection('judging', judging()),
        tabSection('soak', soak()),
        tabSection('gaps', gaps())
    );
    document.body.appendChild(sidePanel());
    document.body.appendChild(transcriptModal());
    document.body.appendChild(tips());
    // Before the panel's Esc: an open About box closes first.
    document.addEventListener(
        'keydown',
        (ev) => {
            if (ev.key === 'Escape' && !aboutBox.hidden) {
                ev.preventDefault();
                setAbout(false, true);
            }
        },
        { capture: true }
    );
    document.addEventListener('pointerdown', (ev) => {
        const t = ev.target as Node;
        if (!aboutBox.hidden && !aboutBox.contains(t) && !aboutBtn.contains(t)) setAbout(false);
    });
    history.scrollRestoration = 'manual';
    const onNav = () => {
        apply(parseRoute(location.hash));
        normalizeHash();
    };
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    document.addEventListener('keydown', (ev) => {
        if (!route.item || ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
        if (!modalEl.hidden) {
            if (ev.key === 'Escape') closeModal();
            else if (ev.key === 'ArrowDown' || ev.key === 'j') stepModal(1);
            else if (ev.key === 'ArrowUp' || ev.key === 'k') stepModal(-1);
            else return;
            ev.preventDefault();
            return;
        }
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
