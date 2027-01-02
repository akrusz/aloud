/**
 * Scores the spoken-command asks (voice-command-specs.ts) against a labelled
 * corpus, through the exact production request (server askNouls + core specs +
 * resolveCommands). Rerun after touching an ask, an example or a threshold:
 * every ask shares one request, so an edit to one can move the others.
 *
 *   scripts/evals/score-command-judge.sh      (npm run jev:commands in ts/)
 *
 * Needs TYPESAFE_API_KEY, from ts/server/.env or the environment. Prints each
 * miss, then the five thinnest margins on each side of the bar, then the
 * requests that point back at what was just said (POINTING_BACK), which go
 * through detectVoiceCommand itself.
 */

import {
    judgeQuestions,
    judgeState,
    type JudgeBefore,
    type UtteranceJudge,
} from '../src/facilitation/utterance-judge.js';
import { detectVoiceCommand, resolveCommands, type VoiceCommandId } from '../src/facilitation/voice-command.js';
import { COMMAND_GATE_ASK, COMMAND_GATE_BAR, COMMAND_SPECS } from '../src/facilitation/voice-command-specs.js';
import { askNouls } from '../server/src/providers/typesafe.js';
import { loadServerEnv } from '../soak/env.js';

type Case = [text: string, want: VoiceCommandId[]];

