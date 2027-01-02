/**
 * Writes the Easter eggs' own sounds into ts/ui/public/audio/eggs: hatch.mp3
 * (an egg found for the first time), hatch-last.mp3 (the last one, where the
 * chick is out), the vibraphone of "All of the above" (vibes-1..6.mp3 and
 * vibes-run.mp3, all six in a row) and "A murder of crows" (crows-3.mp3 and
 * crows-4.mp3, a caw for each, from the noting cue's crow.mp3). Needs ffmpeg.
 *
 *   node ts/scripts/render-egg-sounds.mjs
 *
 * Level lives in the files: iOS ignores an element's volume. They peak 4 dB
 * and more under the signature sounds, the vibes softest, and are mono at 44.1 kHz on purpose: on
 * Android, elements whose sound has the same rate and channels share one
 * output player, which keeps the stream it opened on for 10 s, and a tick on
 * the setup screen must not open one the session's voice or opening then joins
 * (dev-docs/audio-output.md).
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 44100;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../ui/public/audio/eggs');
/** One card's hop to the next (HOP_STAGGER_MS in ts/ui/src/sweep-eggs.ts). */
const RUN_STEP_S = 0.07;
/** One crow's caw to the next (CAW_STAGGER_MS there). */
const CAW_STEP_S = 0.28;
/** Each crow's pitch and level beside the cue's own. */
const CROWS = [
    [1, 1],
    [0.88, 0.85],
    [1.12, 0.8],
    [0.95, 0.9],
];
/** C major pentatonic, C5 to C6. The hatch ends on two of its notes. */
const BARS = [523.25, 587.33, 659.26, 783.99, 880, 1046.5];
const [, , , G5, , C6] = BARS;
/** How long a vibe's bar takes to fall by 1/e. */
const BAR_RING_S = 0.36;

const sin = (turns) => Math.sin(2 * Math.PI * turns);

let seed = 7;
/** White noise, the same at every run. */
const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1;

const silence = (seconds) => new Float32Array(Math.round(RATE * seconds));

/** Mix `voice(t)` into `buf` from `at` seconds on, for `seconds`. */
function mix(buf, at, voice, seconds = Infinity) {
    const from = Math.round(at * RATE);
    const to = Math.min(buf.length, from + seconds * RATE);
    for (let i = from; i < to; i++) buf[i] += voice((i - from) / RATE);
}

/** A tap on the shell from inside: three short modes and a grain of noise. */
function tap(buf, at, pitch, level) {
    mix(
        buf,
        at,
        (t) =>
            level *
            (sin(pitch * t) * Math.exp(-t / 0.007) +
                0.5 * sin(pitch * 1.63 * t) * Math.exp(-t / 0.004) +
                0.3 * sin(pitch * 2.4 * t) * Math.exp(-t / 0.0025) +
                0.35 * noise() * Math.exp(-t / 0.0012)),
        0.08
    );
}

/** A struck bar with a vibraphone's partials, `tremolo` its motor's depth. */
function bar(buf, at, freq, level, ring, tremolo = 0) {
    mix(
        buf,
        at,
        (t) =>
            level *
            Math.min(1, t / 0.002) *
            (1 - tremolo * (0.5 - 0.5 * Math.cos(2 * Math.PI * 5.2 * t))) *
            (sin(freq * t) * Math.exp(-t / ring) +
                0.22 * sin(freq * 3.98 * t) * Math.exp(-t / (ring * 0.18)) +
                0.06 * sin(freq * 9.6 * t) * Math.exp(-t / (ring * 0.05)))
    );
}

/** A tone whose pitch moves: `freq(x)` and `level(x)`, x from 0 to 1. */
function glide(buf, at, seconds, freq, level) {
    let turns = 0;
    mix(
        buf,
        at,
        (t) => {
            const x = t / seconds;
            turns += freq(x) / RATE;
            return level(x) * (sin(turns) + 0.12 * sin(2 * turns));
        },
        seconds
    );
}

/** The shell giving: a drop's "bloop", upward. */
const pop = (buf, at) =>
    glide(
        buf,
        at,
        0.07,
        (x) => 420 * (980 / 420) ** (x * x),
        (x) => 0.6 * Math.min(1, (x * 0.07) / 0.004) * (1 - x) ** 1.5
    );

/** One peep: up, over and down. */
const peep = (buf, at, pitch, level, seconds) =>
    glide(
        buf,
        at,
        seconds,
        (x) => pitch * (0.78 + 0.5 * Math.sin(Math.PI * Math.min(1, x * 1.05) ** 0.8)),
        (x) => level * Math.sin(Math.PI * x) ** 0.7
    );

/** Tap, tap, pop, and two small notes up. */
function hatch() {
    const buf = silence(1.35);
    tap(buf, 0, 1750, 0.5);
    tap(buf, 0.12, 2050, 0.6);
    pop(buf, 0.25);
    bar(buf, 0.3, G5, 0.5, 0.14);
    bar(buf, 0.38, C6, 0.55, 0.2);
    return buf;
}

/** `fadeS`: the end of the file eased to nothing over this long. A ring has to
 *  be far down before it starts, or it is heard stopping. */
function write(name, buf, peakDb, fadeS = 0.06) {
    const fade = Math.round(fadeS * RATE);
    for (let i = 0; i < fade; i++) buf[buf.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
    const gain = 10 ** (peakDb / 20) / buf.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    const pcm = Int16Array.from(buf, (v) => Math.round(v * gain * 32767));
    const raw = ['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0'];
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...raw, '-b:a', '96k', join(OUT, `${name}.mp3`)], {
        input: Buffer.from(pcm.buffer),
    });
    console.log(`wrote ${name}.mp3: ${(buf.length / RATE).toFixed(2)} s, peak ${peakDb} dB`);
}

mkdirSync(OUT, { recursive: true });

write('hatch', hatch(), -15, 0.5);

const last = hatch();
peep(last, 0.56, 2350, 0.34, 0.085);
peep(last, 0.69, 2600, 0.3, 0.07);
write('hatch-last', last, -15, 0.5);

BARS.forEach((freq, i) => {
    const buf = silence(2.3);
    bar(buf, 0, freq, 0.6, BAR_RING_S, 0.28);
    write(`vibes-${i + 1}`, buf, -19, 0.8);
});

const run = silence(2.3 + 5 * RUN_STEP_S);
BARS.forEach((freq, i) => bar(run, i * RUN_STEP_S, freq, 0.5, BAR_RING_S, 0.28));
write('vibes-run', run, -17, 0.8);

const cue = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', join(OUT, '../crow.mp3'), '-f', 'f32le', '-ar', String(RATE), '-ac', '1', 'pipe:1']
);
/** The cue from where its caw begins, past the silence ahead of it. */
const caw = new Float32Array(new Uint8Array(cue).buffer).subarray(Math.round(0.078 * RATE));
for (const count of [3, 4]) {
    const buf = silence((count - 1) * CAW_STEP_S + 0.45);
    CROWS.slice(0, count).forEach(([pitch, level], i) =>
        mix(buf, i * CAW_STEP_S, (t) => {
            const at = t * pitch * RATE;
            const from = Math.floor(at);
            const a = caw[from] ?? 0;
            return level * (a + ((caw[from + 1] ?? 0) - a) * (at - from));
        })
    );
    write(`crows-${count}`, buf, -14);
}
