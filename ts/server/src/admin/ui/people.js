/** Everyone with an account, and the sheet for one of them: look, grant, delete. */
import { $, act, ago, api, appName, day, daysAgo, exact, h, int, num, plural, pref, savePref, sentence, table } from './lib.js';

export const title = 'People';
export const ranged = false;

/** @typedef {{ id: string, email: string, createdAt: number, lastActiveTs: number | null, balance: number, granted: number,
 *   debited: number, purchased: boolean, providers: string[], deleted: boolean, own: boolean,
 *   lastClient: import('../../credits/store.js').ClientSeen | null }} Person */

const PAGE = 100;
const PROVIDERS = /** @type {Record<string, string>} */ ({ google: 'Google', apple: 'Apple', email: 'Email' });

/** @type {Record<string, { label: string, keep: (p: Person) => boolean }>} */
const FILTERS = {
    all: { label: 'Everyone', keep: (p) => !p.deleted },
    active: { label: 'Here this month', keep: (p) => !p.deleted && p.lastActiveTs !== null && daysAgo(p.lastActiveTs) <= 30 },
    never: { label: 'No session yet', keep: (p) => !p.deleted && p.lastActiveTs === null },
    out: { label: 'Out of credits', keep: (p) => !p.deleted && p.debited > 0 && p.balance < 1 },
    paid: { label: 'Paid', keep: (p) => !p.deleted && p.purchased },
    deleted: { label: 'Deleted', keep: (p) => p.deleted },
};
/** @type {Record<string, { label: string, by: (p: Person) => number }>} */
const SORTS = {
    joined: { label: 'Newest', by: (p) => p.createdAt },
    active: { label: 'Last here', by: (p) => p.lastActiveTs ?? 0 },
    spent: { label: 'Most used', by: (p) => p.debited },
    balance: { label: 'Biggest balance', by: (p) => p.balance },
};

let query = '';

/** A deleted account's email is a placeholder, so only its id can match.
 *  @param {Person} p */
const searchText = (p) =>
    [p.id, p.deleted ? '' : p.email, ...p.providers, appName(p.lastClient)].join(' ').toLowerCase();

/** @param {Person} p */
const signIns = (p) => p.providers.map((x) => PROVIDERS[x] ?? x).join(', ');

