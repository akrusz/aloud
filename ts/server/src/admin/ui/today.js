/** The Today view: is anything wrong, who is here, what it costs. */
import { $, ago, api, appName, card, clock, day, dayTime, exact, h, int, mark, minutes, pct, plural, pref, range, rangeHours, savePref, table, usd } from './lib.js';
import { timeline } from './timeline.js';
import { serviceBar } from './costs.js';

/** @typedef {import('../overview.js').Overview} Overview */
/** @typedef {Overview & { checks: import('../checks.js').Check[], estimates: import('../estimate-check.js').EstimateCheck }} Today */
/** @typedef {import('../../credits/incidents.js').IncidentKindSummary & import('../incident-kinds.js').IncidentMeaning} IncidentKind */
/** @typedef {import('../../credits/incidents.js').Incident & { account: string, own: boolean }} IncidentRow */

export const title = 'Today';
export const ranged = true;

const VISIT_GAP = 30 * 60;
const NEWEST = 8;
const ROWS = 20;

/** When the visit before this one ended, null on the first. A visit ends after
 *  half an hour away. Kept on the device, so each device has its own. */
function lastLook() {
    const now = Date.now() / 1000;
    const look = pref('look', { at: 0, before: 0 });
    if (look.at && now - look.at > VISIT_GAP) look.before = look.at;
    savePref('look', { at: now, before: look.before });
    return look.before || null;
}

/** @param {Overview['since']} since */
function sinceLine(since) {
    if (!since) return null;
    const sessions = since.sessions + since.brief;
    const parts = [
        since.purchases ? `${usd(since.revenueUsd)} from ${plural(since.purchases, 'purchase')}` : null,
        since.newPeople ? plural(since.newPeople, 'new person', 'new people') : null,
        sessions ? `${plural(sessions, 'session')} by ${plural(since.people, 'person', 'people')} (${minutes(since.minutes)})` : null,
        since.failures ? plural(since.failures, 'failure') : null,
        since.handled ? `${plural(since.handled, 'problem')} it recovered from` : null,
    ].filter(Boolean);
    return h('p', {}, `Since you last looked, ${dayTime(since.ts)}: ${parts.length ? parts.join(', ') : 'nothing new'}.`);
}

/** @param {IncidentKind} kind @param {IncidentRow[]} rows @param {number | null} look */
function incident(kind, rows, look) {
    const fresh = look !== null && kind.lastTs > look;
    const sameDay = day(kind.firstTs) === day(kind.lastTs);
    const spanWords =
        kind.count === 1 ? dayTime(kind.lastTs)
        : sameDay ? `${day(kind.lastTs)}, ${clock(kind.firstTs)} to ${clock(kind.lastTs)}`
        : `last ${dayTime(kind.lastTs)}`;
    const who = kind.sessions ? plural(kind.sessions, 'session') : kind.accounts ? plural(kind.accounts, 'account') : null;
    const list = h('div');
    const show = (/** @type {number} */ limit) =>
        list.replaceChildren(
            table(
                ['When', 'text:Who', 'text:Model', 'text:Detail'],
                rows.slice(0, limit).map((r) => [
                    h('span', { title: exact(r.ts), class: 'nowrap' }, dayTime(r.ts)),
                    r.own && r.sessionId ? h('a', { href: `/cloud/v1/admin/calls#${encodeURIComponent(r.sessionId)}` }, 'you') : r.own ? 'you' : r.account,
                    r.model,
                    h('span', { class: 'detail' }, r.detail),
                ])
            ),
            rows.length > limit ? h('button', { type: 'button', class: 'quiet', onclick: () => show(rows.length) }, `Show all ${rows.length}`) : ''
        );
    show(ROWS);
    return h(
        'details',
        { class: 'issue', id: `issue-${kind.kind}` },
        h(
            'summary',
            {},
            mark(kind.weight === 'failure' ? 'bad' : kind.weight === 'handled' ? 'look' : 'note'),
            h('span', { class: 'issue-title' }, kind.title, kind.count > 1 ? h('b', {}, ` ×${int(kind.count)}`) : null, fresh ? h('em', { class: 'new-tag' }, 'new') : null),
            h('span', { class: 'issue-when' }, [who, spanWords].filter(Boolean).join(' · '))
        ),
        h('p', { class: 'note' }, kind.means, ' ', h('code', {}, kind.kind)),
        list
    );
}

/** Open one incident and bring it into view. @param {Event} e @param {string} kind */
function showIncident(e, kind) {
    e.preventDefault();
    const row = /** @type {HTMLDetailsElement} */ ($(`issue-${kind}`));
    row.open = true;
    row.scrollIntoView({ block: 'center' });
}

const WEIGHT = { failure: 0, handled: 1, note: 2 };

/** @param {{ total: number, byKind: IncidentKind[], recent: IncidentRow[] }} report @param {number | null} look @param {string} span */
function incidents(report, look, span) {
    if (!report.byKind.length) {
        return h('section', { class: 'card quiet-card' }, mark('ok'), h('h2', {}, 'No incidents'), h('span', { class: 'note' }, `in the last ${span}`));
    }
    const kinds = [...report.byKind].sort((a, b) => WEIGHT[a.weight] - WEIGHT[b.weight] || b.lastTs - a.lastTs);
    return card('Incidents', { class: 'incidents' }, ...kinds.map((k) => incident(k, report.recent.filter((r) => r.kind === k.kind), look)));
}

