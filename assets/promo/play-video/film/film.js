/**
 * The Play Store video's picture. Reads build/timeline.json (who says what,
 * when) and build/ui/manifest.json (the filmed UI), builds every scene's DOM
 * once, and exposes window.seek(t): put the whole stage at time t.
 *
 * Layout is in stage pixels (1920x1080). Each scene is a function of time
 * only, so frames can be rendered in any order and in parallel.
 */

const [TL, UI] = await Promise.all(
    ['../build/timeline.json', '../build/ui/manifest.json'].map((url) => fetch(url).then((r) => r.json()))
);

/** The app's own wordmark, read from the app so the two can't drift. */
const WORDMARK = await fetch('/ts/ui/src/assets/wordmark.svg').then((r) => r.text());

const stage = document.getElementById('stage');

/** The app's orb, read from its stylesheet: the banded fills (nine bands, and
 *  five for an orb a few dozen pixels across), and the ring that leaves it
 *  while it speaks (orbVoice): how long one takes, how far it grows and how
 *  bright it sets out. The orb itself wears nothing round it. */
const VOICE_RING = await fetch('/ts/ui/src/app-base.css')
    .then((r) => r.text())
    .then((css) => {
        const found = (re, what) => {
            const m = re.exec(css);
            if (!m) throw new Error(`app-base.css has no ${what}: has the orb changed?`);
            return m;
        };
        for (const name of ['--orb-fill', '--orb-fill-small']) stage.style.setProperty(name, found(new RegExp(`${name}:\\s*([^;]+);`), name)[1]);
        const [, opacity, grow] = found(/@keyframes orbVoice\s*\{\s*0%\s*\{[^}]*opacity:\s*([\d.]+);?\s*\}\s*100%\s*\{[^}]*scale\(([\d.]+)\)/, '@keyframes orbVoice');
        const [, every] = found(/animation:\s*orbVoice\s+([\d.]+)s/, 'an orbVoice animation');
        return { every: Number(every), grow: Number(grow) - 1, opacity: Number(opacity) };
    });
const FPS = TL.fps;
const L = TL.lines;
const B = Object.fromEntries(TL.beats.map((b) => [b.id, b]));
const strike = (id) => TL.sounds.find((s) => s.id === id)?.start ?? null;

// ---- small maths ------------------------------------------------------------

const clamp01 = (x) => Math.min(1, Math.max(0, x));
/** 0 before a, 1 after b, linear between. */
const ramp = (t, a, b) => clamp01((t - a) / (b - a));
const lerp = (a, b, p) => a + (b - a) * p;
const easeOut = (p) => 1 - (1 - p) ** 3;
const easeInOut = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
/** Overshoots a little, then settles: the sticker landing. */
const backOut = (p) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;
/** CSS `ease-out`, cubic-bezier(0, 0, 0.58, 1): what the app's burst runs on. */
function cssEaseOut(p) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
        const u = (lo + hi) / 2;
        if (1.74 * u * u - 0.74 * u ** 3 < p) lo = u;
        else hi = u;
    }
    const u = (lo + hi) / 2;
    return 3 * u * u - 2 * u ** 3;
}
const during = (t, span) => Boolean(span) && t >= span.start && t < span.end;

/** A voice's loudness at t, 0-1, lightly smoothed. */
function level(who, t) {
    const env = TL.env[who];
    const f = Math.round(t * FPS);
    let sum = 0;
    for (let i = f - 1; i <= f + 1; i++) sum += env[Math.min(env.length - 1, Math.max(0, i))];
    return sum / 3;
}

/** Deterministic randomness, so every render of a frame is the same frame. */
function seeded(seed) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

/** The end card's sun, in stage pixels: where it starts (the orb under his
 *  words) and the bands it grows into, outermost first. Seconds for the rise
 *  and for the orb to be gone under it. */
const SUNRISE = {
    from: { y: 318, r: 118 },
    cy: 2330,
    bands: [
        [1824, '#870a3e'],
        [1766, '#e71f75'],
        [1708, '#ed7326'],
        [1650, '#ffb805'],
        [1592, '#f5d820'],
    ],
    waves: [
        [1870, 0.5],
        [2010, 0.32],
        [2130, 0.18],
    ],
    rise: 0.9,
    orbGone: 0.25,
};

// ---- DOM helpers ------------------------------------------------------------

function h(tag, cls, parent = stage, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
}
const show = (el, on) => {
    el.style.display = on ? '' : 'none';
    return on;
};
/** Centre of an element in stage pixels (offsets, so a scaled preview and a
 *  transform on the element itself don't skew it). */
function centreOf(el) {
    let x = el.offsetWidth / 2;
    let y = el.offsetHeight / 2;
    for (let node = el; node && node !== stage; node = node.offsetParent) {
        x += node.offsetLeft;
        y += node.offsetTop;
    }
    return { x, y };
}

/** Images still decoding after a seek; the renderer waits on these. */
const pending = [];
function setFrame(img, shotName, t) {
    const shot = UI.shots[shotName];
    if (!shot) return;
    const i = Math.min(shot.frames - 1, Math.max(0, Math.round((t - shot.from) * FPS)));
    const src = `../build/ui/${shotName}/${String(i).padStart(4, '0')}.png`;
    if (img.dataset.src === src) return;
    img.dataset.src = src;
    img.src = src;
    pending.push(img.decode().catch(() => {}));
}

// ---- parts ------------------------------------------------------------------

/** The app's orb at any size, bare. */
function makeOrb(parent) {
    const el = h('div', 'abs orb', parent);
    return (o) => {
        if (!show(el, Boolean(o) && o.opacity !== 0)) return;
        el.style.width = el.style.height = `${o.d}px`;
        el.style.transform = `translate(${o.x - o.d / 2}px, ${o.y - o.d / 2}px) scale(${o.scale ?? 1})`;
        el.style.opacity = o.opacity ?? 1;
        el.style.filter = `brightness(${o.bright ?? 1})`;
    };
}
/** The orb's own slow breath and flicker (kasinaPulse, orbFlicker). */
const breath = (t) => 1 + 0.028 * Math.sin((2 * Math.PI * t) / 7 - 1.2);
const flicker = (t) => 1 + 0.07 * Math.sin((2 * Math.PI * t) / 4.3);