/** The heading a signup falls under. @param {number} ts */
function joinedGroup(ts) {
    const ago = daysAgo(ts);
    if (ago <= 1) return sentence(day(ts));
    if (ago < 7) return 'This week';
    return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** @param {Person} p */
function row(p) {
    return h(
        'a',
        { class: 'row', href: `#people/${p.id}` },
        h('span', { class: 'person' }, p.deleted ? h('i', {}, 'deleted account') : p.email, p.own ? h('em', { class: 'tag' }, 'you') : null, p.purchased ? h('em', { class: 'tag paid' }, 'paid') : null),
        h('span', { 'data-label': 'joined', title: exact(p.createdAt) }, day(p.createdAt)),
        h('span', { class: p.lastActiveTs ? 'seen' : '', title: p.lastActiveTs ? exact(p.lastActiveTs) : '' }, p.lastActiveTs ? ago(p.lastActiveTs) : 'no session yet'),
        h('span', { class: 'num', 'data-label': 'left' }, num(p.balance)),
        h('span', { class: 'num', 'data-label': 'used' }, num(p.debited)),
        h('span', { class: 'wide' }, signIns(p)),
        h('span', { class: 'wide' }, appName(p.lastClient))
    );
}

/** @returns {Promise<{ node: Node }>} */
export async function load() {
    /** @type {Person[]} */
    const everyone = await api('/accounts');
    let shown = PAGE;
    const list = h('div', { class: 'rows' });
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' });

    function draw() {
        const filter = pref('peopleFilter', 'all') in FILTERS ? pref('peopleFilter', 'all') : 'all';
        const sort = pref('peopleSort', 'joined') in SORTS ? pref('peopleSort', 'joined') : 'joined';
        const q = query.trim().toLowerCase();
        const matching = everyone.filter((p) => !q || searchText(p).includes(q));
        chips.replaceChildren(
            ...Object.entries(FILTERS).map(([id, f]) =>
                h(
                    'button',
                    { type: 'button', 'aria-pressed': String(id === filter), onclick: () => { savePref('peopleFilter', id); shown = PAGE; draw(); } },
                    f.label,
                    ' ',
                    h('small', {}, int(matching.filter(f.keep).length))
                )
            )
        );
        const rows = matching.filter(FILTERS[filter].keep).sort((a, b) => SORTS[sort].by(b) - SORTS[sort].by(a));
        /** @type {Node[]} */
        const out = [
            h('div', { class: 'row head', 'aria-hidden': 'true' }, ...['Email', 'Joined', 'Last here', 'Left', 'Used', 'Sign-in', 'App'].map((t, i) => h('span', { class: i === 3 || i === 4 ? 'num' : i > 4 ? 'wide' : '' }, t))),
        ];
        let group = '';
        for (const p of rows.slice(0, shown)) {
            const g = sort === 'joined' ? joinedGroup(p.createdAt) : '';
            if (g && g !== group) out.push(h('h3', {}, g));
            group = g;
            out.push(row(p));
        }
        if (!rows.length) out.push(h('p', { class: 'empty' }, q ? 'Nobody matches.' : 'Nobody here.'));
        if (rows.length > shown) out.push(h('button', { type: 'button', class: 'quiet', onclick: () => { shown += PAGE; draw(); } }, `Show ${int(Math.min(PAGE, rows.length - shown))} more`));
        list.replaceChildren(...out);
    }

    const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search by email, id, sign-in or app version', autocomplete: 'off', value: query });
    search.addEventListener('input', () => { query = search.value; shown = PAGE; draw(); });
    const sorter = h(
        'select',
        { 'aria-label': 'Order' },
        ...Object.entries(SORTS).map(([id, o]) => h('option', { value: id, selected: id === pref('peopleSort', 'joined') }, o.label))
    );
    sorter.addEventListener('change', () => { savePref('peopleSort', sorter.value); draw(); });
    draw();
    return { node: h('section', { class: 'card people' }, h('div', { class: 'field-row' }, search, sorter), chips, list) };
}

// ---- one person --------------------------------------------------------------

const REASONS = /** @type {Record<string, string>} */ ({ admin_grant: 'You granted credits' });
const KINDS = /** @type {Record<string, string>} */ ({ signup_grant: 'Free credits', purchase: 'Bought credits', refund: 'Refund' });

/** The ledger newest first, a day's metered calls folded into one line.
 *  @param {import('../../credits/store.js').LedgerEntry[]} entries */
function ledger(entries) {
    /** @type {Array<{ ts: number, words: string, amount: number, calls: number, dayKey: string }>} */
    const lines = [];
    for (const e of [...entries].sort((a, b) => b.createdAt - a.createdAt)) {
        const metered = e.kind === 'debit' || e.kind === 'hold' || e.kind === 'hold_release';
        const dayKey = metered ? new Date(e.createdAt * 1000).toDateString() : '';
        const open = metered ? lines.find((l) => l.dayKey === dayKey) : undefined;
        if (open) {
            open.amount += e.amount;
            open.calls += e.kind === 'debit' ? 1 : 0;
        } else {
            const words = metered ? '' : (REASONS[e.reason] ?? `${KINDS[e.kind] ?? e.kind}: ${e.reason}`);
            lines.push({ ts: e.createdAt, words, amount: e.amount, calls: e.kind === 'debit' ? 1 : 0, dayKey });
        }
    }
    return table(
        ['When', 'text:What', 'Credits'],
        lines.map((l) => [
            h('span', { class: 'nowrap', title: exact(l.ts) }, day(l.ts)),
            l.words || `Used, ${plural(l.calls, 'call')}`,
            h('span', { class: l.amount > 0 ? 'plus' : '' }, `${l.amount > 0 ? '+' : ''}${num(l.amount)}`),
        ]),
        'Nothing in the ledger.'
    );
}

/** @param {() => string} email whose, read when it is sent @param {(balance: number) => void} granted */
export function grantForm(email, granted) {
    const amount = h('input', { type: 'number', min: 1, step: 1, inputmode: 'numeric', placeholder: 'Credits', 'aria-label': 'Credits to grant' });
    const button = h('button', { type: 'submit' }, 'Grant');
    const message = h('p', { class: 'message', role: 'status' });
    const form = h(
        'form',
        { class: 'grant' },
        h('div', { class: 'chips' }, ...[10, 25, 50, 100].map((n) => h('button', { type: 'button', onclick: () => { amount.value = String(n); button.focus(); } }, `${n}`))),
        h('div', { class: 'field-row' }, amount, button),
        message
    );
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        void act(button, message, async () => {
            const credits = Number(amount.value);
            if (!(credits > 0)) throw new Error('How many credits?');
            const to = email();
            if (!to) throw new Error('Whose email?');
            const r = await api('/grant', { method: 'POST', body: { email: to, credits } });
            amount.value = '';
            granted(r.balance);
            return `Granted ${num(credits)} to ${to}. They have ${num(r.balance)} now.`;
        });
    });
    return form;
}

