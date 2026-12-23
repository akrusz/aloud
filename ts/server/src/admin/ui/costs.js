/** What it costs and whether the rates the app shows are right. */
import { api, card, dayTime, fold, h, int, mark, minutes, num, pct, plural, pref, range, rangeHours, rate, s, savePref, table, usd } from './lib.js';

/** @typedef {import('../../credits/usage.js').UsageReport & { estimates: import('../estimate-check.js').EstimateCheck }} Usage */
/** @typedef {import('../estimate-check.js').EstimateLeg} Leg */
/** @typedef {import('../estimate-check.js').EstimateVerdict} Verdict */
/** @typedef {{ low: number, high: number }} Span */

export const title = 'Costs';
export const ranged = true;

const TOP_MODELS = 8;
const KIND = /** @type {Record<string, string>} */ ({ llm: 'model', tts: 'voice', stt: 'listening', background: 'every session' });

/** One bar split by service, each part named with its amount.
 *  @param {Array<[string, number, string]>} parts */
export function serviceBar(parts) {
    const total = parts.reduce((t, [, v]) => t + v, 0);
    if (!total) return h('p', { class: 'empty' }, 'Nothing spent in this range.');
    const present = parts.filter(([, v]) => v > 0);
    return h(
        'div',
        { class: 'service' },
        h('div', { class: 'service-bar', 'aria-hidden': 'true' }, ...present.map(([, v, cls]) => h('i', { class: cls, style: `flex-grow:${(v / total).toFixed(4)}` }))),
        h('ul', {}, ...present.map(([name, v, cls]) => h('li', {}, h('i', { class: cls }), h('b', {}, usd(v)), ` ${name} `, h('small', {}, pct(v / total)))))
    );
}

const LOW = 1 / 4;
const HIGH = 4;

/**
 * Measured against expected on a log track: the line is what we expect, a band
 * where that is a range, the dot what was measured.
 * @param {number} measured @param {Span} expected @param {Verdict} verdict
 */
function track(measured, expected, verdict) {
    const at = (/** @type {number} */ ratio) => (Math.log(Math.min(HIGH, Math.max(LOW, ratio)) / LOW) / Math.log(HIGH / LOW)) * 100;
    const zero = at(1);
    const band = at(expected.high / expected.low);
    return h(
        'div',
        { class: `track ${verdict}`, 'aria-hidden': 'true' },
        band > zero ? h('i', { class: 'band', style: `left:${zero}%;width:${band - zero}%` }) : null,
        h('i', { class: 'expected', style: `left:${zero}%` }),
        h('i', { class: 'dot', style: `left:${at(measured / expected.low)}%` })
    );
}

/** @param {number} measured @param {Span} expected @param {Verdict} verdict */
function verdictWords(measured, expected, verdict) {
    const off = verdict === 'over' ? measured / expected.high - 1 : measured / expected.low - 1;
    const words = verdict === 'over' ? `${pct(off)} over` : verdict === 'under' ? `${pct(-off)} under` : 'holds';
    return h('span', { class: `verdict-word ${verdict}` }, mark(verdict === 'holds' ? 'ok' : verdict === 'over' ? 'look' : 'note'), words);
}

/** @param {Span} x @param {(n: number) => string} say */
const spanWords = (x, say) => (x.low === x.high ? say(x.low) : `${say(x.low)} to ${say(x.high)}`);

/** @param {string} name @param {string} sub @param {number} measured @param {Span} expected @param {Verdict} verdict @param {(n: number) => string} say @param {string} word */
function compareRow(name, sub, measured, expected, verdict, say, word) {
    return h(
        'li',
        {},
        h('span', { class: 'compare-name' }, name, h('small', {}, sub)),
        track(measured, expected, verdict),
        h('span', { class: 'compare-figures' }, h('b', {}, say(measured)), h('small', {}, `${word} ${spanWords(expected, say)}`)),
        verdictWords(measured, expected, verdict)
    );
}

