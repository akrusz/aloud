/**
 * The strip on the Today view: five lanes over one row of days (or weeks), so
 * a jump in spend can be read against who arrived and what broke. Each lane has
 * its own scale. Point at a column, tap it or arrow to it for its numbers; the
 * same numbers are in the table underneath.
 */
import { h, int, minutes, plural, s, table, usd } from './lib.js';

/** @typedef {import('../overview.js').Overview} Overview */
/** @typedef {import('../overview.js').OverviewBucket} Bucket */
/** @typedef {{ slot: number, bar: number, x: (i: number) => number }} Columns */

const GAP = 1.5;
const MIN_BLOCK = 2.5;
const LABEL_ROOM = 16;

/** @param {number[]} list */
const total = (list) => list.reduce((a, b) => a + b, 0);

/** @param {string} key YYYY-MM-DD @param {Intl.DateTimeFormatOptions} opts */
const dayWords = (key, opts) => new Date(`${key}T12:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

/** @param {Bucket} b */
const when = (b) =>
    b.from === b.to
        ? dayWords(b.from, { weekday: 'short', month: 'short', day: 'numeric' })
        : `${dayWords(b.from, { month: 'short', day: 'numeric' })} to ${dayWords(b.to, { month: 'short', day: 'numeric' })}`;

/** The tallest column's value, over it.
 *  @param {number} i @param {number} n @param {number} x @param {number} y @param {string} text */
function peakLabel(i, n, x, y, text) {
    const anchor = i < n * 0.1 ? 'start' : i > n * 0.9 ? 'end' : 'middle';
    return s('text', { x, y: y - 4, 'text-anchor': anchor, class: 'peak' }, text);
}

/** @param {Bucket[]} buckets @param {Columns} c @param {number} H */
function newPeople(buckets, c, H) {
    const max = Math.max(...buckets.map((b) => b.newPeople));
    if (!max) return [];
    const r = Math.min(4, (c.slot - 2) / 2, (H / max - 2) / 2);
    const step = r * 2 + 2;
    if (r >= 1.8) {
        return buckets.flatMap((b, i) =>
            Array.from({ length: b.newPeople }, (_, k) => s('circle', { class: 'new', cx: c.x(i), cy: H - r - k * step, r }))
        );
    }
    return bars(buckets, c, H, (b) => [[b.newPeople, 'new']], int);
}

/**
 * Stacked columns with a label over the tallest.
 * @param {Bucket[]} buckets @param {Columns} c @param {number} H
 * @param {(b: Bucket) => Array<[number, string]>} parts bottom first
 * @param {(n: number) => string} words
 */
function bars(buckets, c, H, parts, words) {
    const sums = buckets.map((b) => total(parts(b).map(([v]) => v)));
    const max = Math.max(...sums);
    if (max <= 0) return [];
    const scale = (H - LABEL_ROOM) / max;
    const out = buckets.flatMap((b, i) => {
        let y = H;
        return parts(b).flatMap(([value, cls]) => {
            if (value <= 0) return [];
            const height = Math.max(1, value * scale - (y < H ? GAP : 0));
            y -= height + (y < H ? GAP : 0);
            return [s('rect', { class: cls, x: c.x(i) - c.bar / 2, y, width: c.bar, height, rx: Math.min(2, c.bar / 3) })];
        });
    });
    const peak = sums.indexOf(max);
    return [...out, peakLabel(peak, buckets.length, c.x(peak), H - max * scale, words(max))];
}

/** One block a session, as tall as it was long, the operator's own on top.
 *  Past the number that fit as blocks, plain columns of time.
 *  @param {Bucket[]} buckets @param {Columns} c @param {number} H */
function sessions(buckets, c, H) {
    const room = H - LABEL_ROOM;
    const columns = buckets.map((b) => [
        ...b.sessions.map((m) => ({ m, cls: 'session' })),
        ...b.ownSessions.map((m) => ({ m, cls: 'own' })),
    ]);
    if (!columns.some((col) => col.length)) return [];
    const height = (/** @type {{ m: number }[]} */ col, /** @type {number} */ k) =>
        total(col.map(({ m }) => Math.max(MIN_BLOCK, m * k))) + GAP * Math.max(0, col.length - 1);
    if (columns.some((col) => height(col, 0) > room)) {
        return bars(buckets, c, H, (b) => [[total(b.sessions), 'session'], [total(b.ownSessions), 'own']], minutes);
    }
    // The largest scale at which every column still fits.
    let low = 0;
    let high = 4;
    for (let i = 0; i < 24; i++) {
        const mid = (low + high) / 2;
        if (columns.every((col) => height(col, mid) <= room)) low = mid;
        else high = mid;
    }
    const out = columns.flatMap((col, i) => {
        let y = H;
        return col.map(({ m, cls }) => {
            const height = Math.max(MIN_BLOCK, m * low);
            y -= height;
            const block = s('rect', { class: cls, x: c.x(i) - c.bar / 2, y, width: c.bar, height, rx: Math.min(2, c.bar / 3, height / 2) });
            y -= GAP;
            return block;
        });
    });
    const longest = buckets.map((b) => total(b.sessions) + total(b.ownSessions));
    const peak = longest.indexOf(Math.max(...longest));
    if (longest[peak] > 0) out.push(peakLabel(peak, buckets.length, c.x(peak), H - height(columns[peak], low), minutes(longest[peak])));
    return out;
}

/** A triangle where something failed, a ring where it was recovered.
 *  @param {Bucket[]} buckets @param {Columns} c @param {number} H */
function trouble(buckets, c, H) {
    const r = Math.min(5, c.slot / 2 - 0.5);
    return buckets.flatMap((b, i) => {
        const x = c.x(i);
        const y = b.failures && b.handled ? H / 2 - r - 1 : H / 2;
        return [
            b.failures ? s('path', { class: 'failure', d: `M${x} ${y - r}L${x + r} ${y + r * 0.8}H${x - r}Z` }) : null,
            b.handled ? s('circle', { class: 'handled', cx: x, cy: b.failures ? H / 2 + r + 2 : H / 2, r: r * 0.72 }) : null,
        ].filter((n) => n !== null);
    });
}

/** @param {Bucket[]} buckets @param {Columns} c @param {number} W */
function axis(buckets, c, W) {
    const n = buckets.length;
    const weekly = buckets[0].from !== buckets[0].to;
    const wanted = Math.max(2, Math.floor(W / (weekly || n > 7 ? 64 : 44)));
    const every = Math.max(1, Math.ceil(n / wanted));
    return buckets.flatMap((b, i) => {
        // Counted back from today, so the last column always has its label.
        if ((n - 1 - i) % every) return [];
        const text = n <= 7 ? dayWords(b.from, { weekday: 'short' }) : dayWords(b.from, { month: 'short', day: 'numeric' });
        const anchor = i === n - 1 && n > 7 ? 'end' : c.x(i) < 20 ? 'start' : 'middle';
        return [s('text', { x: anchor === 'end' ? W : anchor === 'start' ? 0 : c.x(i), y: 14, 'text-anchor': anchor }, text)];
    });
}

/** @param {Bucket} b */
function readout(b) {
    const people = b.sessions.length
        ? `${plural(b.people, 'person', 'people')}, ${plural(b.sessions.length, 'session')}, ${minutes(total(b.sessions))}`
        : 'no sessions';
    return [
        h('b', {}, when(b)),
        b.newPeople ? `${int(b.newPeople)} new` : null,
        people,
        b.ownSessions.length ? `you ${minutes(total(b.ownSessions))}` : null,
        usd(b.costUsd),
        b.revenueUsd ? `${usd(b.revenueUsd)} in` : null,
        b.failures ? plural(b.failures, 'failure') : null,
        b.handled ? `${int(b.handled)} recovered` : null,
    ]
        .filter((part) => part !== null)
        .map((part) => h('span', {}, part));
}

/** @param {Overview} o @param {string} span "30 days" */
export function timeline(o, span) {
    const { now, before, buckets } = o;
    // Nothing to compare with when the range reaches back past the first person.
    const compared = before.newPeople > 0 || before.minutes > 0 || before.costUsd > 0;
    const than = (/** @type {string} */ words) => (compared ? `${words} the ${span} before` : null);
    const key = (/** @type {string} */ cls, /** @type {string} */ words) => h('span', { class: 'key' }, h('i', { class: cls }), words);

    const lanes = [
        {
            name: 'New people',
            figure: int(now.newPeople),
            notes: [than(int(before.newPeople))],
            height: 46,
            draw: newPeople,
        },
        {
            name: 'Time in session',
            figure: minutes(now.minutes),
            notes: [
                `${plural(now.people, 'person', 'people')}, ${plural(now.sessions, 'session')}, ${int(now.brief)} brief`,
                than(minutes(before.minutes)),
                now.ownSessions ? h('span', { class: 'keys' }, key('session', 'people'), key('own', `you, ${minutes(now.ownMinutes)}`)) : null,
            ],
            height: 128,
            draw: sessions,
        },
        {
            name: 'Money in',
            figure: usd(now.revenueUsd),
            notes: [now.purchases ? `${plural(now.purchases, 'purchase')}, before fees` : null, than(usd(before.revenueUsd))],
            height: 52,
            draw: (/** @type {Bucket[]} */ b, /** @type {Columns} */ c, /** @type {number} */ H) => bars(b, c, H, (x) => [[x.revenueUsd, 'income']], usd),
        },
        {
            name: 'Spend',
            figure: usd(now.costUsd),
            notes: [
                than(usd(before.costUsd)),
                now.ownCostUsd ? h('span', { class: 'keys' }, key('spend', 'people'), key('own', `you, ${usd(now.ownCostUsd)}`)) : null,
            ],
            height: 64,
            draw: (/** @type {Bucket[]} */ b, /** @type {Columns} */ c, /** @type {number} */ H) =>
                bars(b, c, H, (x) => [[x.costUsd - x.ownCostUsd, 'spend'], [x.ownCostUsd, 'own']], usd),
        },
        {
            name: 'Trouble',
            figure: int(now.failures),
            notes: [
                h('span', { class: 'keys' }, key('failure', now.failures === 1 ? 'failure' : 'failures'), key('handled', `${int(now.handled)} recovered`)),
            ],
            height: 30,
            draw: trouble,
        },
    ];

    const says = h('p', { class: 'readout', 'aria-live': 'polite' });
    const hint = 'Each block is one session, as tall as it was long.';
    says.textContent = hint;

    const strips = lanes.map((lane) => ({ lane, box: h('div', { class: 'strip' }) }));
    const axisBox = h('div', { class: 'strip axis' });
    const body = h(
        'div',
        { class: 'lanes', tabindex: 0, role: 'group', 'aria-label': `By ${o.bucketDays > 1 ? 'week' : 'day'}. Arrow keys move along it.` },
        ...strips.map(({ lane, box }) =>
            h(
                'div',
                { class: 'lane' },
                h('div', { class: 'lane-figure' }, h('h3', {}, lane.name), h('b', {}, lane.figure), ...lane.notes.map((n) => n && h('small', {}, n))),
                box
            )
        ),
        h('div', { class: 'lane' }, h('div', { class: 'lane-figure' }), axisBox)
    );

    /** @type {number | null} */
    let at = null;
    /** @type {Element[]} */
    let cursors = [];
    let width = 0;

    /** @param {number | null} i */
    function select(i) {
        at = i;
        for (const c of cursors) {
            c.setAttribute('x', String(((i ?? 0) * width) / buckets.length));
            c.classList.toggle('on', i !== null);
        }
        if (i === null) says.textContent = hint;
        else says.replaceChildren(...readout(buckets[i]));
    }

    function draw() {
        const W = axisBox.clientWidth;
        if (!W || W === width) return;
        width = W;
        const slot = W / buckets.length;
        const columns = { slot, bar: Math.min(24, Math.max(2, slot - 3)), x: (/** @type {number} */ i) => (i + 0.5) * slot };
        cursors = [];
        for (const { lane, box } of strips) {
            const cursor = s('rect', { class: 'cursor', y: 0, width: slot, height: lane.height });
            cursors.push(cursor);
            box.replaceChildren(
                s(
                    'svg',
                    { width: W, height: lane.height, 'aria-hidden': 'true' },
                    cursor,
                    s('line', { class: 'base', x1: 0, x2: W, y1: lane.height - 0.5, y2: lane.height - 0.5 }),
                    ...lane.draw(buckets, columns, lane.height - 1)
                )
            );
        }
        axisBox.replaceChildren(s('svg', { width: W, height: 20, 'aria-hidden': 'true' }, ...axis(buckets, columns, W)));
        select(at);
    }
    new ResizeObserver(draw).observe(axisBox);

    /** @param {PointerEvent} e */
    function point(e) {
        const box = axisBox.getBoundingClientRect();
        const i = Math.floor(((e.clientX - box.left) / box.width) * buckets.length);
        if (i >= 0 && i < buckets.length) select(i);
        else if (e.pointerType === 'mouse') select(null);
    }
    body.addEventListener('pointermove', point);
    body.addEventListener('pointerdown', point);
    body.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') select(null);
    });
    body.addEventListener('keydown', (e) => {
        const last = buckets.length - 1;
        const next = { ArrowLeft: Math.max(0, (at ?? buckets.length) - 1), ArrowRight: Math.min(last, (at ?? -1) + 1), Home: 0, End: last }[e.key];
        if (e.key === 'Escape') select(null);
        else if (next === undefined) return;
        else select(next);
        e.preventDefault();
    });

    // A zero is left blank, so the days that had something stand out.
    const some = (/** @type {number} */ n, /** @type {(n: number) => string} */ say) => (n ? say(n) : '');
    const rows = [...buckets].reverse().map((b) => [
        when(b),
        some(b.newPeople, int),
        some(b.people, int),
        some(b.sessions.length, int),
        some(total(b.sessions), minutes),
        some(total(b.ownSessions), minutes),
        some(b.costUsd, usd),
        some(b.revenueUsd, usd),
        some(b.failures, int),
        some(b.handled, int),
    ]);
    const asTable = h(
        'details',
        { class: 'inner fold' },
        h('summary', {}, h('h3', {}, 'As a table')),
        table([o.bucketDays > 1 ? 'Week' : 'Day', 'New', 'People', 'Sessions', 'Time', 'You', 'Spend', 'Money in', 'Failures', 'Recovered'], rows)
    );
    return h('section', { class: 'card timeline' }, h('div', { class: 'card-head' }, h('h2', {}, `The last ${span}`), says), body, asTable);
}