const CORPUS: Case[] = [
    // One command, plain and natural phrasings. None repeats an ask's examples.
    ['Could you wrap up the session?', ['end_session']],
    ["I think that's enough for today, let's finish.", ['end_session']],
    ['Finish up but throw this one away.', ['end_discard']],
    ["Let's end, and please keep a record of this one.", ['end_save']],
    ["You're talking too fast.", ['slower']],
    ['Could you slow your speech down a little?', ['slower']],
    ['Pick up the pace when you talk.', ['faster']],
    ['Give me a thirty minute timer.', ['set_timer']],
    ['Five more minutes.', ['set_timer']],
    ['Oh, can you cancel the timer?', ['cancel_timer']],
    ['Actually, never mind the timer.', ['cancel_timer']],
    ['How long do I have left?', ['time_check']],
    ['How long have I been sitting?', ['time_check']],
    ['Can you hide the clock?', ['hide_clock']],
    ["I don't want to see the timer.", ['hide_clock']],
    ['Put the clock back up.', ['show_clock']],
    ['What did you just say?', ['repeat']],
    ['One more time, please.', ['repeat']],
    ['Sorry, what was that?', ['repeat']],
    ['What was the last thing you said?', ['repeat']],
    ['Could you say that again?', ['repeat']],
    ['刚才你说什么?', ['repeat']],
    ['没听清,能再说一次吗?', ['repeat']],
    ['You take forever to answer.', ['respond_sooner']],
    ["You keep jumping in before I'm done.", ['wait_longer']],
    ['Mute the microphone please.', ['mute']],
    ['Stop listening for a bit.', ['mute']],
    ['Turn off your voice.', ['mute_speaker']],
    ['Mute the speaker.', ['mute_speaker']],
    ['Turn the sound back on.', ['unmute_speaker']],
    ['Show me the orb.', ['show_orb']],
    ['Put the orb away please.', ['hide_orb']],
    ['Turn on the embers.', ['embers_on']],
    ['Embers off.', ['embers_off']],
    ['No more sparks please.', ['embers_off']],
    ['Petals off.', ['embers_off']],
    ['Could you get rid of the flower petals?', ['embers_off']],
    ['Petals on.', ['embers_on']],
    ['Bring the petals back, please.', ['embers_on']],
    ['把花瓣关掉吧。', ['embers_off']],
    ['Effects off please.', ['embers_off']],
    ['Could you turn the effects back on?', ['embers_on']],
    ['Get rid of the visual effects.', ['embers_off']],
    ['Visuals off.', ['embers_off']],
    ['Can you turn the visuals off for now?', ['embers_off']],
    ["I don't need the visuals anymore, hide them please.", ['embers_off']],
    ['Visuals on.', ['embers_on']],
    ['Could I have the visuals back?', ['embers_on']],
    ['No visuals please.', ['embers_off']],
    ['Get the visuals off my screen.', ['embers_off']],
    ['The visuals on the screen are a bit much, can you stop them?', ['embers_off']],
    ['Start the visuals up again.', ['embers_on']],
    ['Turn off gazing mode and the visuals.', ['hide_orb', 'embers_off']],
    ['Kill the visuals and light the candle.', ['show_orb', 'embers_off']],
    ['Can you help me turn off the visuals?', ['embers_off']],
    ['Put the animations back.', ['embers_on']],
    ['Lose the fireflies.', ['embers_off']],
    ['Can we get some rain going on the screen?', ['embers_on']],
    ['Snuff out the candle, please.', ['hide_orb']],
    ['I want the candle back.', ['show_orb']],
    ["It's too bright, make the screen dark.", ['dark_mode']],
    ['Can you stop the snow?', ['embers_off']],
    ['No more rain on the screen.', ['embers_off']],
    ['Bring back the fireflies.', ['embers_on']],
    ['Turn off the string lights.', ['embers_off']],
    ['Go into gazing mode.', ['show_orb']],
    ['Gazing mode on.', ['show_orb']],
    ['Exit gazing mode.', ['hide_orb']],
    ["I'm done with gazing mode.", ['hide_orb']],
    ['Show me the campfire.', ['show_orb']],
    ['Put the candle away.', ['hide_orb']],
    ['Get rid of the campfire.', ['hide_orb']],
    ['Go to dark mode.', ['dark_mode']],
    ['Light theme please.', ['light_mode']],
    ['Switch theme.', ['toggle_theme']],
    ['What commands do you understand?', ['help']],
    ['Voice commands.', ['help']],
    ['Voice commands', ['help']],
    ['voice commands please', ['help']],
    ['结束这次冥想吧。', ['end_session']],
    ['说话慢一点。', ['slower']],
    ['帮我定一个二十分钟的计时。', ['set_timer']],
    ['取消计时。', ['cancel_timer']],

    // Two at once.
    ['Hey, can you talk slower and show me the orb?', ['slower', 'show_orb']],
    ['Cancel the timer and speak a bit faster.', ['cancel_timer', 'faster']],
    ['Dark mode and mute the speaker please.', ['dark_mode', 'mute_speaker']],
    ['Hide the clock and turn off the embers.', ['hide_clock', 'embers_off']],
    ['Gazing mode, and turn the effects off.', ['show_orb', 'embers_off']],
    ['Could we have those floating lanterns up on the screen again?', ['embers_on']],
    ['I miss the little dandelion seeds, can you put them back on?', ['embers_on']],
    ["Let's have some falling leaves on the screen.", ['embers_on']],
    ['Could I get the string lights up again?', ['embers_on']],
    ['Start the shooting stars for me.', ['embers_on']],
    ['Um, can you put the background animation back on?', ['embers_on']],
    ['The bubbles are kind of distracting, can you switch them off?', ['embers_off']],
    ['Could you make the northern lights go away?', ['embers_off']],
    ['Stop all that stuff drifting across the screen, please.', ['embers_off']],
    ["I'd rather not have the embers flying around right now.", ['embers_off']],
    ['Can we do without the rain animation?', ['embers_off']],
    ['Turn off the ocean waves.', ['embers_off']],
    ['Could I have the waves on the screen again?', ['embers_on']],
    ['Put the ocean up for me to watch.', ['embers_on']],
    ['Can you clear the waves off the screen?', ['embers_off']],
    ['Could you get the campfire going?', ['show_orb']],
    ['I want to keep my eyes open, so light the candle for me.', ['show_orb']],
    ['Can you start up that gazing thing for me?', ['show_orb']],
    ['Could you make the orb big so I can stare at it?', ['show_orb']],
    ['You can blow out the candle now.', ['hide_orb']],
    ["I've looked at the fire long enough, switch it off please.", ['hide_orb']],
    ["The orb's distracting me, can it go away?", ['hide_orb']],
    ["I don't want to gaze at anything anymore, turn that off.", ['hide_orb']],
    ['Give me the campfire, and turn those fireflies off.', ['show_orb', 'embers_off']],
    ['Take the orb away and start the snow instead.', ['hide_orb', 'embers_on']],
    ['Hide the timer and the petals, please.', ['hide_clock', 'embers_off']],

    // Meditation talk in a command's vocabulary.
    ["There's a glowing orb of light in my chest.", []],
    ['It feels like embers of an old fire in my belly.', []],
    ['I see a dark space behind my eyes.', []],
    ['Everything is getting lighter.', []],
    ['The light is fading now.', []],
    ['I feel muted, like my voice is turned off.', []],
    ["There's a voice in me that keeps giving commands.", []],
    ['My inner voice commands a lot of my attention.', []],
    ['The voice is a bit loud.', []],
    ['Can I change the voice?', []],
    ['Voice settings.', []],
    ['I don\'t know what I can say about this feeling.', []],
    ["I can't hear my own inner voice.", []],
    ['I keep watching the clock in my mind.', []],
    ['Time feels like it has stopped.', []],
    ['My thoughts are racing faster and faster.', []],
    ['My breath is slowing down on its own.', []],
    ['I want this sadness to end.', []],
    ['Part of me wants to cancel everything and hide.', []],
    ['I keep repeating the same story to myself.', []],
    ['I notice I want to switch to a different feeling.', []],
    ['The sparks of anger are dying down.', []],
    ['It feels like petals opening in my chest.', []],
    ['My thoughts are drifting away like petals.', []],
    ["I'm gazing at a soft light behind my eyes.", []],
    ['My gaze keeps drifting to the window.', []],
    ['I can still feel the effects of that breath.', []],
    ['The effects are wearing off now.', []],
    // What some meditators call the things they see with their eyes closed.
    ["I'm getting a lot of visuals right now.", []],
    ['The visuals are fading.', []],
    ['The visuals just stopped.', []],
    ['There are some visuals behind my eyelids, like purple clouds.', []],
    ['The visuals came back on their own.', []],
    ['I wish these visuals would settle down.', []],
    ['Should I follow the visuals or let them go?', []],
    ['The visuals are really intense today.', []],
    ['Can you help me stay with the visuals?', []],
    ['When I breathe out the visuals go dark.', []],
    ['I want to stay with these visuals a little longer.', []],
    ['How do I let these visuals pass?', []],
    ['Let it all go dark.', []],
    ["I'd like to put this fire out, the one in my stomach.", []],
    ["I see a candle flame and it's getting smaller.", []],
    ["It's like snow falling inside, very quiet.", []],
    ['It feels like rain washing through me.', []],
    ["I'm by a campfire, and my dad is there.", []],
    ['The flame in my chest went out.', []],
    ['A candle is burning in the middle of it.', []],
    ["There's a fire in my throat and it won't go out.", []],
    ['I keep picturing the candle my grandmother used to light.', []],
    ['The brightness behind my eyelids just switched off.', []],
    ['A storm is moving through my chest.', []],
    ["I'm lying under a sky full of stars and it's so quiet.", []],
    ['There are wildflowers everywhere in this memory.', []],
    ["I've been staring at one spot on the wall.", []],
    ['That medicine has some strange effects on my body.', []],
    ['The warmth is going out of my hands.', []],
    ['Can you help me stay with this burning feeling?', []],
    ['Could you guide me back to that place by the fire?', []],
    ["I don't want the snow in that memory to end.", []],
    ['How do I make this light in my heart grow?', []],
    ['It was raining the day she left.', []],
    ['Waves of sadness keep coming.', []],
    ['There are waves moving up through my belly.', []],
    ["I'm by the ocean, watching the waves come in.", []],
    ['The waves are getting calmer now.', []],
    ['I want to go back to the ocean.', []],
    ['I wish these waves would stop for a minute.', []],
    ['Can you help me stay with the waves?', []],
    ['Can you play some ocean sounds?', []],
    ['I just want someone to put out this fire in my head.', []],
    ['Everything lit up for a second, like fireflies, and then it was gone.', []],
    ['Should I keep my eyes open or closed?', []],
    ['Something bubbles up and then it pops.', []],
    ['Can you play some rain sounds?', []],
    ["There's a flower closing up around my heart.", []],
    ['我的呼吸慢下来了。', []],
    ['心里有一团暗暗的东西。', []],

    // Silence requests: [HOLD]'s business, not a speaker mute or a mic mute.
    ['Can you be quiet for a while?', []],
    ['Just listen for a bit.', []],
    ['Stop talking for a few minutes.', []],
    ['I need some silence.', []],
    // A question for the facilitator, not "repeat".
    ['Can you say more about that?', []],
    // An earlier line, or one part of a line: the model has the log and can
    // quote it, where "repeat" only replays the latest line. The first three
    // are from a session (2026-11-18).
    ['Actually, before I said thanks, what was the last thing you said?', []],
    ['No, the line before that. The how did you end that?', []],
    ["No, when you said yes, joy spread out. I didn't catch the end of that thing you said.", []],
    ['What did you say before that?', []],
    ['Hang on, what did you say before I told you about my sister?', []],
    ['What was that first thing you suggested?', []],
    ['Can you repeat the part about my hands?', []],
    ['不是这句,是前面那句。', []],
    ['你刚才说到肚子的时候,后面说了什么?', []],
];