/** Rings leaving a sound as it starts. */
function makeRings(parent, count = 3) {
    const els = Array.from({ length: count }, () => h('div', 'abs ring', parent));
    return (t, at, x, y, r0, { color = '#e71f75', life = 3.6, spread = 1.7, strength = 1 } = {}) => {
        els.forEach((el, k) => {
            const p = at === null ? 0 : ramp(t, at + k * 0.45, at + k * 0.45 + life);
            if (!show(el, p > 0 && p < 1 && strength > 0)) return;
            const r = r0 * (1.1 + spread * easeOut(p));
            el.style.width = el.style.height = `${2 * r}px`;
            el.style.transform = `translate(${x - r}px, ${y - r}px)`;
            el.style.opacity = 0.62 * strength * (1 - p) ** 1.5 * ramp(p, 0, 0.05);
            el.style.borderColor = color;
        });
    };
}

/**
 * A spoken line as words that light up as they are said. The whole line is
 * there from the start in a dimmer ink, so it can be read ahead of the voice
 * (and with the sound off).
 */
function makeSpoken(parent, words, { lead = 0.08, fade = 0.2 } = {}) {
    const spans = words.map((w, i) => {
        if (i) parent.appendChild(document.createTextNode(' '));
        return h('span', 'word', parent, w.w);
    });
    return (t) => {
        spans.forEach((span, i) => {
            const p = ramp(t, words[i].t - lead, words[i].t - lead + fade);
            span.style.color = `color-mix(in oklab, var(--lit) ${Math.round(p * 100)}%, var(--dim))`;
        });
    };
}

/** One side of the exchange, large: the app's bubble, with the orb beside the
 *  facilitator's, moving with her voice. */
function makeRow(parent, line, cls = '') {
    const facilitator = line.kind === 'aloud';
    const row = h('div', `row ${facilitator ? 'facilitator' : 'user'}`, parent);
    const orb = facilitator ? h('div', 'orb small', h('div', 'avatar', row)) : null;
    if (orb) orb.style.cssText = 'width:64px;height:64px';
    const voiceRing = orb ? h('div', 'voice-ring', orb) : null;
    const bubble = h('div', `bubble ${facilitator ? 'facilitator' : 'user'} ${cls}`, row);
    const words = makeSpoken(bubble, line.words);
    return (t) => {
        const p = easeOut(ramp(t, line.voiceStart - 0.4, line.voiceStart - 0.08));
        row.style.opacity = p;
        row.style.transform = `translateY(${(1 - p) * 26}px)`;
        words(t);
        if (orb) {
            const voice = t >= line.voiceStart - 0.1 && t < line.voiceEnd + 0.2 ? level('aloud', t) : 0;
            orb.style.transform = `scale(${breath(t) + 0.2 * voice})`;
            orb.style.filter = `brightness(${flicker(t) + 0.12 * voice})`;
            const q = cssEaseOut((Math.max(0, t - line.voiceStart) / VOICE_RING.every) % 1);
            voiceRing.style.transform = `scale(${1 + VOICE_RING.grow * q})`;
            voiceRing.style.opacity =
                VOICE_RING.opacity * (1 - q) * ramp(t, line.voiceStart, line.voiceStart + 0.25) * (1 - ramp(t, line.voiceEnd, line.voiceEnd + 0.5));
        }
    };
}

/**
 * A silent caption: words that arrive in a quick stagger. `marks` names the
 * words to underline, as [phrase, ink] pairs; a phrase the caption no longer
 * has is skipped, so rewording the script can't break the build.
 */