/** @param {any[] | null} accounts @param {Overview} o @param {number | null} look */
function newest(accounts, o, look) {
    const more = h('a', { href: '#people' }, 'Everyone');
    if (!accounts) return card('New people', { note: 'This sign-in cannot read accounts.' });
    const j = o.joined;
    const funnel = j.signedUp
        ? `Of ${j.signedUp} who joined in this range, ${j.tried} had a session, ${j.cameBack} came back another day${j.paid ? `, ${j.paid} paid` : ''}.`
        : 'Nobody joined in this range.';
    return card(
        'New people',
        { aside: more, note: funnel },
        h(
            'ul',
            { class: 'people-list' },
            ...accounts.map((a) =>
                h(
                    'li',
                    {},
                    h(
                        'a',
                        { href: `#today/${a.id}` },
                        h('span', { class: 'person' }, a.email, look !== null && a.createdAt > look ? h('em', { class: 'new-tag' }, 'new') : null),
                        h('span', { class: 'person-when', title: exact(a.createdAt) }, ago(a.createdAt)),
                        h('small', {}, [a.lastActiveTs ? `last here ${ago(a.lastActiveTs)}` : 'no session yet', appName(a.lastClient)].filter(Boolean).join(' · '))
                    )
                )
            )
        )
    );
}

/** @param {Today} o @param {string} span */
function money(o, span) {
    const hours = (o.now.minutes + o.now.ownMinutes) / 60;
    const over = o.estimates.legs.filter((l) => l.verdict === 'over');
    const judged = o.estimates.legs.filter((l) => l.verdict !== 'thin' && l.verdict !== 'unlisted');
    return card(
        'What it costs',
        { aside: h('a', { href: '#costs' }, 'All costs') },
        h(
            'div',
            { class: 'figures' },
            h('div', {}, h('b', {}, usd(o.now.costUsd)), h('small', {}, span)),
            o.days === 30 ? null : h('div', {}, h('b', {}, usd((o.now.costUsd / o.days) * 30)), h('small', {}, 'a month at this rate')),
            hours >= 1 ? h('div', {}, h('b', {}, usd(o.now.costUsd / hours)), h('small', {}, 'an hour in session')) : null
        ),
        serviceBar([
            ['Model', o.byService.llm, 'llm'],
            ['Voice', o.byService.tts, 'tts'],
            ['Listening', o.byService.stt, 'stt'],
        ]),
        h('h3', {}, 'Rates the app shows'),
        judged.length
            ? h(
                  'ul',
                  { class: 'plain' },
                  over.length
                      ? over.map((l) =>
                            h('li', {}, mark('look'), h('span', {}, `${l.name}: ${l.measured.toFixed(1)} credits an hour, shown as ${l.shown?.high.toFixed(1)}`), h('b', {}, `+${pct(l.measured / (l.shown?.high || 1) - 1)}`))
                        )
                      : h('li', {}, mark('ok'), `All ${judged.length} we can measure hold up, in sessions of ${o.estimates.minMinutes} minutes or more.`)
              )
            : h('p', { class: 'note' }, 'Too few hours of long sessions to compare yet.')
    );
}

/** @returns {Promise<{ node: Node, alert: number }>} */
export async function load() {
    const { days, by, words } = range();
    const look = lastLook();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [o, report, accounts] = await Promise.all([
        /** @type {Promise<Today>} */ (api(`/overview?days=${days}&by=${by}&tz=${encodeURIComponent(tz)}${look ? `&since=${look}` : ''}`)),
        api(`/incidents?sinceHours=${rangeHours()}`),
        api(`/accounts?newest=${NEWEST}`).catch((err) => {
            if (err.status === 403) return null;
            throw err;
        }),
    ]);

    const off = o.checks.filter((c) => !c.ok);
    // A failure stops counting once it has been seen, or after a week on a
    // device that has not been here before.
    const since = look ?? Date.now() / 1000 - 7 * 86_400;
    const failing = /** @type {IncidentKind[]} */ (report.byKind).filter((k) => k.weight === 'failure' && k.lastTs > since);
    const count = off.length + failing.length;
    const state = failing.length ? 'bad' : off.length ? 'look' : 'calm';

    const node = h(
        'div',
        { class: 'today' },
        h(
            'section',
            { class: `verdict ${state}` },
            h('div', { class: 'orb', 'aria-hidden': 'true' }),
            h(
                'div',
                {},
                h('h1', {}, count === 0 ? 'All quiet.' : count === 1 ? 'One thing wants a look.' : `${int(count)} things want a look.`),
                sinceLine(o.since),
                off.length || failing.length
                    ? h(
                          'ul',
                          { class: 'plain' },
                          ...failing.map((k) => h('li', {}, mark('bad'), h('a', { href: '#today', onclick: (/** @type {Event} */ e) => showIncident(e, k.kind) }, k.title))),
                          ...off.map((c) => h('li', {}, mark('look'), h('a', { href: `#${c.where}` }, c.says ?? c.label)))
                      )
                    : null,
                h('p', { class: 'note' }, h('a', { href: '#health' }, `${o.checks.length - off.length} of ${o.checks.length} checks in range`))
            )
        ),
        incidents(report, look, words),
        timeline(o, words),
        h('div', { class: 'pair' }, newest(accounts, o, look), money(o, words))
    );
    return { node, alert: count };
}
