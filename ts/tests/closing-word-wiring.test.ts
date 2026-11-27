import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// How views/session.ts wires the closing word (ui/src/closing-word.ts has the
// yes itself, tested in closing-word-flow.test.ts). Pinned on the source, as
// session-answer-window.test.ts is: mounting the session view takes a harness
// these tests don't have. The whole loop by voice is in
// scripts/voice-loop-check.mjs.

const UI_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'src');

function withoutComments(code: string): string {
    return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function body(code: string, signature: RegExp): string {
    const at = code.search(signature);
    expect(at, String(signature)).toBeGreaterThanOrEqual(0);
    const open = code.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < code.length; i++) {
        if (code[i] === '{') depth++;
        else if (code[i] === '}' && --depth === 0) return code.slice(open, i + 1);
    }
    throw new Error('unbalanced');
}

describe('the closing word in the session view', () => {
    const session = withoutComments(readFileSync(join(UI_SRC, 'views', 'session.ts'), 'utf8'));

    it('is asked for as the end question is logged, before it is spoken', () => {
        expect(session).toMatch(/onLogged: prefetchClosingWord,\s*after: \(\) => \{\s*endAskedAt = /);
        const line = body(session, /async function respondWithFacilitatorLine\(/);
        const logged = line.indexOf('onLogged?.()');
        expect(logged).toBeGreaterThan(line.indexOf('session.addCommandAnswer('));
        expect(logged).toBeLessThan(line.indexOf('tts.speak('));
    });

    it('is not asked for with the voice off', () => {
        expect(body(session, /function prefetchClosingWord\(\)/)).toMatch(/if \(!ttsEnabled \|\| torn\) return;/);
    });

    it('is dropped by any answer but a yes, by another line, and by the end', () => {
        const confirm = body(session, /async function handleEndConfirm\(/);
        expect(confirm).toMatch(/await endAfterYes\(heardAt\);\s*return true;\s*\}\s*dropClosingWord\(\);/);
        expect(body(session, /function ttsPlaybackStarted\(/)).toMatch(/dropClosingWord\(\)/);
        expect(body(session, /async function endSession\(/)).toMatch(/dropClosingWord\(\)/);
    });

    it('keeps the polls and barge-in quiet between the yes and the end', () => {
        for (const poll of [/const checkInTimer[^=]*=/, /const timerPoll = setInterval\(/, /const idleQuitTimer = setInterval\(/]) {
            const start = session.search(poll);
            expect(session.slice(start, start + 400)).toMatch(/if \(torn \|\| busy[^)]*closingByVoice\) return;/);
        }
        expect(body(session, /function wireWhisperBargeIn\(\)/)).toMatch(/closingByVoice/);
        expect(session).toMatch(/standDown: \(\) => closingByVoice/);
    });

    it('lets the End button close at once after a yes, with no dialog', () => {
        expect(session).toMatch(
            /if \(closingByVoice\) \{\s*void endSession\(undefined, endConfirmSkipSave\);\s*return;\s*\}\s*showEndConfirm\(/
        );
    });
});