/** Deleting takes the email typed back, so no stray tap can do it.
 *  @param {{ id: string, email: string }} account @param {() => void} done */
function deleteForm(account, done) {
    const typed = h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Type their email to confirm', placeholder: account.email });
    const button = h('button', { type: 'submit', class: 'danger', disabled: true }, 'Delete for good');
    const message = h('p', { class: 'message', role: 'status' });
    const matches = () => typed.value.trim().toLowerCase() === account.email.trim().toLowerCase();
    typed.addEventListener('input', () => { button.disabled = !matches(); });
    const form = h('form', {}, h('div', { class: 'field-row' }, typed, button), message);
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!matches()) return;
        void act(button, message, async () => {
            await api(`/accounts/${encodeURIComponent(account.id)}/delete`, { method: 'POST' });
            done();
            return 'Deleted.';
        });
    });
    return h(
        'details',
        { class: 'inner fold' },
        h('summary', {}, h('h3', {}, 'Delete this account')),
        h('p', { class: 'note' }, 'Scrubs the email, frees the sign-ins and empties the balance. It cannot be undone. Type their email to confirm.'),
        form
    );
}

/**
 * Open the sheet for one account.
 * @param {string} id
 * @param {{ close: () => void, changed: () => void }} on
 */
export async function openPerson(id, on) {
    const sheet = /** @type {HTMLDialogElement} */ ($('sheet'));
    /** @type {{ account: import('../../credits/store.js').Account & { providers: string[] }, balance: number, entries: import('../../credits/store.js').LedgerEntry[] }} */
    const { account, balance, entries } = await api(`/accounts/${encodeURIComponent(id)}`);
    const used = entries.filter((e) => e.kind === 'debit').reduce((t, e) => t - e.amount, 0);
    const last = entries.filter((e) => e.kind === 'debit').reduce((t, e) => Math.max(t, e.createdAt), 0);
    const left = h('b', {}, num(balance));
    const gone = account.deletedAt != null;
    sheet.replaceChildren(
        h('div', { class: 'card-head' }, h('h2', { class: 'person' }, gone ? 'Deleted account' : account.email), h('button', { type: 'button', class: 'quiet', onclick: on.close }, 'Close')),
        h(
            'div',
            { class: 'figures' },
            h('div', {}, left, h('small', {}, 'credits left')),
            h('div', {}, h('b', {}, num(used)), h('small', {}, 'used')),
            h('div', {}, h('b', {}, sentence(day(account.createdAt))), h('small', {}, 'joined')),
            h('div', {}, h('b', {}, last ? sentence(ago(last)) : 'Never'), h('small', {}, 'last spent credits'))
        ),
        h('p', { class: 'note' }, [account.providers.map((p) => PROVIDERS[p] ?? p).join(', '), appName(account.lastClient ?? null), account.emailVerified ? null : 'email not verified'].filter(Boolean).join(' · ')),
        gone ? h('p', { class: 'note' }, 'Scrubbed: no email, no sign-ins, no balance.') : h('h3', {}, 'Grant credits'),
        gone ? '' : grantForm(() => account.email, (n) => { left.textContent = num(n); on.changed(); }),
        h('h3', {}, 'Credits'),
        ledger(entries),
        gone ? '' : deleteForm(account, () => { on.changed(); on.close(); }),
        h('p', { class: 'note' }, h('code', {}, account.id))
    );
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
}