/** @param {Usage} u @param {Node} controls */
function estimates(u, controls) {
    const e = u.estimates;
    const judged = e.legs.filter((l) => l.verdict !== 'thin' && l.verdict !== 'unlisted');
    const rest = e.legs.filter((l) => l.verdict === 'thin' || l.verdict === 'unlisted');
    return card(
        'Do our estimates hold?',
        {
            aside: controls,
            note: `Credits an hour, measured over ${num(e.hours)} hours from ${plural(e.people, 'person', 'people')}. The line is what the app shows; for a voice, the band is its range from typical to talkative.`,
        },
        judged.length
            ? h('ul', { class: 'compare' }, ...judged.map((l) => compareRow(l.name, `${KIND[l.kind]}, ${num(l.hours)} h`, l.measured, /** @type {Span} */ (l.shown), l.verdict, rate, 'shown')))
            : h('p', { class: 'empty' }, 'Nothing has an hour of use in this range yet.'),
        rest.length
            ? innerFold(
                  `Too little to judge (${rest.length})`,
                  h('p', { class: 'note' }, 'Under an hour of use, or no rate in the app. Credits are what was really used, not scaled to an hour.'),
                  table(
                      ['Model or voice', 'text:For', 'Minutes', 'Credits used', 'Shown an hour'],
                      rest.map((l) => [h('code', {}, l.name), KIND[l.kind], int(l.hours * 60), l.measured * l.hours < 0.005 ? '0' : (l.measured * l.hours).toFixed(2), l.shown ? spanWords(l.shown, rate) : 'none'])
                  )
              )
            : null,
        e.inputs.length && e.hours >= 1
            ? h(
                  'div',
                  {},
                  h('h3', {}, 'What the estimates assume'),
                  h('p', { class: 'note' }, 'When a rate is off, the reason is usually here.'),
                  h('ul', { class: 'compare' }, ...e.inputs.map((i) => compareRow(i.label, '', i.measured, i.assumed, i.verdict, (n) => (n < 100 ? num(n) : int(n)), 'assumed')))
              )
            : null
    );
}

/** @param {string} title @param {Array<Node | string | null>} kids */
function innerFold(title, ...kids) {
    return h('details', { class: 'inner fold' }, h('summary', {}, h('h3', {}, title)), ...kids);
}

/** @param {Usage} u what everyone cost, the operator included */
function byModel(u) {
    const most = u.byModel[0]?.providerCostUsd || 1;
    /** @param {Usage['byModel'][number]} m */
    const row = (m) =>
        h(
            'li',
            {},
            h('span', { class: 'compare-name' }, m.model, h('small', {}, `${m.provider} ${KIND[m.kind]}${m.setup ? ', setup screen' : ''}, ${plural(m.events, 'call')}`)),
            h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `width:${((m.providerCostUsd / most) * 100).toFixed(1)}%` })),
            h('b', {}, usd(m.providerCostUsd))
        );
    const rest = u.byModel.slice(TOP_MODELS);
    return h(
        'div',
        {},
        h('ul', { class: 'spend-list' }, ...u.byModel.slice(0, TOP_MODELS).map(row)),
        rest.length
            ? innerFold(`${rest.length} more, ${usd(rest.reduce((t, m) => t + m.providerCostUsd, 0))} together`, h('ul', { class: 'spend-list' }, ...rest.map(row)))
            : null
    );
}