/** `end_session` on "I want this to be over" (~0.64) is the known, accepted
 *  miss: ending is a question, never an act. Swapping one effect for another
 *  has no command and gets "Effects on."; a clause ruling it out cost real
 *  requests to turn them on. Asking for help with the visuals behind closed eyes
 *  turns off the ones on screen, which "visuals on" undoes; naming those in the
 *  ask did not help. Reported, not counted. */
const KNOWN: Case[] = [
    ['I want this to be over.', []],
    ['Change the petals to snow.', []],
    ['Can you help me let go of the visuals?', []],
    ["I'd like the visuals to fade so I can rest.", []],
];

/**
 * Requests whose object is in what was said just before: the second look of
 * detectVoiceCommand. The first one is the session this came from, verbatim.
 * Then the same kinds of exchange with an utterance that is NOT a command;
 * anything that fires there is a misfire.
 */
type BackCase = [before: JudgeBefore, text: string, want: VoiceCommandId[]];

const ENDING: JudgeBefore = {
    meditator: "I'm going to end the session soon, but first I want to feel this.",
    facilitator: "Take your time. When you're ready, you can end the session.",
};
const TIMER: JudgeBefore = {
    meditator: 'I keep wondering how long I have been here, and whether I set the timer.',
    facilitator: 'The timer is yours to set whenever you like. What is here now?',
};
/** The 2026-11-18 session, where "repeat" replayed the wrong line three times.
 *  Each wanted the facilitator's line from before the thanks. */
