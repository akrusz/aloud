/**
 * What every view shares: elements, the API, and how numbers and times read.
 * Elements are built with h() and never from HTML strings, so a value from the
 * server can only ever be text.
 */

const TOKEN_KEY = 'aloud-admin-token';
const PREFS_KEY = 'aloud-admin-prefs';

/**
 * @template {keyof HTMLElementTagNameMap} T
 * @typedef {HTMLElementTagNameMap[T]} El
 */
/** @typedef {Node | string | number | null | undefined | false} Kid */

/** @param {Node} node @param {Array<Kid | Kid[]>} kids */
function append(node, kids) {
    for (const kid of kids.flat()) {
        if (kid === null || kid === undefined || kid === false) continue;
        node.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
}

/** @param {Element} node @param {Record<string, unknown>} attrs */
function setAttrs(node, attrs) {
    for (const [name, value] of Object.entries(attrs)) {
        if (value === null || value === undefined || value === false) continue;
        if (name.startsWith('on')) node.addEventListener(name.slice(2), /** @type {EventListener} */ (value));
        else node.setAttribute(name, value === true ? '' : String(value));
    }
}

/**
 * An element. `on*` attributes are listeners; false, null and undefined leave
 * an attribute or child out.
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {Array<Kid | Kid[]>} kids
 * @returns {El<T>}
 */
export function h(tag, attrs = {}, ...kids) {
    const node = document.createElement(tag);
    setAttrs(node, attrs);
    append(node, kids);
    return node;
}

/**
 * An SVG element.
 * @param {string} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {Array<Kid | Kid[]>} kids
 */
export function s(tag, attrs = {}, ...kids) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    setAttrs(node, attrs);
    append(node, kids);
    return node;
}

/** @param {string} id */
export function $(id) {
    const node = document.getElementById(id);
    if (!node) throw new Error(`no #${id}`);
    return node;
}

// ---- the credential and the API ---------------------------------------------

let token = localStorage.getItem(TOKEN_KEY) ?? '';
export const hasToken = () => token !== '';

/** @param {string} value */
export function useToken(value) {
    token = value;
}
export function keepToken() {
    localStorage.setItem(TOKEN_KEY, token);
}
export function forgetToken() {
    token = '';
    localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
    /** @param {string} message @param {number} status */
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

/**
 * @param {string} path under /cloud/v1/admin
 * @param {{ method?: string, body?: unknown }} [opts]
 * @returns {Promise<any>}
 */
export async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(`/cloud/v1/admin${path}`, {
        method,
        headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(answer?.error?.message ?? `HTTP ${res.status}`, res.status);
    return answer;
}

// ---- preferences ------------------------------------------------------------

/** @returns {Record<string, any>} */
function prefs() {
    try {
        return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') ?? {};
    } catch {
        return {};
    }
}
/** @param {string} key @param {any} fallback */
export const pref = (key, fallback) => prefs()[key] ?? fallback;
/** @param {string} key @param {unknown} value */
export function savePref(key, value) {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs(), [key]: value }));
}

// ---- the time range, shared by every view -----------------------------------

/** 13 and 52 whole weeks, so no bar of a weekly strip is a part week. */
export const RANGES = [
    { days: 7, label: 'Week', by: 'day', words: '7 days' },
    { days: 30, label: 'Month', by: 'day', words: '30 days' },
    { days: 91, label: 'Quarter', by: 'week', words: '13 weeks' },
    { days: 364, label: 'Year', by: 'week', words: '52 weeks' },
];
export const range = () => RANGES.find((r) => r.days === pref('days', 30)) ?? RANGES[1];

/** Hours back to midnight on the range's first day, which is where the Today
 *  view's strip starts, so every view covers the same stretch. */
export function rangeHours() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - range().days + 1);
    return ((Date.now() - start.getTime()) / 3_600_000).toFixed(3);
}

// ---- how things read --------------------------------------------------------

