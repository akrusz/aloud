/** Everything that only matters when it is out of range. */
import { api, appName, card, dayTime, fold, h, int, mark, plural, range, rangeHours, s, table } from './lib.js';

/** @typedef {import('../checks.js').Check} Check */
/** @typedef {import('../../credits/judge-counts.js').JudgeReport} JudgeReport */
/** @typedef {import('../../credits/judge-counts.js').JudgeAskSummary} Ask */

export const title = 'Health';
export const ranged = true;

const ASKS_SHOWN = 6;

/** @param {Check[]} checks */
function checkList(checks) {
    const row = (/** @type {Check} */ c) =>
        h('li', { class: c.ok ? '' : 'off' }, mark(c.ok ? 'ok' : 'look'), h('b', {}, c.label), h('span', { class: 'value' }, c.value), h('span', { class: 'normal' }, `normal: ${c.normal}`));
    const sorted = [...checks].sort((a, b) => Number(a.ok) - Number(b.ok));
    return card('Checks', { note: 'Today shows the ones out of range. The limits are in admin/checks.ts.' }, h('ul', { class: 'checks' }, ...sorted.map(row)));
}

/** A small share keeps one significant digit, so 0.04% is not 0%.
 *  @param {number} n @param {number} of */
function share(n, of) {
    if (!of || !n) return '0%';
    const p = (n / of) * 100;
    return `${p >= 10 ? p.toFixed(0) : p >= 1 ? p.toFixed(1) : p >= 0.1 ? p.toFixed(2) : Number(p.toPrecision(1))}%`;
}

/** Ten bars for one ask's answers by tenth, on a log scale so a handful near 1
 *  still shows beside thousands near 0. Solid line: the bar. Dashed: marks.
 *  @param {Ask} a */
function spread(a) {
    const W = 120;
    const H = 22;
    const step = W / 10;
    const max = Math.max(...a.tenths, 0);
    const height = (/** @type {number} */ n) => (n > 0 ? Math.max(2, ((H - 2) * Math.log(1 + n)) / Math.log(1 + max)) : 0);
    const line = (/** @type {number} */ at, /** @type {string} */ cls) => {
        const x = Math.min(at, 0.995) * W;
        return s('line', { x1: x, x2: x, y1: 0, y2: H, class: cls });
    };
    return s(
        'svg',
        { width: W, height: H, class: 'spread', role: 'img', 'aria-label': `Answers by tenth: ${a.tenths.join(', ')}` },
        a.tenths.map((n, i) =>
            s('rect', { x: i * step + 0.5, y: H - height(n), width: step - 1, height: height(n), class: a.threshold !== null && (i + 1) / 10 > a.threshold + 1e-9 ? 'lit' : '' }, s('title', {}, `${i / 10} to ${(i + 1) / 10}: ${int(n)}`))
        ),
        a.threshold !== null ? line(a.threshold, 'at-bar') : null,
        ...a.marks.map((m) => line(m.at, 'at-mark'))
    );
}

/** Most answers at or above the bar first; ties keep the order they came in.
 *  @template {{ atOrAbove: number | null }} T
 *  @param {T[]} asks */
export function busiestAsks(asks) {
    return [...asks].sort((x, y) => (y.atOrAbove ?? 0) - (x.atOrAbove ?? 0));
}

/** @param {JudgeReport['classifiers'][number]} c */
function classifier(c) {
    const p90 = c.latencyP90;
    const facts = [plural(c.calls, 'call'), c.failed ? `${int(c.failed)} failed (${share(c.failed, c.calls)})` : null, p90 ? `9 in 10 within ${p90.toMs ?? `${p90.fromMs}+`} ms` : null];
    const body = h('div');
    const show = (/** @type {boolean} */ all) => {
        const asks = busiestAsks(c.asks);
        body.replaceChildren(
            table(
                ['Ask', 'Answers', 'Bar', 'At or above', 'text:Spread', 'text:Marks'],
                (all ? asks : asks.slice(0, ASKS_SHOWN)).map((a) => [
                    h('code', {}, a.ask),
                    int(a.answers),
                    a.threshold,
                    a.atOrAbove === null ? '' : `${int(a.atOrAbove)} (${share(a.atOrAbove, a.answers)})`,
                    spread(a),
                    h('span', {}, ...a.marks.map((m) => h('div', { class: 'nowrap' }, `${m.at} ${m.label}: ${int(m.count)} (${share(m.count, a.answers)})`))),
                ]),
                'No answers, only failures.'
            ),
            asks.length > ASKS_SHOWN ? h('button', { type: 'button', class: 'quiet', onclick: () => show(!all) }, all ? 'Show fewer' : `Show all ${asks.length}`) : ''
        );
    };
    show(false);
    return h(
        'details',
        { class: 'issue' },
        h('summary', {}, mark(c.failed / c.calls > 0.01 ? 'look' : 'ok'), h('span', { class: 'issue-title' }, h('code', {}, c.classifier)), h('span', { class: 'issue-when' }, facts.filter(Boolean).join(' · '))),
        body
    );
}

/** @returns {Promise<{ node: Node }>} */
export async function load() {
    const { days, words } = range();
    const hours = rangeHours();
    const [o, judge, reports, metrics] = await Promise.all([
        /** @type {Promise<{ checks: Check[] }>} */ (api('/overview?days=1')),
        /** @type {Promise<JudgeReport>} */ (api(`/classifiers?days=${days}`)),
        /** @type {Promise<{ total: number, reports: Array<import('../../credits/ai-reports.js').AiReport & { redacted?: boolean }> }>} */ (api('/ai-reports?sinceHours=2160')),
        /** @type {Promise<import('../metrics.js').MetricsReport>} */ (api(`/metrics?sinceHours=${hours}`)),
    ]);
    const ips = metrics.abuse.topSignupIps;
    const shared = ips.filter((x) => x.signups > 1);
    const node = h(
        'div',
        {},
        checkList(o.checks),
        reports.total
            ? card(
                  'Lines people reported',
                  { note: 'The last 90 days. No account or session comes with a line. Source "aloud" is aloud cloud; anything else is their own provider.' },
                  table(
                      ['When', 'text:Line', 'text:Source', 'text:Model', 'text:Mode', 'text:Language', 'text:App'],
                      reports.reports.map((r) => [h('span', { class: 'nowrap' }, dayTime(r.ts)), h('span', { class: 'line' }, r.redacted ? '(withheld)' : r.text), r.provider, h('code', {}, r.model), r.mode, r.language, appName({ platform: r.platform, version: r.version })])
                  )
              )
            : h('section', { class: 'card quiet-card' }, mark('ok'), h('h2', {}, 'No lines reported'), h('span', { class: 'note' }, 'in the last 90 days')),
        shared.length
            ? card(
                  'Signups from one address',
                  { note: `The last ${words}. ${metrics.abuse.clusteredIpThreshold} or more in a week raises the check.` },
                  table(['Address', 'Signups'], shared.map((x) => [h('code', {}, x.ip), int(x.signups)]))
              )
            : h('section', { class: 'card quiet-card' }, mark('ok'), h('h2', {}, 'No address signed up twice'), h('span', { class: 'note' }, `in the last ${words}`)),
        card(
            'The fast judge',
            { note: `${plural(judge.calls, 'call')} in ${words}, your own included. Open one for how its answers fell against its bar.` },
            ...(judge.classifiers.length ? judge.classifiers.map(classifier) : [h('p', { class: 'empty' }, 'No calls in this range.')])
        )
    );
    return { node };
}
