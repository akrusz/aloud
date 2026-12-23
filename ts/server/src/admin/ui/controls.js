/** The knobs: credits, the pause, retreats. Everything here writes. */
import { act, api, card, day, h, int, num, plural, table, usd } from './lib.js';
import { grantForm } from './people.js';

export const title = 'Controls';
export const ranged = false;

/** @typedef {{ freeSignupCredits: number, freeGrantBudgetPerHour: number, betaBonusAndroidCredits: number, betaBonusIosCredits: number,
 *   meteredPaused: boolean, testerEmails?: string[], testerEmailCount?: number,
 *   minClientVersion: { desktop: string, android: string, ios: string } }} Config */
/** @typedef {{ providerCostUsd: number, events: number }} Spend */
/** @typedef {{ id: string, label: string, startsAt: number, endsAt: number, perAttendeeDailyCap: number | null, status: string,
 *   members: Array<{ email: string, spend: Spend, billableUsd: number }>, invites: string[], spend: Spend, billableUsd: number }} Retreat */

const KNOBS = /** @type {const} */ ([
    ['freeSignupCredits', 'Each new person'],
    ['freeGrantBudgetPerHour', 'All new people, an hour'],
    ['betaBonusAndroidCredits', 'Android sign-in bonus'],
    ['betaBonusIosCredits', 'iOS sign-in bonus'],
]);

/** @param {string} text @param {HTMLElement} control */
const field = (text, control) => h('label', { class: 'field' }, text, control);
const message = () => h('p', { class: 'message', role: 'status' });

function grant() {
    const email = h('input', { type: 'email', placeholder: 'someone@example.com', autocomplete: 'off' });
    return card('Grant credits', { note: 'Or open someone under People.' }, field('Email', email), grantForm(() => email.value.trim(), () => {}));
}

/** @param {Config} cfg */
function freeCredits(cfg) {
    const inputs = KNOBS.map(([key, label]) => ({ key, label, input: h('input', { type: 'number', min: 0, step: 1, value: cfg[key] }) }));
    const button = h('button', { type: 'submit' }, 'Save');
    const said = message();
    const form = h('form', {}, h('div', { class: 'fields' }, ...inputs.map((i) => field(i.label, i.input))), button, said);
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        void act(button, said, async () => {
            if (inputs.some((i) => i.input.value === '')) throw new Error('Every amount needs a number. 0 turns it off.');
            /** @type {Config} */
            const now = await api('/config', { method: 'PUT', body: Object.fromEntries(inputs.map((i) => [i.key, Number(i.input.value)])) });
            for (const i of inputs) i.input.value = String(now[i.key]);
            const off = inputs.filter((i) => now[i.key] === 0).map((i) => i.label.toLowerCase());
            return `Saved.${off.length ? ` Off: ${off.join(', ')}.` : ''}`;
        });
    });
    return card('Free credits', { note: 'Takes effect at once. 0 turns one off.' }, form);
}

/** @param {Config} cfg */
function pause(cfg) {
    const paused = h('input', { type: 'checkbox', checked: cfg.meteredPaused });
    const testers = h('textarea', { rows: 3, placeholder: 'you@example.com' }, (cfg.testerEmails ?? []).join('\n'));
    const button = h('button', { type: 'submit' }, 'Save');
    const said = message();
    const form = h(
        'form',
        {},
        h('label', { class: 'check' }, paused, 'Pause spending'),
        field('Testers, one email a line', testers),
        button,
        said
    );
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        void act(button, said, async () => {
            const emails = testers.value.split(/\n+/).map((x) => x.trim()).filter(Boolean);
            /** @type {Config} */
            const now = await api('/config', { method: 'PUT', body: { meteredPaused: paused.checked, testerEmails: emails } });
            testers.value = (now.testerEmails ?? []).join('\n');
            return now.meteredPaused ? `Saved. Paused for everyone but ${plural(now.testerEmails?.length ?? 0, 'tester')}.` : 'Saved. Spending is on.';
        });
    });
    return card(
        'Pause',
        { note: 'While paused, a session answers "come back later" and costs nobody anything. Testers are exempt, and also from the App Store sandbox cap.' },
        form
    );
}