/** @param {number} n */
export const int = (n) => Math.round(n).toLocaleString();
/** Up to one decimal. @param {number} n */
export const num = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
/** Credits an hour: two decimals while small. @param {number} n */
export const rate = (n) => {
    const digits = n < 10 ? 2 : 1;
    return n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
/** @param {number} n */
export const pct = (n) => `${(n * 100).toFixed(0)}%`;
/** Money, keeping fractions of a cent legible. @param {number} n */
export function usd(n) {
    if (n === 0) return '$0';
    if (n < 0.01) return `$${n.toFixed(4)}`;
    return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
/** @param {number} n @param {string} one @param {string} [many] */
export const plural = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
/** @param {number} n */
export function minutes(n) {
    const total = Math.round(n);
    if (total < 60) return `${total}m`;
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    return rest && hours < 100 ? `${hours}h ${rest}m` : `${hours}h`;
}

/** @param {Date} d */
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** Calendar days between now and then. @param {number} ts epoch seconds */
export const daysAgo = (ts) => Math.round((midnight(new Date()) - midnight(new Date(ts * 1000))) / 86_400_000);
/** @param {number} ts */
export const clock = (ts) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** @param {number} ts */
export function day(ts) {
    const d = new Date(ts * 1000);
    const ago = daysAgo(ts);
    if (ago === 0) return 'today';
    if (ago === 1) return 'yesterday';
    if (ago < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
/** @param {number} ts */
export const dayTime = (ts) => `${day(ts)}, ${clock(ts)}`;
/** @param {number} ts */
export function ago(ts) {
    const min = (Date.now() / 1000 - ts) / 60;
    if (min < 1) return 'just now';
    if (min < 60) return `${Math.floor(min)}m ago`;
    if (min < 60 * 12) return `${Math.floor(min / 60)}h ago`;
    return day(ts);
}
/** The full date and time, for a title. @param {number} ts */
export const exact = (ts) => new Date(ts * 1000).toLocaleString();

const PLATFORMS = /** @type {Record<string, string>} */ ({ desktop: 'Desktop', android: 'Android', ios: 'iOS', web: 'Web' });
/** @param {{ platform: string, version: string } | null} client */
export const appName = (client) => (client ? `${PLATFORMS[client.platform] ?? client.platform} ${client.version}` : '');

/** Text with its first letter raised. @param {string} text */
export const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// ---- small pieces -----------------------------------------------------------

/**
 * @param {string} title
 * @param {{ note?: Kid | Kid[], aside?: Kid, class?: string }} opts
 * @param {Array<Kid | Kid[]>} kids
 */
export function card(title, { note, aside, class: extra = '' }, ...kids) {
    return h(
        'section',
        { class: `card ${extra}` },
        h('div', { class: 'card-head' }, h('h2', {}, title), aside),
        note ? h('p', { class: 'note' }, note) : null,
        ...kids
    );
}

/** @param {string} title @param {Array<Kid | Kid[]>} kids */
export function fold(title, ...kids) {
    return h('details', { class: 'card fold' }, h('summary', {}, h('h2', {}, title)), ...kids);
}

/**
 * A table whose first column is text and the rest numbers, unless a head cell
 * says 'text:'.
 * @param {string[]} head
 * @param {Array<Kid[]>} rows
 * @param {string} [empty]
 */
export function table(head, rows, empty = 'Nothing in this range.') {
    if (!rows.length) return h('p', { class: 'empty' }, empty);
    const text = head.map((name, i) => i === 0 || name.startsWith('text:'));
    const cls = (/** @type {number} */ i) => (text[i] ? '' : 'num');
    return h(
        'div',
        { class: 'table-wrap' },
        h(
            'table',
            {},
            h('thead', {}, h('tr', {}, ...head.map((name, i) => h('th', { class: cls(i) }, name.replace('text:', ''))))),
            h('tbody', {}, ...rows.map((row) => h('tr', {}, ...row.map((cell, i) => h('td', { class: cls(i) }, cell)))))
        )
    );
}

/** A status mark: always beside words, never the only sign.
 *  @param {'bad' | 'look' | 'ok' | 'note'} kind */
export function mark(kind) {
    const shape = {
        bad: s('path', { d: 'M8 1.5 15 14H1Z M8 6v4 M8 11.6v.4' }),
        look: s('path', { d: 'M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M8 4.8v4 M8 11v.4' }),
        ok: s('path', { d: 'M3 8.5 6.5 12 13 4.5' }),
        note: s('path', { d: 'M8 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6' }),
    }[kind];
    return s('svg', { class: `mark ${kind}`, viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' }, shape);
}

/**
 * Run `work` from a button, holding it down meanwhile and putting the outcome
 * in `message`.
 * @param {HTMLButtonElement} button
 * @param {HTMLElement} message
 * @param {() => Promise<string>} work
 */
export async function act(button, message, work) {
    button.disabled = true;
    message.className = 'message';
    try {
        message.textContent = await work();
        message.classList.add('ok');
    } catch (err) {
        message.textContent = err instanceof Error ? err.message : String(err);
        message.classList.add('bad');
    } finally {
        button.disabled = false;
    }
}