function makeCaption(parent, text, marks = []) {
    const tokens = text.split(/\s+/);
    const bare = (s) => s.toLowerCase().replace(/[^a-z0-9']/g, '');
    const spans = [];
    const lines = [];
    for (let i = 0; i < tokens.length; ) {
        const mark = marks.find(([phrase]) => {
            const want = phrase.split(' ').map(bare);
            return want.every((w, k) => tokens[i + k] !== undefined && bare(tokens[i + k]) === w);
        });
        if (i) parent.appendChild(document.createTextNode(' '));
        if (mark) {
            const n = mark[0].split(' ').length;
            // The stroke stops at the word: trailing punctuation sits outside
            // it, in one unbreakable box with the phrase so a comma can't wrap
            // to the next line on its own.
            const hold = h('span', null, parent);
            hold.style.cssText = 'display:inline-block;white-space:nowrap';
            const hl = h('span', 'hl', hold);
            hl.style.setProperty('--ink', mark[1]);
            for (let k = 0; k < n; k++) {
                if (k) hl.appendChild(document.createTextNode(' '));
                const [, word, tail] = /^(.*?)([.,!?]*)$/.exec(tokens[i + k]);
                spans.push(h('span', 'word', hl, k === n - 1 ? word : tokens[i + k]));
                if (k === n - 1 && tail) spans.push(h('span', 'word', hold, tail));
            }
            lines.push({ el: hl, after: spans.length });
            i += n;
        } else {
            spans.push(h('span', 'word', parent, tokens[i]));
            i++;
        }
    }
    return (t, start, { step = 0.045 } = {}) => {
        spans.forEach((span, i) => {
            const p = easeOut(ramp(t, start + i * step, start + i * step + 0.3));
            span.style.opacity = p;
            span.style.transform = `translateY(${(1 - p) * 20}px)`;
        });
        for (const line of lines) {
            const from = start + line.after * step + 0.28;
            line.el.style.setProperty('--drawn', easeInOut(ramp(t, from, from + 0.4)));
        }
    };
}

/** The phone: a plain frame around the filmed UI. */
const PHONE = { x: 130, y: 78, inset: 18 };
/**
 * Where the phone is at the very start: close on the first screen, the sun
 * and the hills filling the frame's height (the tab bar's top edge on the
 * frame's bottom one). It eases back to PHONE as the first tap lands.
 */
const CLOSE = { scale: 1.6, x: 60, y: 1080 - 1.6 * (PHONE.inset + 832), pullBack: 0.35 };
const pullFrom = TL.marks.taps?.[0] ?? null;
/** How far back the phone has pulled at t: 0 close, 1 in its place. */
const pulled = (t) => (pullFrom === null ? 1 : easeInOut(ramp(t, pullFrom, pullFrom + CLOSE.pullBack)));
function phoneAt(t) {
    const p = pulled(t);
    return { x: lerp(CLOSE.x, PHONE.x, p), y: lerp(CLOSE.y, PHONE.y, p), scale: lerp(CLOSE.scale, 1, p) };
}
function makePhone(parent) {
    const body = h('div', 'abs phone', parent);
    const img = h('img', null, h('div', 'screen', body));
    return (o) => {
        if (!show(body, Boolean(o))) return;
        setFrame(img, o.shot, o.t);
        body.style.opacity = o.opacity ?? 1;
        body.style.transform = `translate(${o.x ?? PHONE.x}px, ${(o.y ?? PHONE.y) + (o.dy ?? 0)}px) scale(${o.scale ?? 1})`;
    };
}
/** A point on the phone's screen, given in the UI's own CSS pixels, with
 *  the phone where `at` puts it. */
const onPhone = (x, y, at = { x: PHONE.x, y: PHONE.y, scale: 1 }) => ({
    x: at.x + at.scale * (PHONE.inset + x),
    y: at.y + at.scale * (PHONE.inset + y),
});

// ---- the stage, back to front -------------------------------------------------

/** Every scene, as a function of time; drawn in this order each frame. */
const scenes = [];

/** EMBER_COLORS_DARK in ts/ui/src/embers.ts. */
const EMBER_COLORS = ['#e8a840', '#d4873a', '#c07830', '#e0a038', '#cc8030'];

/** Embers, as in a session: slow sparks rising behind everything. */
{
    const layer = h('div', 'layer');
    const rand = seeded(11);
    const colors = EMBER_COLORS;
    const embers = Array.from({ length: 16 }, () => ({
        el: h('div', 'abs ember', layer),
        x: rand() * 1920,
        size: 3 + rand() * 4,
        life: 11 + rand() * 9,
        offset: rand() * 20,
        sway: 18 + rand() * 46,
        swayEvery: 5 + rand() * 6,
        color: colors[Math.floor(rand() * colors.length)],
    }));
    for (const e of embers) {
        e.el.style.width = e.el.style.height = `${e.size}px`;
        e.el.style.background = e.color;
        e.el.style.boxShadow = `0 0 ${e.size * 2.2}px ${e.color}`;
    }
    scenes.push((t) => {
        for (const e of embers) {
            const p = ((t + e.offset) / e.life) % 1;
            const x = e.x + e.sway * Math.sin((2 * Math.PI * (t + e.offset)) / e.swayEvery);
            e.el.style.transform = `translate(${x}px, ${1100 - p * 1180}px)`;
            e.el.style.opacity = 0.62 * Math.sin(Math.PI * p) ** 0.7;
        }
    });
}

/**
 * The app's ember burst, once, as he ends ("floating along"): behind whatever is on screen,
 * and gone before the end card's type arrives. It is burstEmbers in
 * ts/ui/src/embers.ts (what four presses of + at full embers set off) with the
 * same timings, sized up from a phone to the stage.
 */
{
    const at = L.e5?.words.at(-2)?.t ?? null;
    const layer = h('div', 'layer');
    const rand = seeded(29);
    /** Phone pixels to stage pixels. */
    const K = 1.7;
    // The app sends up 100 across a phone's width; the stage is far wider.
    const sparks = Array.from({ length: 160 }, () => {
        const el = h('div', 'abs ember', layer);
        const size = (2 + rand() * 8) * K;
        const color = EMBER_COLORS[Math.floor(rand() * EMBER_COLORS.length)];
        el.style.width = el.style.height = `${size}px`;
        el.style.background = color;
        el.style.boxShadow = `0 0 ${3 + size}px ${size * 0.4}px ${color}66`;
        return {
            el,
            x: (0.05 + rand() * 0.9) * 1920,
            dx: (-60 + rand() * 120) * K,
            rise: (0.4 + rand() * 0.6) * 1080,
            life: 2 + rand() * 3,
            delay: rand() * 0.4,
        };
    });
    /** The app's keyframes: a value at 0, at 0.3 and at 1. */
    const via = (q, a, mid, b) => (q < 0.3 ? lerp(a, mid, q / 0.3) : lerp(mid, b, (q - 0.3) / 0.7));
    scenes.push((t) => {
        if (!show(layer, at !== null && t >= at && t < at + 5.4)) return;
        for (const s of sparks) {
            const p = (t - at - s.delay) / s.life;
            if (!show(s.el, p > 0 && p < 1)) continue;
            const q = cssEaseOut(p);
            s.el.style.transform = `translate(${s.x + s.dx * q}px, ${1090 - s.rise * q}px) scale(${via(q, 1, 0.8, 0)})`;
            s.el.style.opacity = via(q, 0.9, 0.7, 0);
        }
    });
}

/** The orb on its own, under the closing words and into the end card. */
{
    const layer = h('div', 'layer');
    const voiceRings = makeRings(layer, 2);
    const listening = Array.from({ length: 3 }, () => h('div', 'abs ring', layer));
    const orb = makeOrb(layer);
    const WHY = { x: 960, y: 318, d: 236 };

    scenes.push((t) => {
        const closing = during(t, B.why) || (B.end && t >= B.end.start && t < B.end.start + SUNRISE.orbGone);
        if (!show(layer, closing)) return;

        // Under his words: the orb listening, moved by the voice. At the end
        // card it fades into the flat sun that grows out of it.
        const voice = during(t, B.why) ? level('you', t) : 0;
        const at = WHY;
        const leave = B.end ? ramp(t, B.end.start + 0.1, B.end.start + SUNRISE.orbGone) : 0;
        const arrive = B.why ? easeOut(ramp(t, B.why.start, B.why.start + 0.5)) : 1;
        orb({ ...at, scale: (0.9 + 0.1 * arrive) * (breath(t) + 0.035 * voice), bright: flicker(t) + 0.05 * voice, opacity: arrive * (1 - leave) });
        voiceRings(t, strike('bowl-bed'), at.x, at.y, at.d / 2, { strength: 0.6 * arrive * (1 - leave), spread: 2 });
        // Listening: slow rings that are there while he speaks and gone when
        // he stops, their strength his voice over the last half second.
        let heard = 0;
        if (during(t, B.why)) for (let k = 0; k < 8; k++) heard += level('you', t - k / 16) / 8;
        listening.forEach((el, k) => {
            const p = (t / 3.4 + k / listening.length) % 1;
            if (!show(el, heard > 0.02)) return;
            const r = (at.d / 2) * (1.12 + 1.5 * p);
            el.style.cssText =
                `width:${2 * r}px;height:${2 * r}px;border-width:2.5px;opacity:${0.5 * Math.min(1, heard * 1.6) * (1 - p) ** 1.4 * ramp(p, 0, 0.08)};` +
                `transform:translate(${at.x - r}px, ${at.y - r}px)`;
        });
    });
}

/** The phone, wherever the real UI is on screen. */
{
    const phone = makePhone(stage);
    const timerFrom = L.v1 ? TL.marks.timerAsk : null;
    scenes.push((t) => {
        const rise = (from, d = 0.45) => {
            const p = easeOut(ramp(t, from, from + d));
            return { dy: (1 - p) * 70, opacity: p };
        };
        // The first screen from the first frame, and the session it begins.
        if (during(t, B.opening)) phone({ shot: 'opening', t, ...phoneAt(t) });
        else if (during(t, B.hook)) phone({ shot: 'hook', t });
        else if (during(t, B.felt)) phone({ shot: 'felt', t, ...rise(B.felt.start) });
        else if (during(t, B.noting)) phone({ shot: 'noting', t, ...(B.felt ? {} : rise(B.noting.start)) });
        else if (timerFrom !== null && t >= timerFrom && t < B.tune.end) phone({ shot: 'timer', t, ...rise(timerFrom, 0.4) });
        else phone(null);
    });
}

/**
 * A fingertip, drawn flat: one disc that fades in at a starting point, glides
 * to each tap in turn, comes down on it and presses as the tap lands (its
 * `t`, when the app answers), with a ring leaving it, then lifts and glides
 * on. It fades out after the last tap unless the scene cuts away first. The
 * returned draw takes `spot(i)`, where tap i (or the starting point, for -1)
 * is on the stage at that moment, so the disc stays on its target while what
 * holds it moves, and `scale`, which sizes the disc with it.
 */
const POINTER = { size: 58, enter: 0.5, glide: 0.45, settle: 0.25, rest: 0.35 };
function makePointer(parent, taps, { enter = POINTER.enter, glide = POINTER.glide, settle = POINTER.settle } = {}) {
    const ring = h('div', 'abs tap-ring', parent);
    const disc = h('div', 'abs tap', parent);
    const place = (el, { x, y }, d, opacity) => {
        el.style.width = el.style.height = `${d}px`;
        el.style.opacity = opacity;
        el.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
    };
    // Over each tap a little before it lands; set off for it as long before
    // that as the glide takes, once the last tap's ring has had its time.
    const legs = taps.map((tap, i) => {
        const arrive = tap.t - settle;
        return { arrive, leave: arrive - (i === 0 ? enter : Math.min(glide, arrive - taps[i - 1].t - POINTER.rest)) };
    });
    const last = taps.at(-1);
    return (t, spot, scale = 1) => {
        const on = taps.length > 0 && t >= legs[0].leave && t < last.t + 0.55;
        show(ring, false);
        if (!show(disc, on)) return;
        const k = legs.findLastIndex((leg) => t >= leg.leave);
        const leg = legs[k];
        const p = easeInOut(ramp(t, leg.leave, leg.arrive));
        const from = spot(k - 1);
        const to = spot(k);
        const at = { x: lerp(from.x, to.x, p), y: lerp(from.y, to.y, p) };
        // Down on the glass from arriving until it sets off again.
        const next = legs[k + 1]?.leave;
        const down = ramp(t, leg.arrive - 0.06, leg.arrive + 0.08) * (next === undefined ? 1 : 1 - ramp(t, next, next + 0.1));
        const press = easeInOut(ramp(t, taps[k].t - 0.14, taps[k].t - 0.04)) * (1 - ramp(t, taps[k].t, taps[k].t + 0.12));
        const fade = ramp(t, legs[0].leave, legs[0].leave + 0.15) * (1 - ramp(t, last.t + 0.3, last.t + 0.55));
        const d = POINTER.size * scale;
        place(disc, at, d * (1.12 - 0.12 * down - 0.16 * press), fade * (0.8 + 0.2 * down));
        // The ring stays where its tap landed, while the disc moves on.
        const j = taps.findLastIndex((tap) => t >= tap.t - 0.06);
        const q = j < 0 ? 0 : ramp(t, taps[j].t - 0.06, taps[j].t + 0.44);
        if (show(ring, q > 0 && q < 1)) place(ring, spot(j), d * (0.9 + 1.1 * easeOut(q)), (1 - q) ** 1.3);
    };
}

const COLUMN = 'left:690px;top:0;width:1110px;height:1080px';

/**
 * A caption beside the phone or a control, one line to a part, each part
 * coming in at its own time (seconds after the caption starts).
 */
function makeSideCaption(parent, parts, css) {
    const box = h('div', 'abs tune-caption', parent);
    box.style.cssText = css;
    const lines = parts.map((part) => h('div', null, box, part));
    return (t, start, partsAt) => {
        lines.forEach((el, i) => {
            const p = easeOut(ramp(t, start + partsAt[i], start + partsAt[i] + 0.3));
            el.style.opacity = p;
            el.style.transform = `translateX(${(1 - p) * 26}px)`;
        });
        return box;
    };
}

/** When each part of a caption comes in, in seconds after it starts: as the
 *  narrator says its first word when he speaks it, else `silent`. */
function partsFrom(line, parts, silent) {
    const counts = parts.map((part) => part.split(/\s+/).length);
    if (!line.words || counts.reduce((a, b) => a + b, 0) !== line.words.length) return silent;
    let k = 0;
    return counts.map((n) => {
        const at = Math.max(0, line.words[k].t - 0.12 - line.start);
        k += n;
        return at;
    });
}

/** 1. the opening: the first screen, a preset, Begin, with c16 beside them. */
if (B.opening) {
    const layer = h('div', 'layer');
    // Over the phone: the finger is on its screen.
    layer.style.zIndex = 5;
    const shot = UI.shots.opening;
    const taps = shot?.taps ?? [];
    // The finger rises from low on the right of the screen, where a thumb rests.
    const FROM = { x: 320, y: 750 };
    const pointer = makePointer(layer, taps);
    const c16 = L.c16;
    // "pick a preset / and start in seconds": the second half comes in as it
    // is said, or, silent, as the preset is picked.
    const parts = c16 ? c16.text.split(/ (?=and )/) : [];
    // Clear of the phone close up, and beside it once it is back in place:
    // it moves with the phone, in the same ease.
    const CAPTION_X = { close: 880, back: 720 };
    const caption = c16 ? makeSideCaption(layer, parts, `left:0;top:0;width:1100px;height:1080px;font-size:96px`) : null;
    const partsAt = c16
        ? partsFrom(c16, parts, parts.map((_, i) => (i === 0 ? 0 : Math.max(0.3, (taps[1]?.t ?? 1.5) + 0.12 - c16.start))))
        : [];
    scenes.push((t) => {
        if (!show(layer, t < (c16?.end ?? B.opening.end) || during(t, B.opening))) return;
        const at = phoneAt(t);
        // Gone with the cut to the session: the last ring would carry on over it.
        const spot = (i) => onPhone((taps[i] ?? FROM).x, (taps[i] ?? FROM).y, at);
        pointer(during(t, B.opening) ? t : -1, spot, at.scale);
        if (caption) {
            const box = caption(t, c16.start, partsAt);
            box.style.transform = `translateX(${lerp(CAPTION_X.close, CAPTION_X.back, pulled(t))}px)`;
            box.style.opacity = 1 - ramp(t, c16.end - 0.3, c16.end);
            show(box, t < c16.end);
        }
    });
}

/** 2. the hook: the exchange beside the phone. */
if (B.hook) {
    const column = h('div', 'abs column');
    column.style.cssText = COLUMN;
    const rows = ['f0', 'e1', 'f1'].filter((id) => L[id]).map((id) => makeRow(column, L[id]));
    scenes.push((t) => {
        if (show(column, during(t, B.hook))) rows.forEach((row) => row(t));
    });
}

/** c1 lands over the cut: what this is, in one line. */
if (B.claim) {
    const layer = h('div', 'layer');
    const rings = makeRings(layer, 2);
    const orb = makeOrb(layer);
    const box = h('div', 'abs centered caption', layer);
    box.style.cssText = 'left:210px;top:380px;width:1500px;height:420px;font-size:90px';
    const caption = makeCaption(h('div', null, box), L.c1.text, [
        ['Speak', 'var(--accent)'],
        ['asks questions', 'var(--orb-yellow)'],
    ]);
    scenes.push((t) => {
        if (!show(layer, during(t, B.claim))) return;
        const at = B.claim.start;
        const p = easeOut(ramp(t, at, at + 0.4));
        orb({ x: 960, y: 262, d: 124, scale: (0.8 + 0.2 * p) * breath(t), bright: flicker(t), opacity: p });
        rings(t, strike('rin-cut'), 960, 262, 62, { life: 2.6, spread: 2.4 });
        caption(t, at + 0.12);
    });
}

/** 3. what else it helps with: three stickers, one after another. */
if (B.cards) {
    const inks = ['var(--orb-yellow)', 'var(--orb-orange)', 'var(--accent)'];
    const cards = ['c2', 'c3', 'c4']
        .filter((id) => L[id])
        .map((id, i) => {
            const box = h('div', 'abs centered');
            box.style.cssText = 'left:0;top:0;width:1920px;height:1080px';
            const card = h('div', 'sticker', box, L[id].text);
            card.style.boxShadow = `14px 14px 0 ${inks[i % inks.length]}`;
            // As large as the line allows, with air either side.
            const size = Math.min(132, (132 * 1560) / card.offsetWidth);
            card.style.fontSize = `${size}px`;
            return { line: L[id], box, card, tilt: i % 2 ? 3 : -3 };
        });
    scenes.push((t) => {
        for (const { line, box, card, tilt } of cards) {
            if (!show(box, during(t, line))) continue;
            // Lands a little crooked, then straightens: square at rest.
            const p = ramp(t, line.start, line.start + 0.34);
            const q = backOut(p);
            card.style.opacity = ramp(t, line.start, line.start + 0.1);
            card.style.transform = `translateY(${(1 - q) * 46}px) rotate(${(1 - q) * tilt}deg) scale(${0.93 + 0.07 * q})`;
        }
    });
}

/** 4 and 5. felt sense and noting: the phone again, the mode named beside it. */
{
    const titles = [
        ['c5', B.felt, 'var(--accent)'],
        ['c6', B.noting, 'var(--orb-orange)'],
    ]
        .filter(([id, span]) => L[id] && span)
        .map(([id, span, ink]) => {
            const el = h('div', 'abs mode-title');
            el.style.cssText = `left:776px;top:148px;color:${ink}`;
            const text = h('span', null, el, L[id].text);
            const bar = h('span', 'bar', el);
            bar.style.background = ink;
            return { span, el, text, bar };
        });
    scenes.push((t) => {
        for (const { span, el, text, bar } of titles) {
            if (!show(el, during(t, span))) continue;
            const p = easeOut(ramp(t, span.start + 0.05, span.start + 0.4));
            text.style.opacity = p;
            el.style.transform = `translateY(${(1 - p) * 18}px)`;
            bar.style.transform = `scaleX(${easeInOut(ramp(t, span.start + 0.2, span.start + 0.65))})`;
        }
    });

    if (B.felt && L.f3) {
        const column = h('div', 'abs column');
        column.style.cssText = COLUMN;
        const row = makeRow(column, L.f3);
        scenes.push((t) => {
            if (show(column, during(t, B.felt))) row(t);
        });
    }

    if (B.noting && L.n1) {
        const column = h('div', 'abs column');
        column.style.cssText = `${COLUMN};gap:44px`;
        const note = makeRow(column, L.n1, 'big');
        // The bowl takes its turn: where a facilitator's bubble would be.
        const turn = h('div', 'row facilitator', column);
        const badge = h('div', 'bubble facilitator', turn);
        badge.style.cssText = 'padding:22px 34px 16px;margin-left:86px;border-color:rgba(212,105,42,0.5)';
        badge.innerHTML =
            '<svg width="118" height="92" viewBox="0 0 118 92" fill="none" stroke="#ed7326" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M14 26 C16 62 38 74 59 74 C80 74 102 62 104 26"/><ellipse cx="59" cy="26" rx="45" ry="9"/><path d="M34 86 H84"/></svg>';
        const layer = h('div', 'layer');
        const rings = makeRings(layer);
        const at = TL.marks.notingBowl;
        let centre = null;
        scenes.push((t) => {
            const on = during(t, B.noting);
            show(layer, on);
            if (!show(column, on)) return;
            note(t);
            centre ??= centreOf(badge);
            const p = backOut(ramp(t, at - 0.02, at + 0.3));
            turn.style.opacity = ramp(t, at - 0.02, at + 0.1);
            turn.style.transform = `scale(${0.8 + 0.2 * p})`;
            rings(t, at, centre.x, centre.y, 78, { color: '#ed7326', life: 2.2, spread: 2.6 });
        });
    }
}

/** 6. yours to tune: the real controls, large, then a timer asked for aloud. */
if (B.tune) {
    /** When each part of a caption arrives, in seconds after it starts:
     *  with the taps on the control beside it. */
    const PARTS_AT = { c9: [0.15, 0.85] };
    const controls = [
        ['c17', 'customize'],
        ['c9', 'guidance'],
        ['c10', 'checkin'],
    ]
        .filter(([id, shot]) => L[id] && UI.shots[shot])
        .map(([id, shot], n) => {
            const { width, height } = UI.shots[shot];
            const scale = Math.min(960 / width, 850 / height);
            const card = h('div', 'abs ui-card');
            card.style.width = `${width * scale}px`;
            card.style.height = `${height * scale}px`;
            card.style.boxShadow = '13px 13px 0 var(--brand-stroke)';
            const img = h('img', null, card);
            const box = h('div', 'abs tune-caption');
            box.style.cssText = 'left:1120px;top:0;width:760px;height:1080px';
            // "a · b · c" and "a, or b" read as a list: one part to a line.
            const parts = L[id].text.includes(' · ') ? L[id].text.split(' · ') : L[id].text.split(/(?<=,) /);
            const list = L[id].text.includes(' · ');
            const lines = parts.map((part, i) => {
                const el = h('div', null, box, part);
                if (list && i < parts.length - 1) h('span', 'sep', el, ' ·');
                if (parts.length === 1) el.style.textWrap = 'balance';
                return el;
            });
            const partsAt = partsFrom(
                L[id],
                parts,
                PARTS_AT[id]?.length === parts.length ? PARTS_AT[id] : parts.map((_, i) => 0.15 + i * 0.3)
            );
            const x = 560 - (width * scale) / 2;
            const y = 540 - (height * scale) / 2;
            return { line: L[id], shot, card, img, box, lines, partsAt, x, y, scale, tilt: n % 2 ? 2.5 : -2.5 };
        });
    // The finger on the enlarged control, over every card. It comes in from
    // the card's lower right as the card lands; its taps fit inside c17's
    // time, so its glides are a little quicker than the opening's.
    const fingers = h('div', 'layer');
    for (const c of controls) {
        const taps = UI.shots[c.shot].taps ?? [];
        const from = { x: UI.shots[c.shot].width * 0.85, y: UI.shots[c.shot].height * 0.92 };
        const pointer = makePointer(fingers, taps, { enter: 0.45, glide: 0.4, settle: 0.2 });
        const spot = (i) => ({ x: c.x + (taps[i] ?? from).x * c.scale, y: c.y + (taps[i] ?? from).y * c.scale });
        c.pointer = (t) => pointer(t, spot);
    }
    scenes.push((t) => {
        for (const c of controls) {
            const on = during(t, c.line);
            // Points on the card at rest: a tap must come after it has landed square.
            c.pointer(on ? t : -1);
            show(c.box, on);
            if (!show(c.card, on)) continue;
            setFrame(c.img, c.shot, t);
            const q = backOut(ramp(t, c.line.start, c.line.start + 0.32));
            c.card.style.opacity = ramp(t, c.line.start, c.line.start + 0.1);
            c.card.style.transform = `translate(${c.x}px, ${c.y + (1 - q) * 44}px) rotate(${(1 - q) * c.tilt}deg)`;
            c.lines.forEach((el, i) => {
                const p = easeOut(ramp(t, c.line.start + c.partsAt[i], c.line.start + c.partsAt[i] + 0.3));
                el.style.opacity = p;
                el.style.transform = `translateX(${(1 - p) * 26}px)`;
            });
        }
    });

    if (L.v1 && UI.shots.timer?.noted && UI.shots['timer-clock']) {
        const from = TL.marks.timerAsk;
        const lands = TL.marks.timerLands;
        // The magnifier comes in as the timer takes: any earlier and it shows
        // the session clock jump from counting up to counting down.
        const near = lands - 0.1;
        const column = h('div', 'abs column');
        column.style.cssText = 'left:690px;top:0;width:1110px;height:780px';
        const row = makeRow(column, L.v1, 'mid');

        // A magnifier on the session clock: the same shot, filmed close.
        const clock = UI.shots.timer.noted;
        const close = UI.shots['timer-clock'];
        const spot = onPhone(clock.x + clock.width / 2, clock.y + clock.height / 2);
        // Held over the phone just above the clock it enlarges.
        const LOUPE = { x: spot.x + 62, y: spot.y - 196, d: 290, zoom: 4.6 };
        const layer = h('div', 'layer');
        const stem = h('div', 'abs', layer);
        const outline = h('div', 'abs ring', layer);
        const rings = makeRings(layer, 2);
        const loupe = h('div', 'abs loupe', layer);
        loupe.style.width = loupe.style.height = `${LOUPE.d}px`;
        const img = h('img', null, loupe);
        img.style.width = `${close.width * LOUPE.zoom}px`;
        img.style.height = `${close.height * LOUPE.zoom}px`;
        img.style.left = `${LOUPE.d / 2 - (close.width * LOUPE.zoom) / 2 - 5}px`;
        img.style.top = `${LOUPE.d / 2 - (close.height * LOUPE.zoom) / 2 - 5}px`;
        const reach = Math.hypot(LOUPE.x - spot.x, LOUPE.y - spot.y);
        const angle = Math.atan2(LOUPE.y - spot.y, LOUPE.x - spot.x);
        stem.style.cssText +=
            `;width:${reach}px;height:4px;border-radius:2px;background:var(--brand-stroke);transform-origin:0 50%;` +
            `transform:translate(${spot.x}px, ${spot.y - 2}px) rotate(${angle}rad)`;
        outline.style.cssText += `;width:92px;height:60px;border-radius:30px;border:4px solid var(--brand-stroke);transform:translate(${spot.x - 46}px, ${spot.y - 30}px)`;

        scenes.push((t) => {
            const on = t >= from && t < B.tune.end;
            show(layer, on);
            if (!show(column, on)) return;
            row(t);
            setFrame(img, 'timer-clock', t);
            const p = backOut(ramp(t, near, near + 0.38));
            const draw = easeOut(ramp(t, near - 0.1, near + 0.2));
            outline.style.opacity = draw;
            stem.style.opacity = draw;
            stem.style.clipPath = `inset(0 ${(1 - draw) * 100}% 0 0)`;
            loupe.style.opacity = t < lands ? 0 : ramp(t, near, near + 0.12);
            loupe.style.transform = `translate(${LOUPE.x - LOUPE.d / 2}px, ${LOUPE.y - LOUPE.d / 2}px) scale(${Math.max(0, p)})`;
            rings(t, lands, LOUPE.x, LOUPE.y, LOUPE.d / 2, { color: '#e8b820', life: 1.3, spread: 0.7 });
        });
    }
}

/** 7. how it's different. */
if (B.different) {
    const bars = [14, 30, 22, 40, 18, 34, 26, 12, 36, 20, 28, 16];
    const make = (id, cls, marks) => {
        if (!L[id]) return null;
        const box = h('div', `abs centered caption ${cls}`);
        box.style.cssText = 'left:160px;top:0;width:1600px;height:1080px;gap:64px';
        const caption = makeCaption(h('div', null, box), L[id].text, marks);
        return { line: L[id], box, caption };
    };
    const same = make('c11', '', []);
    const live = make('c12', '', [['live conversation', 'var(--accent)']]);
    let tapes = [];
    if (same) {
        same.box.style.fontSize = '82px';
        same.box.style.color = 'var(--text-muted)';
        // The same recording, five times over.
        const strip = h('div', null, same.box);
        strip.style.cssText = 'display:flex;gap:22px';
        tapes = Array.from({ length: 5 }, () => {
            const tape = h('div', 'tape', strip);
            for (const height of bars) h('i', null, tape).style.height = `${height}px`;
            return tape;
        });
    }
    if (live) live.box.style.fontSize = '94px';
    scenes.push((t) => {
        if (same && show(same.box, during(t, same.line))) {
            same.caption(t, same.line.start + 0.05, { step: 0.035 });
            tapes.forEach((tape, i) => {
                const p = easeOut(ramp(t, same.line.start + 0.5 + i * 0.09, same.line.start + 0.8 + i * 0.09));
                tape.style.opacity = p;
                tape.style.transform = `translateY(${(1 - p) * 16}px)`;
            });
        }
        if (live && show(live.box, during(t, live.line))) live.caption(t, live.line.start + 0.05, { step: 0.04 });
    });
}

/** 8. what it's like: his own words, under the orb. */
if (B.why) {
    /** A line split into caption-sized pages at its sentences. */
    const pages = ['e5']
        .filter((id) => L[id])
        .flatMap((id) => {
            const out = [[]];
            let length = 0;
            let sentence = [];
            const flush = () => {
                const size = sentence.reduce((n, w) => n + w.w.length + 1, 0);
                if (out.at(-1).length && length + size > 72) {
                    out.push([]);
                    length = 0;
                }
                out.at(-1).push(...sentence);
                length += size;
                sentence = [];
            };
            for (const w of L[id].words) {
                sentence.push(w);
                if (/[.?!]$/.test(w.w) && !w.w.endsWith('...')) flush();
            }
            flush();
            return out.map((words) => ({ words, voiceEnd: L[id].voiceEnd }));
        });
    const box = h('div', 'abs centered');
    box.style.cssText = 'left:0;top:520px;width:1920px;height:440px';
    pages.forEach((page, i) => {
        page.from = page.words[0].t - 0.4;
        const next = pages[i + 1];
        // A page stays until the next one is due, or a beat after its last word.
        page.to = next ? next.words[0].t - 0.4 : B.why.end;
        page.el = h('div', 'bubble user wide', box);
        page.el.style.position = 'absolute';
        page.spoken = makeSpoken(page.el, page.words);
    });
    scenes.push((t) => {
        if (!show(box, during(t, B.why))) return;
        for (const page of pages) {
            if (!show(page.el, t >= page.from && t < page.to)) continue;
            const p = easeOut(ramp(t, page.from, page.from + 0.3));
            page.el.style.opacity = p;
            page.el.style.transform = `translateY(${(1 - p) * 22}px)`;
            page.spoken(t);
        }
    });
}

/**
 * 9. end card: the Play feature graphic's sunrise (assets/store/
 * feature-graphic.svg), on the icon's ground. The sun grows out of the orb he
 * was talking to, in the orb's five colours as flat bands; the wordmark lands
 * over it, and the offer and the address sit on its yellow.
 */
if (B.end) {
    const layer = h('div', 'layer');
    // Over the orb.
    layer.style.zIndex = 55;
    const ground = h('div', 'layer end-ground', layer);
    const { cy, bands, waves, rise } = SUNRISE;
    const waveEls = waves.map(([r, alpha]) => ({ el: h('div', 'abs wave', layer), r, alpha }));
    const mark = h('div', 'abs', layer);
    mark.innerHTML = WORDMARK;
    const svg = mark.querySelector('svg');
    const outline = svg.querySelector('path');
    const keyline = outline.cloneNode();
    for (const [k, v] of Object.entries({ fill: '#250e13', stroke: '#250e13', 'stroke-width': 130, 'stroke-linejoin': 'round' })) keyline.setAttribute(k, v);
    // The waves pass behind the letters, with a little ground around them.
    svg.insertBefore(keyline, outline);
    const MARK = { w: 1040, y: 246 };
    const { width: boxW, height: boxH } = svg.viewBox.baseVal;
    MARK.h = (MARK.w * boxH) / boxW;
    svg.setAttribute('width', MARK.w);
    svg.setAttribute('height', MARK.h);
    svg.style.cssText = 'display:block;overflow:visible';
    const sun = bands.map(([r, color]) => {
        const el = h('div', 'abs band', layer);
        el.style.background = color;
        return { el, r };
    });
    layer.appendChild(mark);
    const text = (id, css) => {
        const el = h('div', 'abs centered', layer);
        el.style.cssText = `left:0;width:1920px;color:#5c0d33;${css}`;
        if (L[id]) h('div', null, el, L[id].text);
        return el;
    };
    const offer = text('c14', 'top:792px;height:104px;font-size:84px;font-weight:750;letter-spacing:-0.02em');
    const site = text('c15', 'top:912px;height:80px;font-size:58px;font-weight:700;letter-spacing:-0.01em');
    scenes.push((t) => {
        if (!show(layer, during(t, B.end))) return;
        const at = B.end.start;
        const p = easeInOut(ramp(t, at, at + rise));
        ground.style.opacity = easeInOut(ramp(t, at, at + rise * 0.8));
        for (const { el, r } of sun) {
            const d = 2 * lerp(SUNRISE.from.r * (r / bands[0][0]), r, p);
            el.style.width = el.style.height = `${d}px`;
            el.style.transform = `translate(${960 - d / 2}px, ${lerp(SUNRISE.from.y, cy, p) - d / 2}px)`;
            el.style.opacity = ramp(t, at, at + 0.1);
        }
        waveEls.forEach(({ el, r, alpha }, k) => {
            const q = easeOut(ramp(t, at + rise * 0.8 + k * 0.16, at + rise * 0.8 + k * 0.16 + 1.1));
            const d = 2 * lerp(bands[0][0], r, q);
            el.style.width = el.style.height = `${d}px`;
            el.style.transform = `translate(${960 - d / 2}px, ${cy - d / 2}px)`;
            el.style.opacity = alpha * q;
        });
        const q = backOut(ramp(t, at + 0.62, at + 1.12));
        mark.style.opacity = ramp(t, at + 0.62, at + 0.76);
        mark.style.transform = `translate(${960 - MARK.w / 2}px, ${MARK.y - MARK.h / 2}px) scale(${0.8 + 0.2 * q})`;
        [
            [offer, 1.25],
            [site, 1.6],
        ].forEach(([el, delay]) => {
            const r = easeOut(ramp(t, at + delay, at + delay + 0.5));
            el.style.opacity = r;
            el.style.transform = `translateY(${(1 - r) * 18}px)`;
        });
    });
}

// ---- driving it ---------------------------------------------------------------

function draw(t) {
    for (const scene of scenes) scene(t);
}

/** Put the stage at time t and wait for the UI frames it needs. */
window.seek = async (t) => {
    draw(t);
    await Promise.all(pending.splice(0));
};
window.film = { duration: TL.duration, frames: TL.frames, fps: FPS };

if (new URLSearchParams(location.search).has('preview')) {
    // Watch it against the soundtrack: space plays and pauses, the slider and
    // the arrow keys scrub.
    const audio = new Audio('../build/audio/mix.wav');
    const hud = h('div', null, document.body);
    hud.id = 'hud';
    const slider = h('input', null, hud);
    Object.assign(slider, { type: 'range', min: 0, max: TL.duration, step: 1 / FPS, value: 0 });
    const readout = h('span', null, hud);
    const fit = () => {
        stage.style.transform = `scale(${Math.min(innerWidth / 1920, innerHeight / 1080)})`;
    };
    addEventListener('resize', fit);
    fit();
    const tick = () => {
        const t = audio.currentTime;
        draw(t);
        pending.length = 0;
        slider.value = t;
        const here = TL.beats.find((b) => during(t, b));
        readout.textContent = ` ${t.toFixed(2)}s  ${here?.id ?? ''}`;
        requestAnimationFrame(tick);
    };
    slider.addEventListener('input', () => (audio.currentTime = Number(slider.value)));
    addEventListener('keydown', (e) => {
        if (e.key === ' ') audio.paused ? audio.play() : audio.pause();
        else if (e.key === 'ArrowRight') audio.currentTime += e.shiftKey ? 1 : 1 / FPS;
        else if (e.key === 'ArrowLeft') audio.currentTime -= e.shiftKey ? 1 : 1 / FPS;
        else return;
        e.preventDefault();
    });
    tick();
} else {
    draw(0);
}
document.documentElement.dataset.ready = '1';