/** @param {Retreat} r @param {() => void} refresh */
function retreat(r, refresh) {
    const now = Date.now() / 1000;
    const state = r.status === 'revoked' ? 'revoked' : r.endsAt < now ? 'ended' : r.startsAt > now ? 'not started' : 'active';
    const said = message();
    const email = h('input', { type: 'email', placeholder: 'attendee@example.com', 'aria-label': 'Attendee email', autocomplete: 'off' });
    const add = h('button', { type: 'submit' }, 'Add');
    const form = h('form', {}, h('div', { class: 'field-row' }, email, add));
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        void act(add, said, async () => {
            if (!email.value.trim()) throw new Error('Whose email?');
            const added = await api(`/retreats/${r.id}/members`, { method: 'POST', body: { email: email.value.trim() } });
            email.value = '';
            // Left on screen rather than refreshed away when it needs reading.
            if (added.unverified) return `Added ${added.email}. The address was never verified, so check with them that the account is theirs.`;
            refresh();
            return `Added ${added.email}.`;
        });
    });
    /** @param {string} label @param {string} sure @param {() => Promise<unknown>} work */
    const twoStep = (label, sure, work) => {
        const button = h('button', { type: 'button', class: 'quiet' }, label);
        let armed = false;
        button.addEventListener('click', () => {
            if (!armed) {
                armed = true;
                button.textContent = sure;
                button.classList.add('danger');
                return;
            }
            void act(button, said, async () => {
                await work();
                refresh();
                return 'Done.';
            });
        });
        return button;
    };
    const inert = state === 'revoked' || state === 'ended';
    return h(
        'details',
        { class: 'issue', open: state === 'active' },
        h('summary', {}, h('span', { class: 'issue-title' }, r.label, h('em', { class: `tag ${state === 'active' ? 'paid' : ''}` }, state)), h('span', { class: 'issue-when' }, `${day(r.startsAt)} to ${day(r.endsAt)} · ${plural(r.members.length, 'attendee')}`)),
        h('p', { class: 'note' }, `Cost us ${usd(r.spend.providerCostUsd)} over ${plural(r.spend.events, 'call')}. Suggested bill ${usd(r.billableUsd)}. ${r.perAttendeeDailyCap === null ? 'No daily cap' : `Cap ${num(r.perAttendeeDailyCap)} credits a day each`}.`),
        table(['Attendee', 'Our cost', 'Bill'], r.members.map((m) => [m.email, usd(m.spend.providerCostUsd), usd(m.billableUsd)]), 'Nobody has signed in yet.'),
        r.invites.length
            ? h('p', { class: 'note' }, `Waiting for a first Google or Apple sign-in: ${r.invites.join(', ')}. If they signed up with a password, add them again once the account exists.`)
            : null,
        inert ? null : form,
        said,
        inert
            ? twoStep('Delete', 'Really delete it and its attendee list?', () => api(`/retreats/${r.id}`, { method: 'DELETE' }))
            : twoStep('Revoke', 'Really stop it now for everyone?', () => api(`/retreats/${r.id}/revoke`, { method: 'POST' }))
    );
}

/** @param {Retreat[]} list @param {() => void} refresh */
function retreats(list, refresh) {
    const label = h('input', { autocomplete: 'off' });
    const start = h('input', { type: 'date' });
    const end = h('input', { type: 'date' });
    const cap = h('input', { type: 'number', min: 1, step: 1, placeholder: 'none' });
    const button = h('button', { type: 'submit' }, 'Create');
    const said = message();
    const form = h('form', {}, h('div', { class: 'fields' }, field('Name', label), field('First day', start), field('Last day', end), field('Credits a day each', cap)), button, said);
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        void act(button, said, async () => {
            if (!label.value.trim() || !start.value || !end.value) throw new Error('It needs a name and both dates.');
            // Whole days in local time, the last one included.
            const startsAt = new Date(`${start.value}T00:00:00`).getTime() / 1000;
            const endsAt = new Date(`${end.value}T23:59:59`).getTime() / 1000;
            if (endsAt <= startsAt) throw new Error('The last day is before the first.');
            await api('/retreats', { method: 'POST', body: { label: label.value.trim(), startsAt, endsAt, perAttendeeDailyCap: cap.value === '' ? null : Number(cap.value) } });
            refresh();
            return 'Created.';
        });
    });
    return card(
        'Retreats',
        { note: 'Unlimited use between two dates for the people you add by email.' },
        ...list.map((r) => retreat(r, refresh)),
        h('details', { class: 'inner fold' }, h('summary', {}, h('h3', {}, 'New retreat')), form)
    );
}

/** @param {{ refresh: () => void, signOut: () => void }} on @returns {Promise<{ node: Node }>} */
export async function load(on) {
    /** @type {[Config, Retreat[]]} */
    const [cfg, passes] = await Promise.all([api('/config'), api('/retreats')]);
    const v = cfg.minClientVersion;
    const oldest = Object.entries({ Desktop: v.desktop, Android: v.android, iOS: v.ios }).map(([name, version]) => `${name} ${version === '0.0.0' ? 'any' : version}`);
    return {
        node: h(
            'div',
            {},
            h('div', { class: 'pair' }, grant(), freeCredits(cfg)),
            retreats(passes, on.refresh),
            pause(cfg),
            h('p', { class: 'note' }, `Oldest app versions served, set by a release: ${oldest.join(', ')}.`),
            h('button', { type: 'button', class: 'quiet', onclick: on.signOut }, 'Sign out on this device')
        ),
    };
}
