import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { judgeRoutes } from '../src/routes/judge.js';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { DailyCap } from '../src/quota/freetier.js';
import type { AuthResponse, JudgeResponse } from '../src/contract.js';
import { CRISIS_CARD_SPEC, SETUP_GATE_ASK, SETUP_SPECS, VOICE_COMMAND_IDS } from '@aloud/core/facilitation';

// Stub TypeSafe so the route never hits the network; records what was asked.
let calls: Array<{ auth: string | null; body: any }> = [];
let reply: (body: any) => Response;
const realFetch = globalThis.fetch;

beforeEach(() => {
    calls = [];
    // Answers every question asked, so one stub serves all three classifiers.
    reply = (body) =>
        new Response(
            JSON.stringify({
                model: 'jev-1.13.0',
                answers: Object.fromEntries(Object.keys(body.questions).map((k) => [k, { type: 'noul', noul: 0.93 }])),
                usage: { input_tokens: 400, output_tokens: 12 },
            }),
            { status: 200 }
        );
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes('api.typesafe.ai')) {
            const body = JSON.parse(String(init?.body));
            calls.push({ auth: new Headers(init?.headers).get('authorization'), body });
            return reply(body);
        }
        return realFetch(url, init);
    }) as typeof fetch;
});

afterAll(() => {
    globalThis.fetch = realFetch;
});

function app(env: Record<string, string> = { TYPESAFE_API_KEY: 'ts-test' }) {
    const store = new MemoryCreditsStore();
    const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', ...env });
    return { a: createApp(buildDeps(config, { store })), store };
}

async function devToken(a: ReturnType<typeof createApp>): Promise<string> {
    const res = await a.request('/cloud/v1/auth/dev', { method: 'POST' });
    return ((await res.json()) as AuthResponse).token;
}

function post(a: ReturnType<typeof createApp>, token: string | null, body: unknown) {
    return a.request('/cloud/v1/judge', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
    });
}

/** Email signups start with no credits, so both daily caps bind them. */
function capsApp(caps: { account?: number; global?: number } = {}, env: Record<string, string> = {}) {
    const config = loadConfig({ OPENAI_API_KEY: 'sk-test', TYPESAFE_API_KEY: 'ts-test', ...env });
    const deps = buildDeps(config, { store: new MemoryCreditsStore() });
    if (caps.account != null) deps.judgeDailyCap = new DailyCap(caps.account);
    if (caps.global != null) deps.judgeGlobalCap = new DailyCap(caps.global);
    const a = createApp(deps);
    const signup = async (email: string) => {
        const res = await a.request('/cloud/v1/auth/email/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email, password: 'hunter2hunter2' }),
        });
        return (await res.json()) as AuthResponse;
    };
    const valid = (who: AuthResponse) => post(a, who.token, { classifier: 'resume', text: 'hi' });
    return { a, deps, signup, valid };
}