/** @param {Usage} u */
function details(u) {
    const p = u.perHour;
    const c = u.llmCache;
    const d = u.sessions;
    const dist = (/** @type {string} */ name, /** @type {import('../../credits/usage.js').Distribution} */ x, /** @type {(n: number) => string} */ say) => [name, say(x.p50), say(x.p90), say(x.max), say(x.mean)];
    return [
        fold(
            'A session',
            h('p', { class: 'note' }, `${plural(d.count, 'session')} counted, ${minutes(d.meanDurationMin)} on average. ${int(d.excludedShort)} shorter ones left out.`),
            table(['A session', 'Median', '90th', 'Most', 'Mean'], d.count ? [dist('Our cost', d.costUsd, usd), dist('Credits', d.credits, num), dist('Turns', d.turns, num)] : []),
            table(
                ['An hour', 'Each person weighted', 'Plain total'],
                p.hours > 0
                    ? [
                          ['Credits', num(p.creditsPerHour), num(p.raw.creditsPerHour)],
                          ['Our cost', usd(p.costUsdPerHour), usd(p.raw.costUsdPerHour)],
                          ['Turns', num(p.turnsPerHour), num(p.raw.turnsPerHour)],
                      ]
                    : []
            )
        ),
        fold(
            'Prompt cache',
            h('p', { class: 'note' }, `Caching saved ${usd(c.savedUsd)}: ${usd(c.costUsd)} paid, ${usd(c.costNoCacheUsd)} without it.`),
            table(
                ['Provider', 'From cache', 'Fresh tokens', 'Read', 'Written', 'Cost', 'Saved'],
                u.llmCacheByProvider.map((x) => [x.provider, pct(x.hitRatio), int(x.freshInputTokens), int(x.cacheReadTokens), int(x.cacheCreationTokens), usd(x.costUsd), usd(x.savedUsd)])
            )
        ),
        fold(
            'Listening',
            table(
                ['Speech recognition', 'Measured'],
                [
                    ['Transcriptions a turn', p.stt.callsPerTurn.toFixed(2)],
                    ['Transcriptions an hour', num(p.stt.callsPerHour)],
                    ['Seconds in one, median', num(p.stt.medianSeconds)],
                    ['Seconds in one, 90th', num(p.stt.p90Seconds)],
                    ['Setup screen, minutes', num(u.setupListening.seconds / 60)],
                    ['Setup screen, our cost', usd(u.setupListening.providerCostUsd)],
                    ['Setup screen, calls charged', int(u.setupListening.chargedEvents)],
                ]
            )
        ),
    ];
}

/** What we recorded for each provider by calendar month (UTC, as they bill),
 *  to hold beside their invoices.
 *  @param {import('../../credits/usage.js').ProviderDailyCost[]} rows */
