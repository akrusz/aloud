/**
 * What the particle kinds put in the sky rather than fly: the night sky that
 * snow falls on in the dark theme and the winter sky it falls on in the light,
 * stars, meteors, string lights, and the overcast rain brings. All of it in
 * one layer behind the particles (embers.ts skyLayer).
 */

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const pick = <T>(a: readonly T[]): T => a[Math.floor(R() * a.length)]!;
const fmt = (n: number): string => n.toFixed(1);

/** How dark the overcast gets with each level of rain. */
const OVERCAST: readonly number[] = [0, 0.2, 0.26, 0.32, 0.38];
/** Mean seconds between meteors per level: a third as long with each. */
const METEOR_MEAN_S: readonly number[] = [0, 9, 3, 1, 1 / 3];

/** Stars' colours, as r g b. */
const STAR_COLOURS = ['244 239 230', '223 231 255', '255 233 196'];
/** The share of stars that twinkle, each on its own, and the most that do;
 *  the rest are steady, or in one of two groups that breathe as one. */
const STAR_TWINKLE_SHARE = 0.05;
const STAR_TWINKLE_MAX = 10;
const STAR_FADE_MS = 1800;
const METEOR_COLOURS = ['#fff1cc', '#fff1cc', '#d6ffe0', '#ffd8a8'];
const BULB_COLOURS = ['#ff4a3d', '#ffb020', '#3ec46d', '#3d8bff', '#e71f75'];

export interface Sky {
    nightSky(on: boolean): void;
    winterSky(on: boolean): void;
    overcast(level: number): void;
    stars(count: number): void;
    /** Meteors at a level's rate, times `share` (the timer's ebb); 0 stops them. */
    meteors(level: number, share: number): void;
    /** A shower: many at once, over a few seconds. */
    meteorShower(count: number): void;
    /** String lights for a level, `bulbs` of them, lit to `share`. */
    lights(level: number, bulbs: number, share: number): void;
    /** A wave of light running along the strings. */
    chase(): void;
    /** Take down everything but the night and winter skies and the overcast,
     *  which fade. */
    clear(): void;
}