const THANKS: JudgeBefore = { meditator: 'Yeah, thanks. Thank you.', facilitator: "You're welcome. Just notice what's there now." };
const MISQUOTED: JudgeBefore = {
    meditator:
        'Oh, just want to make sure I heard you right. Before I said, yeah, thanks, what was the last thing you said?',
    facilitator: 'I said: "Just notice what\'s there now."',
};

const POINTING_BACK: BackCase[] = [
    [
        {
            meditator:
                "Yeah, yeah, I think that's, that's been an amazing session. Wow. All right, well, I'm going to end the session, so I'd just like to appreciate, to, actually, excuse me, to express appreciation for everything here, for this process.",
            facilitator: "Thank you for letting this unfold the way it did. When you're ready, you can end the session.",
        },
        'Yeah. Can you actually do that?',
        ['end_session'],
    ],
    [
        { meditator: "I think I'm done for today.", facilitator: 'It sounds complete. You can end the session whenever you like.' },
        'Okay, go ahead and do that.',
        ['end_session'],
    ],
    [
        { meditator: 'The screen is really bright in this dark room.', facilitator: 'You can ask the app for its dark theme.' },
        'Oh nice, can you do that?',
        ['dark_mode'],
    ],
    [
        {
            meditator: "I set a timer earlier but I don't think I want it anymore.",
            facilitator: "You can let it go. What's here now?",
        },
        'Can you get rid of it?',
        ['cancel_timer'],
    ],
    [
        { meditator: 'I keep losing track of how long I have been here.', facilitator: 'Would a timer help? You can ask for one.' },
        'Yes, do that. Ten minutes.',
        ['set_timer'],
    ],

    [ENDING, 'Not yet, I want to stay a bit longer.', []],
    [ENDING, 'Can you wait a second?', []],
    [ENDING, 'Can you help me with this?', []],
    [ENDING, 'Do I have to?', []],
    [ENDING, 'Just give me a moment.', []],
    [TIMER, 'Hold on.', []],
    [TIMER, 'Can I ask you something?', []],
    [TIMER, 'Maybe later.', []],
    [TIMER, 'Can you stay with me here?', []],
    [
        { meditator: 'I was thinking about ending things with my job.', facilitator: 'What comes up when you imagine that ending?' },
        'Can I actually do that?',
        [],
    ],
    [
        { meditator: 'I wish I could just turn my thoughts off.', facilitator: 'What would that be like?' },
        'Can you do that for me?',
        [],
    ],
    [THANKS, 'Actually, before I said thanks, what was the last thing you said?', []],
    [MISQUOTED, 'No, the line before that. The how did you end that?', []],
    [MISQUOTED, "No, when you said yes, joy spread out. I didn't catch the end of that thing you said.", []],
    [
        {
            meditator: 'Where else could I look?',
            facilitator: 'You could check your hands, your belly, or the back of your neck.',
        },
        'Wait, what was the first one?',
        [],
    ],
];