describe('POST /cloud/v1/judge', () => {
    it('asks the named classifier as a noul over the utterance and returns P(yes)', async () => {
        const { a } = app();
        const res = await post(a, await devToken(a), { classifier: 'resume', text: "  Okay, I'm back.  " });
        expect(res.status).toBe(200);
        const data = (await res.json()) as JudgeResponse;
        expect(data.answers).toEqual({ addressed: 0.93, done: 0.93 });
        expect(data.model).toBe('jev-1.13.0');

        expect(calls).toHaveLength(1);
        expect(calls[0]!.auth).toBe('Bearer ts-test');
        expect(calls[0]!.body.model).toBe('jev-latest');
        expect(calls[0]!.body.state.utterance).toBe("Okay, I'm back.");
        expect(calls[0]!.body.state).not.toHaveProperty('earlier_in_this_silence');
        expect(calls[0]!.body.questions.done.type).toBe('noul');
        expect(calls[0]!.body.questions.done.criteria.true.examples).toContain("Let's keep going.");
    });

    it('passes earlier utterances for resume only, clamped to the most recent', async () => {
        const { a } = app();
        const token = await devToken(a);
        const earlier = ['one', 2, 'two', 'three', 'four', 'five', 'six', 'seven'];
        await post(a, token, { classifier: 'resume', text: 'Alright.', earlier });
        expect(calls[0]!.body.state.earlier_in_this_silence).toEqual(['two', 'three', 'four', 'five', 'six', 'seven']);
        await post(a, token, { classifier: 'hold-confirm', text: 'Yes.', earlier });
        expect(calls[1]!.body.state).not.toHaveProperty('earlier_in_this_silence');
    });

    it("answers the crisis card's second look with the session's last lines, clamped", async () => {
        const { a } = app();
        const token = await devToken(a);
        const earlier = ['facilitator: one', 7, 'meditator: two', 'facilitator: three', 'meditator: four', 'facilitator: five', 'meditator: six', 'facilitator: seven'];
        const res = await post(a, token, { classifier: 'crisis-card', text: 'I wanted to die too.', earlier });
        expect(res.status).toBe(200);
        expect(((await res.json()) as JudgeResponse).answers).toEqual({ danger: 0.93 });
        expect(calls[0]!.body.questions).toEqual({ danger: CRISIS_CARD_SPEC.asks['danger']!.question });
        expect(calls[0]!.body.state).toEqual({
            situation: CRISIS_CARD_SPEC.situation,
            earlier_in_this_session: earlier.filter((e) => typeof e === 'string').slice(-6),
            utterance: 'I wanted to die too.',
        });
        // The trouble check it follows reads the words alone, whatever is sent.
        await post(a, token, { classifier: 'trouble', text: 'I wanted to die too.', earlier });
        expect(calls[1]!.body.state).not.toHaveProperty('earlier_in_this_session');
        expect(calls[1]!.body.state).not.toHaveProperty('earlier_in_this_silence');
    });

    it('shows the command check what was said just before, and no other judge', async () => {
        const { a } = app();
        const token = await devToken(a);
        const before = { facilitator: "When you're ready, you can end the session.", meditator: 7, other: 'x' };
        await post(a, token, { classifier: 'command', text: 'Can you actually do that?', before });
        expect(calls[0]!.body.state.said_just_before).toEqual({ facilitator: before.facilitator });
        expect(calls[0]!.body.state.situation).toContain('nothing in it is a command');
        await post(a, token, { classifier: 'command', text: 'Can you slow down?' });
        expect(calls[1]!.body.state).not.toHaveProperty('said_just_before');
        await post(a, token, { classifier: 'end-confirm', text: 'Yes.', before });
        expect(calls[2]!.body.state).not.toHaveProperty('said_just_before');
    });

    it('answers the voice-command set as one request, one ask per command', async () => {
        const { a } = app();
        const res = await post(a, await devToken(a), { classifier: 'command', text: 'Set a timer for ten minutes.' });
        expect(res.status).toBe(200);
        expect(Object.keys(((await res.json()) as JudgeResponse).answers).sort()).toEqual(
            [...VOICE_COMMAND_IDS].sort()
        );
        expect(calls).toHaveLength(1);
        expect((await post(a, await devToken(a), { classifier: 'end-confirm', text: 'Yes.' })).status).toBe(200);
    });

    it("sends a command's score under our own bar as 0, for an app that holds the old one", async () => {
        const { a } = app();
        const token = await devToken(a);
        const scored = async (classifier: string, noul: number): Promise<Record<string, number>> => {
            reply = (body) =>
                new Response(
                    JSON.stringify({
                        model: 'jev-1.13.0',
                        answers: Object.fromEntries(Object.keys(body.questions).map((k) => [k, { type: 'noul', noul }])),
                        usage: { input_tokens: 400, output_tokens: 12 },
                    }),
                    { status: 200 }
                );
            const res = await post(a, token, { classifier, text: 'Just listen for a bit.' });
            return ((await res.json()) as JudgeResponse).answers;
        };
        expect((await scored('command', 0.55))['embers_off']).toBe(0);
        expect((await scored('command', 0.7))['embers_off']).toBe(0.7);
        // Every other judge's score goes out as it came.
        expect(await scored('command-gate', 0.1)).toEqual({ is_command: 0.1 });
    });

    it('records usage at provider cost without charging credits', async () => {
        const { a, store } = app();
        await post(a, await devToken(a), { classifier: 'hold-confirm', text: 'Yes, please.', sessionId: 's1' });
        const events = await store.allUsage();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ kind: 'llm', provider: 'typesafe', sessionId: 's1', tokensIn: 400, credits: 0 });
        expect(events[0]!.providerCostUsd).toBeCloseTo(400 * 42e-9, 12);
    });

    it("answers the setup screen's ids and records them as setup, with no session", async () => {
        const { a, store } = app();
        const token = await devToken(a);
        const gate = await post(a, token, { classifier: 'setup-gate', text: 'Make it more spacious.', sessionId: 'stale' });
        expect(gate.status).toBe(200);
        expect(Object.keys(((await gate.json()) as JudgeResponse).answers)).toEqual([SETUP_GATE_ASK]);
        const full = await post(a, token, { classifier: 'setup-command', text: 'Make it more spacious.' });
        expect(Object.keys(((await full.json()) as JudgeResponse).answers).sort()).toEqual(
            Object.keys(SETUP_SPECS['setup-command'].asks).sort()
        );
        expect(calls[1]!.body.state.situation).toBe(SETUP_SPECS['setup-command'].situation);
        await post(a, token, { classifier: 'command', text: 'Slow down.', sessionId: 's1' });

        const events = await store.allUsage();
        expect(events.map((e) => [e.purpose, e.sessionId])).toEqual([
            ['setup', null],
            ['setup', null],
            ['utility', 's1'],
        ]);
    });

    it('requires auth', async () => {
        const { a } = app();
        expect((await post(a, null, { classifier: 'resume', text: 'hi' })).status).toBe(401);
        expect(calls).toHaveLength(0);
    });

    it('rejects an unknown classifier or empty text without calling upstream', async () => {
        const { a } = app();
        const token = await devToken(a);
        expect((await post(a, token, { classifier: 'anything', text: 'hi' })).status).toBe(400);
        expect((await post(a, token, { classifier: 'resume', text: '   ' })).status).toBe(400);
        expect(calls).toHaveLength(0);
    });

    it('is a provider error when no key is configured, so clients fall back', async () => {
        const { a } = app({});
        const res = await post(a, await devToken(a), { classifier: 'resume', text: 'hi' });
        expect(res.status).toBe(502);
        expect(calls).toHaveLength(0);
    });

    it('is a provider error on an upstream failure or a malformed answer', async () => {
        const { a } = app();
        const token = await devToken(a);
        reply = () => new Response('overloaded', { status: 529 });
        expect((await post(a, token, { classifier: 'resume', text: 'hi' })).status).toBe(502);
        // One of resume's two asks missing: a partial answer is a failure, not a no.
        reply = () => new Response(JSON.stringify({ answers: { done: { type: 'noul', noul: 0.9 } } }), { status: 200 });
        expect((await post(a, token, { classifier: 'resume', text: 'hi' })).status).toBe(502);
    });

    it('has its own rate budget: exhausting it leaves LLM turns alone, and vice versa', async () => {
        const { a } = app();
        const token = await devToken(a);
        let last = 200;
        for (let i = 0; i < 95 && last === 200; i++) last = (await post(a, token, { classifier: 'resume', text: 'hi' })).status;
        expect(last).toBe(429);
        const llm = await a.request('/cloud/v1/llm/complete', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({}),
        });
        // Refused for its empty body, not for rate: the shared guard is untouched.
        expect(llm.status).toBe(400);
    });

    it('cuts an account with no credits off at the daily cap, and lets one with a balance through', async () => {
        const store = new MemoryCreditsStore();
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', TYPESAFE_API_KEY: 'ts-test' });
        const deps = buildDeps(config, { store });
        deps.judgeDailyCap = new DailyCap(1);
        const a = createApp(deps);
        const token = await devToken(a);
        const me = (await (await a.request('/cloud/v1/me', { headers: { authorization: `Bearer ${token}` } })).json()) as {
            id: string;
        };
        const balance = await deps.ledger.balance(me.id);
        if (balance > 0) await deps.ledger.debit(me.id, balance, 'test:drain');

        expect((await post(a, token, { classifier: 'resume', text: 'hi' })).status).toBe(200);
        expect((await post(a, token, { classifier: 'resume', text: 'hi' })).status).toBe(429);
        await deps.ledger.grant(me.id, 5, 'test:topup');
        expect((await post(a, token, { classifier: 'resume', text: 'hi' })).status).toBe(200);
    });

    it('cuts accounts with no credits off at the all-accounts ceiling, whichever account spent it', async () => {
        // The per-account cap bounds nothing alone: an email signup is free to
        // repeat, and each new account starts a fresh day.
        const store = new MemoryCreditsStore();
        const config = loadConfig({
            OPENAI_API_KEY: 'sk-test',
            TYPESAFE_API_KEY: 'ts-test',
            ALOUD_JUDGE_CALLS_PER_DAY: '2',
        });
        const deps = buildDeps(config, { store });
        const a = createApp(deps);
        const signup = async (email: string) => {
            const res = await a.request('/cloud/v1/auth/email/signup', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email, password: 'hunter2hunter2' }),
            });
            return (await res.json()) as AuthResponse;
        };
        const one = await signup('one@example.com');
        const two = await signup('two@example.com');
        const three = await signup('three@example.com');

        expect((await post(a, one.token, { classifier: 'resume', text: 'hi' })).status).toBe(200);
        expect((await post(a, two.token, { classifier: 'resume', text: 'hi' })).status).toBe(200);
        // A third account, its own cap untouched, is still refused.
        expect((await post(a, three.token, { classifier: 'resume', text: 'hi' })).status).toBe(429);
        // An account with credits is never cut off by either cap.
        await deps.ledger.grant(three.account.id, 5, 'test:topup');
        expect((await post(a, three.token, { classifier: 'resume', text: 'hi' })).status).toBe(200);
    });

    it('counts a call that goes ahead once on each cap', async () => {
        const { deps, signup, valid } = capsApp({ account: 2, global: 2 });
        const one = await signup('one@example.com');
        const two = await signup('two@example.com');
        const three = await signup('three@example.com');
        expect((await valid(one)).status).toBe(200);
        expect(deps.judgeDailyCap.fits(one.account.id, 1)).toBe(true);
        expect(deps.judgeDailyCap.fits(one.account.id, 2)).toBe(false);
        // The pool of two had one left.
        expect((await valid(two)).status).toBe(200);
        expect((await valid(three)).status).toBe(429);
    });

    it('counts a call that fails upstream like one that is answered', async () => {
        const { deps, signup, valid } = capsApp({ account: 1 });
        const one = await signup('one@example.com');
        reply = () => new Response('overloaded', { status: 529 });
        expect((await valid(one)).status).toBe(502);
        expect(deps.judgeDailyCap.fits(one.account.id)).toBe(false);
    });

    it('spends neither cap on a malformed call', async () => {
        const { a, deps, signup, valid } = capsApp({ account: 1, global: 1 });
        const one = await signup('one@example.com');
        const two = await signup('two@example.com');
        for (const body of [
            { classifier: 'anything', text: 'hi' },
            { classifier: 'resume', text: '   ' },
            { classifier: 'resume', text: 'x'.repeat(2001) },
            {},
        ]) {
            expect((await post(a, one.token, body)).status).toBe(400);
        }
        expect(deps.judgeDailyCap.fits(one.account.id)).toBe(true);
        // The pool's one call is still there for another account.
        expect((await valid(two)).status).toBe(200);
        expect(calls).toHaveLength(1);
    });

    it("spends nothing from the pool on a call refused by the account's cap, nor from the account on one the pool refuses", async () => {
        const { deps, signup, valid } = capsApp({ account: 1, global: 2 });
        const one = await signup('one@example.com');
        const two = await signup('two@example.com');
        const three = await signup('three@example.com');
        expect((await valid(one)).status).toBe(200);
        expect((await valid(one)).status).toBe(429);
        expect((await valid(two)).status).toBe(200);
        expect((await valid(three)).status).toBe(429);
        expect(deps.judgeDailyCap.fits(three.account.id)).toBe(true);
    });

    it("lets a fresh account's first call through after another sent a day's worth of malformed ones", async () => {
        // If ten bogus calls used up a pool of ten, one free account could switch
        // the judge off for every account with no credits, at no provider cost.
        const { a, signup } = capsApp({}, { ALOUD_JUDGE_CALLS_PER_DAY: '10' });
        const one = await signup('one@example.com');
        for (let i = 0; i < 10; i++) {
            expect((await post(a, one.token, { classifier: 'bogus', text: 'hi' })).status).toBe(400);
        }
        expect(calls).toHaveLength(0);
        const two = await signup('two@example.com');
        expect((await post(a, two.token, { classifier: 'command', text: 'Slow down.' })).status).toBe(200);
    });

    it('records one content-free judge_error a minute, with a count of the rest', async () => {
        const { a, store } = app();
        const token = await devToken(a);
        reply = () => new Response('you said: my secret utterance', { status: 529 });
        for (let i = 0; i < 4; i++) await post(a, token, { classifier: 'command', text: 'my secret utterance' });
        const rows = (await store.incidentsSince(0)).filter((r) => r.kind === 'judge_error');
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ provider: 'typesafe', model: 'command', detail: 'http_529' });
        expect(JSON.stringify(rows)).not.toContain('secret');
    });

    it('carries the suppressed count into the next window', async () => {
        const store = new MemoryCreditsStore();
        const deps = buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', TYPESAFE_API_KEY: 'ts-test' }), { store });
        const token = await devToken(createApp(deps));
        let clock = 1_000_000;
        const routes = new Hono().route('/j', judgeRoutes(deps, () => clock));
        const fail = () =>
            routes.request('/j', {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
                body: JSON.stringify({ classifier: 'resume', text: 'hi' }),
            });
        reply = () => new Response('', { status: 429 });
        await fail();
        await fail();
        await fail();
        clock += 61_000;
        await fail();
        const details = (await store.incidentsSince(0)).filter((r) => r.kind === 'judge_error').map((r) => r.detail);
        expect(details.sort()).toEqual(['http_429', 'http_429 (+2 more since the last row)']);
    });

    it("logs a session call's latency in production only, and a failure everywhere", async () => {
        const lines: string[] = [];
        const spies = (['log', 'warn'] as const).map((m) =>
            vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')))
        );
        const named = (msg: string) =>
            lines.flatMap((l) => {
                try {
                    const line = JSON.parse(l) as { msg?: string };
                    return line.msg === msg ? [line] : [];
                } catch {
                    return [];
                }
            });
        const ok = reply;
        try {
            for (const strict of [false, true]) {
                lines.length = 0;
                reply = ok;
                const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', TYPESAFE_API_KEY: 'ts-test' });
                config.strict = strict;
                const a = createApp(buildDeps(config, { store: new MemoryCreditsStore() }));
                const token = await devToken(a);
                await post(a, token, { classifier: 'resume', text: 'hi', sessionId: 's1' });
                await post(a, token, { classifier: 'setup-gate', text: 'hi' });
                expect(named('judge')).toHaveLength(strict ? 1 : 0);
                if (strict) expect(named('judge')[0]).toMatchObject({ classifier: 'resume', model: 'jev-1.13.0' });
                reply = () => new Response('', { status: 529 });
                await post(a, token, { classifier: 'resume', text: 'hi' });
                expect(named('judge failed')).toHaveLength(1);
            }
        } finally {
            spies.forEach((s) => s.mockRestore());
        }
    });

    it("counts each answer's scores and each failure, with no words, account or session", async () => {
        const store = new MemoryCreditsStore();
        const deps = buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', TYPESAFE_API_KEY: 'ts-test' }), { store });
        const a = createApp(deps);
        const auth = (await (await a.request('/cloud/v1/auth/dev', { method: 'POST' })).json()) as AuthResponse;
        reply = (body) =>
            new Response(
                JSON.stringify({
                    model: 'jev-1.13.0',
                    answers: Object.fromEntries(Object.keys(body.questions).map((k) => [k, { type: 'noul', noul: k === 'danger' ? 0.41 : 0.02 }])),
                }),
                { status: 200 }
            );
        await post(a, auth.token, { classifier: 'trouble', text: 'my secret utterance', sessionId: 'sess-secret' });
        reply = () => new Response('you said: my secret utterance', { status: 529 });
        await post(a, auth.token, { classifier: 'trouble', text: 'my secret utterance', sessionId: 'sess-secret' });
        await deps.judgeCounts.flush();

        const { scores, calls: rows } = await store.judgeCountsSince(0);
        expect(scores.map((r) => [r.classifier, r.ask, r.score, r.n]).sort()).toEqual([
            ['trouble', 'danger', 41, 1],
            ['trouble', 'frightened', 2, 1],
        ]);
        expect(rows.map((r) => [r.classifier, r.outcome, r.n]).sort()).toEqual([
            ['trouble', 'answered', 1],
            ['trouble', 'failed', 1],
        ]);
        expect(JSON.stringify({ scores, rows })).not.toMatch(new RegExp(`secret|${auth.account.id}`));
    });

    it('answers without waiting on the count write, which a broken store cannot reach', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const store = new MemoryCreditsStore();
            const add = vi.spyOn(store, 'addJudgeCounts').mockRejectedValue(new Error('disk full'));
            const deps = buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', TYPESAFE_API_KEY: 'ts-test' }), { store });
            const a = createApp(deps);
            const res = await post(a, await devToken(a), { classifier: 'resume', text: 'hi' });
            expect(res.status).toBe(200);
            expect(add).not.toHaveBeenCalled();
            await expect(deps.judgeCounts.flush()).resolves.toBeUndefined();
            expect(add).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });

    it('advertises itself on /health only when configured', async () => {
        expect(((await (await app().a.request('/health')).json()) as { judge: boolean }).judge).toBe(true);
        expect(((await (await app({}).a.request('/health')).json()) as { judge: boolean }).judge).toBe(false);
    });
});
