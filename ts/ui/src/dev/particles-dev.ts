/**
 * The particles on a bare page, for looking at one kind at a time
 * (/particles-dev.html in a dev server). Query: theme=dark|light, kind=<a
 * ParticleKindId or season>, level=0..4 (4 is the egg's), burst=<how many>,
 * candle=1 for the gaze candle in the middle, left=0..1 for how much of it is
 * left to burn (at 0 it goes out), or campfire=0..4 for the gaze campfire at
 * a level, with the same left.
 */

import { mountCampfire } from '../campfire.js';
import { mountCandle } from '../candle.js';
import {
    emberBlocksHTML,
    emberKindButtonHTML,
    mountEmberContainer,
    recolorEmbers,
    setEmberLevel,
    wireEmberControls,
} from '../embers.js';
import type { ParticleChoice } from '../particle-kinds.js';
import { parseChoice } from '../particle-kinds.js';

const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
const family = theme === 'light' ? 'day' : 'night';
const level = Math.max(0, Math.min(4, Number(q.get('level') ?? 2)));
const choice: ParticleChoice = parseChoice(q.get('kind'), family);

document.documentElement.setAttribute('data-theme', theme);

const controls = document.getElementById('dev-controls')!;
controls.innerHTML =
    `<div class="input-controls"><div class="ember-level" role="group">` +
    `<button class="ember-btn" id="ember-minus" type="button">−</button>` +
    `<div class="ember-blocks" id="ember-blocks">${emberBlocksHTML()}</div>` +
    `<button class="ember-btn" id="ember-plus" type="button">+</button>` +
    `${emberKindButtonHTML()}</div></div>`;

mountEmberContainer({
    settings: { particlesDay: choice, particlesNight: choice, gazeObject: 'orb' },
});
wireEmberControls(controls);
recolorEmbers();
setEmberLevel(Math.min(level, 3));

const plus = document.getElementById('ember-plus')!;
const press = (times: number): void => {
    for (let i = 0; i < times; i++) plus.click();
};
// The egg's level is four presses of + at the top, and then each + is a burst.
const bursts = Number(q.get('burst') ?? 0);
if (level >= 4 || bursts > 0) {
    // Four presses unlock the egg only from the top level.
    setEmberLevel(3);
    press(4);
    setTimeout(() => {
        if (level < 4) setEmberLevel(level);
        press(Math.max(0, bursts - 1));
    }, 600);
}

const campfire = q.get('campfire');
if (q.get('candle') || campfire !== null) {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2';
    host.className = campfire === null ? 'orb-candle' : 'orb-fire';
    document.body.appendChild(host);
    const left = Number(q.get('left') ?? 1);
    const goesOut = performance.now() + 1500;
    const burn = () => ({ left, lit: left > 0 || performance.now() < goesOut });
    if (campfire === null) mountCandle(host, burn);
    else (window as unknown as { campfire: unknown }).campfire = mountCampfire(host, Number(campfire), burn);
}
