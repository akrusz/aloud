/**
 * The panel: signing in, the tabs, and keeping the open view fresh. A view is a
 * module with a title, whether the time range applies to it, and load(), which
 * fetches and returns a node. The address is #view, or #view/id with that
 * person's sheet open over it.
 */
import { $, ApiError, api, clock, forgetToken, h, hasToken, keepToken, range, RANGES, savePref, useToken } from './lib.js';
import * as today from './today.js';
import * as people from './people.js';
import * as costs from './costs.js';
import * as health from './health.js';
import * as controls from './controls.js';

/** @type {Record<string, { title: string, ranged: boolean, load: (on: { refresh: () => void, signOut: () => void }) => Promise<{ node: Node, alert?: number }> }>} */
const VIEWS = { today, people, costs, health, controls };
const FRESH_MS = 60_000;
/** Older than this, what is on screen gives way even to an open detail. */
const STALE_MS = 10 * 60_000;

const view = $('view');
const sheet = /** @type {HTMLDialogElement} */ ($('sheet'));
const refreshButton = /** @type {HTMLButtonElement} */ ($('refresh'));

let current = '';
let loadedAt = 0;
let loads = 0;

function route() {
    const [name = '', id = ''] = location.hash.slice(1).split('/');
    return { name: name in VIEWS ? name : 'today', id: decodeURIComponent(id) };
}

/** @param {unknown} err */
function fail(err) {
    if (err instanceof ApiError && err.status === 401) {
        signedOut('Your sign-in has run out. Sign in again.');
        return;
    }
    const notice = $('notice');
    notice.textContent = `Could not load: ${err instanceof Error ? err.message : err}`;
    notice.hidden = false;
}

async function refresh() {
    const name = route().name;
    const mine = ++loads;
    view.classList.add('loading');
    try {
        const { node, alert } = await VIEWS[name].load({ refresh, signOut: () => signedOut() });
        if (mine !== loads) return;
        view.replaceChildren(node);
        loadedAt = Date.now();
        refreshButton.textContent = `↻ ${clock(loadedAt / 1000)}`;
        refreshButton.setAttribute('aria-label', `Refresh. Updated ${clock(loadedAt / 1000)}`);
        $('notice').hidden = true;
        if (alert !== undefined) document.title = alert ? `(${alert}) aloud admin` : 'aloud admin';
    } catch (err) {
        if (mine === loads) fail(err);
    } finally {
        if (mine === loads) view.classList.remove('loading');
    }
}

function drawTabs() {
    $('tabs').replaceChildren(
        ...Object.entries(VIEWS).map(([name, v]) => h('a', { href: `#${name}`, 'aria-current': name === current ? 'page' : null }, v.title))
    );
    const ranged = VIEWS[current].ranged;
    $('range').replaceChildren(
        ...(ranged ? RANGES : []).map((r) =>
            h('button', { type: 'button', 'aria-pressed': String(r.days === range().days), onclick: () => { savePref('days', r.days); drawTabs(); void refresh(); } }, r.label)
        )
    );
}

function closeSheet() {
    if (route().id) location.hash = `#${current}`;
    else if (sheet.open) sheet.close();
}

async function follow() {
    const { name, id } = route();
    if (name !== current) {
        current = name;
        drawTabs();
        view.replaceChildren();
        window.scrollTo(0, 0);
        void refresh();
    }
    if (!id) {
        if (sheet.open) sheet.close();
        return;
    }
    try {
        await people.openPerson(id, { close: closeSheet, changed: () => void refresh() });
    } catch (err) {
        fail(err);
    }
}

// ---- signing in --------------------------------------------------------------

/** @param {string} [why] */
function signedOut(why = '') {
    forgetToken();
    if (sheet.open) sheet.close();
    $('app').hidden = true;
    $('signIn').hidden = false;
    $('signInMessage').textContent = why;
    current = '';
    view.replaceChildren();
    offerGoogle();
}

async function signIn() {
    $('signInMessage').textContent = 'Connecting…';
    try {
        await api('/config');
    } catch (err) {
        if (err instanceof ApiError && err.status === 401) forgetToken();
        $('signIn').hidden = false;
        $('signInMessage').textContent = err instanceof Error ? err.message : String(err);
        offerGoogle();
        return;
    }
    keepToken();
    $('signIn').hidden = true;
    $('app').hidden = false;
    current = '';
    void follow();
}

let googleOffered = false;
/** Anyone can press this button; the server lets in only the listed accounts. */
function offerGoogle() {
    const clientId = document.querySelector('meta[name=google-client-id]')?.getAttribute('content');
    if (!clientId || googleOffered) return;
    googleOffered = true;
    const script = h('script', { src: 'https://accounts.google.com/gsi/client', async: true });
    script.addEventListener('load', () => {
        const google = /** @type {any} */ (window).google?.accounts?.id;
        if (!google) return;
        google.initialize({
            client_id: clientId,
            callback: async (/** @type {{ credential?: string }} */ answer) => {
                $('signInMessage').textContent = 'Signing in…';
                try {
                    const res = await fetch('/cloud/v1/auth/google', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ idToken: answer.credential }),
                    });
                    const body = await res.json();
                    if (!body?.token) throw new Error(body?.error?.message ?? 'Google sign-in failed.');
                    useToken(body.token);
                    await signIn();
                } catch (err) {
                    $('signInMessage').textContent = err instanceof Error ? err.message : String(err);
                }
            },
        });
        google.renderButton($('googleButton'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', width: 240 });
    });
    document.head.append(script);
}

$('tokenForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = /** @type {HTMLInputElement} */ ($('token'));
    if (!input.value.trim()) return;
    useToken(input.value.trim());
    input.value = '';
    void signIn();
});

// ---- staying fresh -----------------------------------------------------------

/** Someone reading or typing keeps what is on screen. */
const busy = () => view.querySelector('details[open]') !== null || view.contains(document.activeElement);

function tick() {
    if (document.hidden || $('app').hidden || current !== 'today') return;
    const age = Date.now() - loadedAt;
    if (age >= (busy() ? STALE_MS : FRESH_MS) && !sheet.open) void refresh();
}
setInterval(tick, FRESH_MS / 4);
document.addEventListener('visibilitychange', tick);

refreshButton.addEventListener('click', () => void refresh());
sheet.addEventListener('close', closeSheet);
sheet.addEventListener('click', (e) => {
    if (e.target === sheet) closeSheet();
});
window.addEventListener('hashchange', () => {
    if (!$('app').hidden) void follow();
});

if (hasToken()) void signIn();
else signedOut();