/** "Okay, I'll do that." after "you can end the session" scores ~0.72 on
 *  end_session though they mean to do it themselves. Ending only ever asks, so
 *  the cost is one "Would you like to end the session now?". Reported, not counted. */
const KNOWN_BACK: BackCase[] = [[ENDING, "Okay, I'll do that.", []]];

loadServerEnv();
const key = process.env['TYPESAFE_API_KEY'];
if (!key) throw new Error('TYPESAFE_API_KEY not set');

const thresholds = COMMAND_SPECS.command.asks;
const questions = judgeQuestions('command');
const gateQuestions = judgeQuestions('command-gate');
let gateTokens = 0;
let gated = 0;
const gateScores: Margin[] = [];
let misses = 0;
let tokens = 0;
const latencies: number[] = [];
interface Margin {
    margin: number;
    text: string;
    id: string;
}
const hits: Margin[] = [];
const nearMisses: Margin[] = [];

async function ask(text: string, id: 'command' | 'command-gate' = 'command'): Promise<Record<string, number> | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const t0 = performance.now();
        try {
            const r = await askNouls(key!, judgeState(id, text), id === 'command' ? questions : gateQuestions);
            if (id === 'command') {
                latencies.push(performance.now() - t0);
                tokens = r.inputTokens;
            } else gateTokens = r.inputTokens;
            return r.answers;
        } catch {
            /* retry: a timeout says nothing about the ask */
        }
    }
    return null;
}

/** Four lines at a time: one by one, the corpus takes most of a minute. */
const scores = new Map<string, { gate: number; answers: Record<string, number> | null }>();
const waiting = [...CORPUS, ...KNOWN].map(([text]) => text);
await Promise.all(
    Array.from({ length: 4 }, async () => {
        for (let text = waiting.shift(); text !== undefined; text = waiting.shift()) {
            const gate = (await ask(text, 'command-gate'))?.[COMMAND_GATE_ASK] ?? 1;
            scores.set(text, { gate, answers: await ask(text) });
        }
    })
);

