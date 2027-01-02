import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// How views/session.ts wires the crisis card (the decision is core
// crisis-card.ts, the card itself ui/src/crisis-card.ts). Pinned on the source,
// as closing-word-wiring.test.ts is: mounting the session view takes a harness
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

describe('the crisis card in the session view', () => {
    const session = withoutComments(readFileSync(join(UI_SRC, 'views', 'session.ts'), 'utf8'));

    it('asks through the judge the session already has, on aloud cloud or not', () => {
        expect(session).toMatch(/const crisisJudge = \(\)[^\n]*=> classifierOptions\.judge \?\?/);
        // The judge a session already uses is the one asked: the own TypeSafe key's
        // or the opt-in's (attachJudge), never a new CloudJudge off aloud cloud.
        expect(session).toMatch(/const hostedCrisisJudge =\s*judgeAccess === 'hosted' && !classifierOptions\.judge \?/);
        expect(session.match(/new CloudJudge\(\)/g)).toHaveLength(3);
    });

    it('asks nothing of a session with no judge', () => {
        expect(session).toMatch(/\(text\) => crisisJudge\(\) !== undefined &&/);
        const watch = body(session, /function watchForCrisis\(/);
        expect(watch).toMatch(/if \(!judge \|\|/);
    });

    it('asks during the pause on every model, not only the ones the trouble check runs for', () => {
        expect(session).toMatch(/\n\s*crisisPrefetch\.note\(event\.text, settled\);/);
        expect(session).not.toMatch(/troubleOnTurns[^\n]*crisisPrefetch/);
    });

    it('takes every final utterance, before commands and the silence routes', () => {
        const at = session.indexOf('watchForCrisis(text);');
        expect(at).toBeGreaterThan(session.indexOf('troublePrefetch.takeAsk(text)'));
        expect(at).toBeLessThan(session.indexOf('detectVoiceCommand(cloudJudge, text'));
        // The loop's own: a prepared reply asks the route too, and is above it.
        expect(at).toBeLessThan(session.indexOf('routeUtterance({', session.indexOf('async function listenLoop(')));
    });

    it('can only raise the card: nothing goes into the log, a note or the turn', () => {
        const watch = body(session, /function watchForCrisis\(/);
        expect(watch).toContain('crisisFlag.confirm(judge, text, answers, earlier');
        expect(watch).toContain('raiseCrisisCard(');
        expect(watch).toContain('countCrisisCard()');
        expect(watch).not.toMatch(/session\.|troubleAsked|STEPPING_OUT|appendSystemNote|respondTo|await /);
    });

    it('asks first about the words alone, as the trouble check does', () => {
        const watch = body(session, /function watchForCrisis\(/);
        expect(watch).toContain("const ask = (): Promise<JudgeAnswers> => judge.judge('trouble', text);");
        expect(session).toMatch(/\(text\) => crisisJudge\(\)!\.judge\('trouble', text\),/);
    });

    it('reads the second look\'s context off the log as it stands, before the words go in, and writes nothing', () => {
        const watch = body(session, /function watchForCrisis\(/);
        expect(watch.indexOf('const earlier = crisisContextNow();')).toBeGreaterThan(-1);
        expect(watch.indexOf('const earlier = crisisContextNow();')).toBeLessThan(watch.indexOf('void ('));
        const at = session.indexOf('const crisisContextNow = ');
        const context = session.slice(at, session.indexOf('});', at));
        expect(context).toContain('crisisCardContext(session.state?.exchanges ?? []');
        expect(context).not.toMatch(/addUserMessage|appendSystemNote|appendNoteAfter|logUtterance/);
    });

    it("shows the judge both sides whoever runs it, and the second look a hold's words", () => {
        const at = session.indexOf('const crisisContextNow = ');
        const context = session.slice(at, session.indexOf('});', at));
        expect(context).not.toContain('judgeAccess');
        expect(session).toContain('const saidBefore = (): JudgeBefore => saidJustBefore(session.state?.exchanges ?? []);');
        expect(context).toContain('heldSilence: silenceMode ? silenceBuffer : []');
    });

    it('leaves the reply path alone', () => {
        const respond = body(session, /async function respondTo\(/);
        expect(respond).not.toMatch(/crisis/i);
        const silence = body(session, /async function handleSilenceUtterance\(/);
        expect(silence).not.toMatch(/crisis/i);
    });

    it('shares the trouble check\'s judge calls', () => {
        expect(body(session, /function attachJudge\(/)).toContain('classifierOptions.judge = new SharedTroubleAsks(judge)');
    });

    it('carries a card up at the end to the next page, before anything awaits', () => {
        const end = body(session, /async function endSession\(/);
        const park = end.indexOf('parkCrisisCard()');
        expect(park).toBeGreaterThan(end.indexOf('torn = true'));
        expect(park).toBeLessThan(end.indexOf('await'));
    });

    it('clears a card left from the last session as a new one mounts', () => {
        const mount = body(session, /export async function mountSessionView\(/);
        expect(mount.indexOf('dismissCrisisCard()')).toBeGreaterThan(mount.indexOf('root.innerHTML = renderSessionHTML()'));
        expect(mount.indexOf('dismissCrisisCard()')).toBeLessThan(mount.indexOf('await'));
    });

    it('has a slot above the input row', () => {
        const html = body(session, /function renderSessionHTML\(/);
        expect(html.indexOf('id="crisis-card-slot"')).toBeGreaterThan(html.indexOf('class="input-area"'));
        expect(html.indexOf('id="crisis-card-slot"')).toBeLessThan(html.indexOf('class="input-row"'));
    });
});