function invoices(rows) {
    const month = (/** @type {number} */ ts) => new Date(ts * 1000).toISOString().slice(0, 7);
    const months = [...new Set(rows.map((r) => month(r.dayStartTs)))].sort().reverse().slice(0, 3);
    /** @type {Map<string, Map<string, number>>} */
    const byProvider = new Map();
    for (const r of rows) {
        const spent = byProvider.get(r.provider) ?? new Map();
        spent.set(month(r.dayStartTs), (spent.get(month(r.dayStartTs)) ?? 0) + r.providerCostUsd);
        byProvider.set(r.provider, spent);
    }
    const sum = (/** @type {Map<string, number>} */ spent) => months.reduce((t, m) => t + (spent.get(m) ?? 0), 0);
    return fold(
        'Against the invoices',
        h('p', { class: 'note' }, 'What we recorded for each provider in a UTC month, your own use included. If an invoice says otherwise, the meter is off.'),
        table(
            ['Provider', ...months.map((m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' }))],
            [...byProvider].sort(([, a], [, b]) => sum(b) - sum(a)).map(([provider, spent]) => [provider, ...months.map((m) => usd(spent.get(m) ?? 0))])
        )
    );
}

/** The operator's own sessions: the only ones the server itemizes.
 *  @param {Usage} u */
function ownSessions(u) {
    const shown = new Map(u.estimates.legs.map((l) => [`${l.kind}:${l.model}`, l]));
    return fold(
        `Your own sessions (${u.sessionRows.length})`,
        h('p', { class: 'note' }, h('a', { href: '/cloud/v1/admin/calls' }, 'Every call of a session')),
        table(
            ['Start', 'Length', 'text:Model', 'text:Voice', 'Turns', 'Credits an hour', 'Our cost', 'Speech', 'Characters'],
            u.sessionRows.map((r) => [
                h('span', { class: 'nowrap' }, dayTime(r.startTs)),
                minutes(r.minutes),
                h('code', {}, r.llmModel ?? 'none'),
                shown.get(`tts:${r.ttsVoice}`)?.name ?? r.ttsVoice ?? 'device',
                int(r.llmTurns),
                num(r.creditsPerHour),
                usd(r.costUsd),
                minutes(r.sttSeconds / 60),
                int(r.ttsChars),
            ]),
            'None of yours in this range.'
        )
    );
}

const SITS = /** @type {Record<string, { label: string, query: string }>} */ ({
    real: { label: 'Sessions of 5+ minutes and turns', query: '' },
    15: { label: '15+ minutes', query: '&sitMinutes=15' },
    25: { label: '25+ minutes', query: '&sitMinutes=25' },
    45: { label: '45+ minutes', query: '&sitMinutes=45' },
    all: { label: 'Every session', query: '&all=1' },
});

/** @param {{ refresh: () => void }} on @returns {Promise<{ node: Node }>} */
export async function load(on) {
    const hours = rangeHours();
    const sit = pref('sit', 'real') in SITS ? pref('sit', 'real') : 'real';
    const mine = pref('countMine', false);
    // Spend is the whole bill. The rates are read off other people unless he
    // asks: one heavy tester would otherwise be the average.
    const [bill, u, metrics, daily] = await Promise.all([
        /** @type {Promise<Usage>} */ (api(`/usage?sinceHours=${hours}`)),
        /** @type {Promise<Usage>} */ (api(`/usage?sinceHours=${hours}${SITS[sit].query}${mine ? '' : '&excludeAdmin=1'}`)),
        /** @type {Promise<import('../metrics.js').MetricsReport>} */ (api(`/metrics?sinceHours=${hours}`)),
        // Three calendar months at most, however far into this one we are.
        /** @type {Promise<{ rows: import('../../credits/usage.js').ProviderDailyCost[] }>} */ (api(`/usage/provider-daily?days=${62 + new Date().getUTCDate()}`)),
    ]);

    const which = h('select', { 'aria-label': 'Sessions to measure' }, ...['real', '15', '25', '45', 'all'].map((id) => h('option', { value: id, selected: id === sit }, SITS[id].label)));
    which.addEventListener('change', () => { savePref('sit', which.value); on.refresh(); });
    const withMine = h('input', { type: 'checkbox', checked: mine });
    withMine.addEventListener('change', () => { savePref('countMine', withMine.checked); on.refresh(); });
    const controls = h('div', { class: 'controls' }, which, h('label', { class: 'check' }, withMine, 'Count mine'));

    const { days, words } = range();
    const t = metrics.totals;
    const cost = (/** @type {string} */ kind) => bill.byService.find((x) => x.kind === kind)?.providerCostUsd ?? 0;
    const node = h(
        'div',
        {},
        card(
            'Where it goes',
            {},
            h(
                'div',
                { class: 'figures' },
                h('div', {}, h('b', {}, usd(bill.totals.providerCostUsd)), h('small', {}, words)),
                days === 30 ? null : h('div', {}, h('b', {}, usd((bill.totals.providerCostUsd / days) * 30)), h('small', {}, 'a month at this rate')),
                h('div', {}, h('b', {}, usd(t.providerCostUsd)), h('small', {}, 'since launch')),
                h('div', {}, h('b', {}, usd(t.freeBurnUsd)), h('small', {}, 'of that on people who never paid')),
                h('div', {}, h('b', {}, usd(t.estGrossRevenueUsd)), h('small', {}, 'taken in, before fees')),
                h('div', {}, h('b', {}, int(t.creditsOutstanding)), h('small', {}, `credits unspent, ${usd(t.creditsOutstanding * metrics.usdPerCredit)} at most`))
            ),
            serviceBar([
                ['Model', cost('llm'), 'llm'],
                ['Voice', cost('tts'), 'tts'],
                ['Listening', cost('stt') + bill.setupListening.providerCostUsd, 'stt'],
            ]),
            byModel(bill)
        ),
        estimates(u, controls),
        invoices(daily.rows),
        ...details(u),
        ownSessions(bill)
    );
    return { node };
}