export function createSky(host: HTMLElement): Sky {
    const night = document.createElement('div');
    night.className = 'ember-night-sky';
    const winter = document.createElement('div');
    winter.className = 'ember-winter-sky';
    const cloud = document.createElement('div');
    cloud.className = 'ember-overcast';
    // Steady, and two breathing slowly out of step: three layers, not a
    // twinkle per star.
    const starLayers = [0, 1, 2].map((i) => {
        const layer = document.createElement('div');
        layer.className = `ember-stars ember-stars-${i}`;
        return layer;
    });
    host.append(night, winter, cloud, ...starLayers);
    const shining: HTMLElement[] = [];
    let twinklers = 0;

    let meteorTimer: ReturnType<typeof setTimeout> | null = null;
    let meteorMean = 0;
    let radiant: { x: number; y: number } | null = null;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let builtLights = -1;
    let builtBulbs = -1;

    const later = (fn: () => void, ms: number): void => {
        const id = setTimeout(() => {
            timers.delete(id);
            fn();
        }, ms);
        timers.add(id);
    };

    /** One meteor, out from the shower's radiant, gone in about a second: it
     *  brightens and fades as it goes, its tail drawn out behind it. About one
     *  in eight is brighter and longer. */
    function meteor(fast = false): void {
        const w = window.innerWidth;
        const h = window.innerHeight;
        radiant ??= { x: rr(0.15, 0.85) * w, y: -rr(0.2, 0.5) * h };
        const sx = rr(0.05, 0.95) * w;
        const sy = rr(0.03, 0.62) * h;
        const ang = (Math.atan2(sy - radiant.y, sx - radiant.x) * 180) / Math.PI;
        const bright = R() < 0.12;
        const peak = bright ? 1 : rr(0.45, 0.85);
        const len = rr(110, 240) * (fast ? 1.3 : 1) * (bright ? 1.4 : 1);
        const tail = len * rr(0.5, 0.75);
        const el = document.createElement('span');
        el.className = bright ? 'ember-meteor bright' : 'ember-meteor';
        el.style.width = `${tail}px`;
        el.style.left = `${sx - tail}px`;
        el.style.top = `${sy}px`;
        el.style.setProperty('--c', pick(METEOR_COLOURS));
        host.appendChild(el);
        const at = (x: number, scale: number): string => `rotate(${fmt(ang)}deg) translateX(${fmt(x)}px) scaleX(${scale})`;
        el.animate(
            [
                { offset: 0, opacity: 0, transform: at(0, 0.04), easing: 'ease-out' },
                { offset: 0.3, opacity: peak, transform: at(len * 0.3, 0.55) },
                { offset: 0.6, opacity: peak * 0.9, transform: at(len * 0.6, 0.9), easing: 'ease-in' },
                { offset: 1, opacity: 0, transform: at(len, 1) },
            ],
            { duration: rr(650, 1100) * (fast ? 0.75 : 1) * (bright ? 1.25 : 1) }
        ).onfinish = () => el.remove();
    }

    function nextMeteor(): void {
        if (!meteorMean) return;
        meteorTimer = setTimeout(() => {
            meteor();
            nextMeteor();
        }, -Math.log(1 - R()) * meteorMean * 1000);
    }

    /** Stars to `count`, many faint and a few bright. The new ones fade in
     *  together, in a layer of their own within each group, and the ones too
     *  many, picked at random, are moved into one that fades out: a fade per
     *  star was hundreds of animated layers at once. */
    function stars(count: number): void {
        if (count > shining.length) {
            const batch: (HTMLElement | null)[] = [null, null, null];
            while (shining.length < count) {
                const s = document.createElement('span');
                const twinkle = twinklers < STAR_TWINKLE_MAX && R() < STAR_TWINKLE_SHARE;
                const b = twinkle ? rr(0.4, 1) : R() ** 2.4;
                const size = 0.9 + 1.4 * b;
                const c = pick(STAR_COLOURS);
                s.className = b > 0.75 ? 'ember-star bright' : 'ember-star';
                s.style.cssText = `left:${fmt(rr(0, 100))}%;top:${fmt(rr(0, 88))}%;width:${fmt(size)}px;height:${fmt(size)}px;background:rgb(${c} / ${(0.25 + 0.75 * b).toFixed(2)});--c:rgb(${c} / 0.5)`;
                if (twinkle) {
                    twinklers++;
                    s.classList.add('twinkle');
                    s.style.setProperty('--d', `${fmt(rr(3, 6))}s`);
                    s.style.setProperty('--dl', `-${fmt(rr(0, 6))}s`);
                }
                const g = twinkle || R() < 0.45 ? 0 : R() < 0.5 ? 1 : 2;
                s.dataset['g'] = String(g);
                batch[g] ??= starBatch(g, [0, 1], 'ease-out');
                batch[g].appendChild(s);
                shining.push(s);
            }
            return;
        }
        if (count === shining.length) return;
        const leaving: (HTMLElement | null)[] = [null, null, null];
        while (shining.length > count) {
            const s = shining.splice(Math.floor(R() * shining.length), 1)[0]!;
            if (s.classList.contains('twinkle')) twinklers--;
            const g = Number(s.dataset['g']);
            leaving[g] ??= starBatch(g, [1, 0], 'ease-in', true);
            leaving[g].appendChild(s);
        }
        for (const layer of starLayers) {
            layer.querySelectorAll(':scope > .ember-star-batch:empty').forEach((el) => el.remove());
        }
    }

    /** A layer in star group `g` fading `opacity` over STAR_FADE_MS, gone
     *  after if it is `leaving`. */
    function starBatch(g: number, opacity: [number, number], easing: string, leaving = false): HTMLElement {
        const batch = document.createElement('div');
        batch.className = 'ember-star-batch';
        starLayers[g]!.appendChild(batch);
        const fade = batch.animate({ opacity }, { duration: STAR_FADE_MS, easing, fill: leaving ? 'forwards' : 'none' });
        if (leaving) fade.onfinish = () => batch.remove();
        return batch;
    }

    /** Swags hung from under the top bar: 1, 3, 9 and 27 of them, the bulbs
     *  spread over them. */
    function buildLights(level: number, bulbs: number): void {
        host.querySelector(':scope > .ember-lights')?.remove();
        builtLights = level;
        builtBulbs = bulbs;
        if (level < 1) return;
        const w = window.innerWidth;
        const wrap = document.createElement('div');
        wrap.className = 'ember-lights';
        const top = document.querySelector('.nav')?.getBoundingClientRect().bottom ?? 0;
        wrap.style.top = `${Math.round(top + 2)}px`;
        const depth = (v: number): number => (w < 640 ? v : v * 1.3);
        const one = { n: 1, depth: depth(66), shift: 0 };
        const three = { n: 3, depth: depth(48), shift: 0 };
        const six = { n: 6, depth: depth(30), shift: 0 };
        const nine = { n: 9, depth: depth(20), shift: 0 };
        const nineLow = { n: 9, depth: depth(38), shift: 0.5 };
        const strands = [[], [one], [three], [three, six], [three, six, nine, nineLow]][Math.min(level, 4)]!;
        const perStrand = bulbs / strands.length;
        let k = 0;
        strands.forEach((strand, si) => {
            const sw = w / strand.n;
            const m = Math.max(1, Math.round(perStrand / strand.n));
            for (let i = strand.shift ? -1 : 0; i < strand.n; i++) {
                const x0 = (i + strand.shift) * sw;
                const dp = strand.depth;
                const swag = document.createElement('div');
                swag.className = 'ember-swag';
                swag.style.cssText = `left:${fmt(x0)}px;width:${fmt(sw)}px;height:${dp + 24}px;--d:${fmt(rr(4, 7))}s;--dl:-${fmt(rr(0, 7))}s`;
                let html = `<svg viewBox="0 0 ${fmt(sw)} ${dp + 24}" aria-hidden="true"><path d="M0 -3Q${fmt(sw / 2)} ${2 * dp - 3} ${fmt(sw)} -3"/></svg>`;
                for (let j = 0; j < m; j++) {
                    const t = (j + 0.5) / m;
                    const x = sw * t;
                    const y = -3 + 2 * t * (1 - t) * 2 * dp;
                    html += `<span class="ember-bulb" style="left:${fmt(x)}px;top:${fmt(y)}px;--c:${BULB_COLOURS[(k + si) % BULB_COLOURS.length]};--k:${k};--d:${fmt(rr(1.6, 4))}s;--dl:-${fmt(rr(0, 4))}s"><i></i></span>`;
                    k++;
                }
                swag.innerHTML = html;
                wrap.appendChild(swag);
            }
        });
        host.appendChild(wrap);
    }

    return {
        nightSky(on) {
            night.classList.toggle('shown', on);
        },
        winterSky(on) {
            winter.classList.toggle('shown', on);
        },
        overcast(level) {
            cloud.style.opacity = String(OVERCAST[Math.min(level, 4)] ?? 0);
        },
        stars,
        meteors(level, share) {
            const mean = share > 0 ? (METEOR_MEAN_S[Math.min(level, 4)] ?? 0) / share : 0;
            if (mean === meteorMean) return;
            const was = meteorMean;
            meteorMean = mean;
            if (meteorTimer) clearTimeout(meteorTimer);
            meteorTimer = null;
            // The first comes soon after they start, not a whole wait later.
            if (mean && !was) later(meteor, rr(600, 2500));
            nextMeteor();
        },
        meteorShower(count) {
            for (let i = 0; i < count; i++) later(() => meteor(true), R() * 6000);
        },
        lights(level, bulbs, share) {
            if (level !== builtLights || bulbs !== builtBulbs || !host.querySelector(':scope > .ember-lights')) {
                buildLights(level, bulbs);
            }
            const wrap = host.querySelector<HTMLElement>(':scope > .ember-lights');
            if (wrap) wrap.style.opacity = String(share);
        },
        chase() {
            const wrap = host.querySelector<HTMLElement>(':scope > .ember-lights');
            if (!wrap) return;
            wrap.classList.remove('chase');
            void wrap.offsetWidth;
            wrap.classList.add('chase');
            later(() => wrap.classList.remove('chase'), 9000);
        },
        clear() {
            meteorMean = 0;
            if (meteorTimer) clearTimeout(meteorTimer);
            meteorTimer = null;
            radiant = null;
            timers.forEach(clearTimeout);
            timers.clear();
            builtLights = builtBulbs = -1;
            shining.length = 0;
            twinklers = 0;
            starLayers.forEach((layer) => layer.replaceChildren());
            host.querySelectorAll(':scope > .ember-meteor, :scope > .ember-lights').forEach((el) => el.remove());
        },
    };
}