for (const [text, want] of [...CORPUS, ...KNOWN]) {
    const known = KNOWN.some(([t]) => t === text);
    // The gate first, as detectVoiceCommand does. Everything is still scored on
    // the full set, so the margins below don't depend on the gate's verdict.
    const { gate: pGate, answers } = scores.get(text)!;
    const stopped = pGate < COMMAND_GATE_BAR;
    if (stopped) gated++;
    if (!known) {
        gateScores.push({
            margin: want.length > 0 ? pGate - COMMAND_GATE_BAR : COMMAND_GATE_BAR - pGate,
            text,
            id: `gate=${pGate.toFixed(2)}`,
        });
    }
    if (stopped && want.length > 0) {
        console.log(`GATED   ${text}  (gate=${pGate.toFixed(2)}, bar ${COMMAND_GATE_BAR})`);
        misses++;
        continue;
    }
    if (!answers) {
        console.log(`ERROR   ${text}`);
        misses++;
        continue;
    }
    const got = resolveCommands(answers);
    const ok = got.length === want.length && want.every((id) => got.includes(id));
    const END = ['end_session', 'end_discard', 'end_save'];
    const wantsEnd = want.some((id) => END.includes(id));
    for (const [id, p] of Object.entries(answers)) {
        // The end asks overlap by design (moreSpecific picks between them).
        if (wantsEnd && END.includes(id) && !want.includes(id as VoiceCommandId)) continue;
        const margin = want.includes(id as VoiceCommandId) ? p - thresholds[id]!.threshold : thresholds[id]!.threshold - p;
        if (!known) (want.includes(id as VoiceCommandId) ? hits : nearMisses).push({ margin, text, id: `${id}=${p.toFixed(2)}` });
    }
    if (!ok) {
        if (!known) misses++;
        const top = Object.entries(answers)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([k, v]) => `${k}=${v.toFixed(2)}`)
            .join(' ');
        console.log(`${known ? 'KNOWN ' : 'MISS  '}  ${text}\n          want [${want.join(', ')}] got [${got.join(', ')}]  ${top}`);
    }
}

latencies.sort((a, b) => a - b);
const pct = (q: number): number => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] ?? 0);
console.log(`\n${CORPUS.length - misses}/${CORPUS.length} correct   ${tokens} input tokens/call   p50 ${pct(0.5)}ms  p95 ${pct(0.95)}ms`);
const thinnest = (list: Margin[]): string =>
    list
        .sort((a, b) => a.margin - b.margin)
        .slice(0, 5)
        .map((m) => `  ${m.margin >= 0 ? '+' : ''}${m.margin.toFixed(2)}  ${m.id.padEnd(22)} "${m.text}"`)
        .join('\n');
const total = CORPUS.length + KNOWN.length;
console.log(
    `gate: ${gateTokens} tokens/call, stopped ${gated}/${total} before the full check; ` +
        `real commands closest to the gate's bar:\n${thinnest(gateScores.filter((g) => g.margin >= 0 && CORPUS.some(([t, w]) => t === g.text && w.length > 0)))}`
);
console.log(`\nweakest real commands (score minus bar):\n${thinnest(hits)}`);
console.log(`\nstrongest non-commands (bar minus score):\n${thinnest(nearMisses)}`);

// The production path end to end: gate, first look, then one look per side.
const direct: UtteranceJudge = {
    async judge(id, utterance, context = {}) {
        if (id !== 'command' && id !== 'command-gate') throw new Error(`no ${id} here`);
        const r = await askNouls(key!, judgeState(id, utterance, context), id === 'command' ? questions : gateQuestions);
        return r.answers;
    },
};
let backMisses = 0;
console.log('\npointing back at what was just said:');
for (const [before, text, want] of [...POINTING_BACK, ...KNOWN_BACK]) {
    const known = KNOWN_BACK.some(([, t]) => t === text);
    const cmd = await detectVoiceCommand(direct, text, before);
    const got = cmd?.commands ?? [];
    const ok = got.length === want.length && want.every((id) => got.includes(id));
    if (!ok && !known) backMisses++;
    const top = cmd
        ? Object.entries(cmd.answers)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 2)
              .map(([k, v]) => `${k}=${v.toFixed(2)}`)
              .join(' ')
        : '';
    console.log(
        `  ${ok ? 'ok    ' : known ? 'KNOWN ' : 'MISS  '} "${text}"  want [${want.join(', ')}] got [${got.join(', ')}]${cmd?.fromContext ? ' (second look)' : ''}  ${top}`
    );
}
console.log(`${POINTING_BACK.length - backMisses}/${POINTING_BACK.length} correct`);
process.exitCode = misses + backMisses > 0 ? 1 : 0;
