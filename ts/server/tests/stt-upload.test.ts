/** How much audio POST /cloud/v1/stt will hold in memory, and for whom. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import {
    ACCOUNT_IN_FLIGHT_SAMPLES,
    ALL_ACCOUNTS,
    MAX_CLIP_SAMPLES,
    SERVER_IN_FLIGHT_SAMPLES,
    UNFUNDED_MAX_SECONDS,
} from '../src/routes/stt-upload.js';
import type { AuthResponse } from '../src/contract.js';

const RATE = 16_000;
const realFetch = globalThis.fetch;
let providerCalls = 0;
let gate: Promise<void> | null = null;

beforeEach(() => {
    providerCalls = 0;
    gate = null;
    globalThis.fetch = (async () => {
        providerCalls++;
        if (gate) await gate;
        return new Response(JSON.stringify({ text: 'hello' }), { status: 200 });
    }) as typeof fetch;
});
afterEach(() => {
    globalThis.fetch = realFetch;
});

async function setup(credits = '20') {
    const deps = buildDeps(
        loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', OPENAI_API_KEY: 'sk-test', ALOUD_FREE_SIGNUP_CREDITS: credits })
    );
    const app = createApp(deps);
    const res = await app.request('/cloud/v1/auth/dev', { method: 'POST' });
    const token = ((await res.json()) as AuthResponse).token;
    const accountId = (await deps.store.allAccounts())[0]!.id;
    const post = (body: ArrayBuffer | ReadableStream<Uint8Array>, init: { token?: string | null; headers?: Record<string, string> } = {}) =>
        app.request(
            new Request(`http://localhost/cloud/v1/stt?sample_rate=${RATE}&format=i16`, {
                method: 'POST',
                headers: {
                    ...(init.token === null ? {} : { authorization: `Bearer ${token}` }),
                    ...init.headers,
                },
                body,
                duplex: 'half',
            } as RequestInit)
        );
    return { deps, accountId, post };
}

const silence = (samples: number) => new Int16Array(samples).buffer;

/** A body with no Content-Length, counting how much of it was asked for. */
function streamed(bytes: number) {
    const sent = { bytes: 0 };
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            if (sent.bytes >= bytes) return controller.close();
            const chunk = new Uint8Array(Math.min(65_536, bytes - sent.bytes));
            sent.bytes += chunk.length;
            controller.enqueue(chunk);
        },
    });
    return { body, sent };
}

describe('POST /cloud/v1/stt: upload bounds', () => {
    it('reads nothing before sign-in, with or without a content-length', async () => {
        const { post } = await setup();
        const { body, sent } = streamed(4_000_000);
        const res = await post(body, { token: null, headers: { 'transfer-encoding': 'chunked' } });
        expect(res.status).toBe(401);
        expect(sent.bytes).toBeLessThanOrEqual(65_536); // the stream's own first pull
    });

    it('takes the longest clip and refuses a longer one, declared or streamed', async () => {
        const { deps, post } = await setup();
        expect((await post(silence(MAX_CLIP_SAMPLES))).status).toBe(200);

        const declared = streamed(MAX_CLIP_SAMPLES * 2 + 2);
        const refused = await post(declared.body, { headers: { 'content-length': String(MAX_CLIP_SAMPLES * 2 + 2) } });
        expect(refused.status).toBe(413);
        expect(declared.sent.bytes).toBeLessThanOrEqual(65_536);

        const { body, sent } = streamed(MAX_CLIP_SAMPLES * 20);
        expect((await post(body)).status).toBe(413);
        expect(sent.bytes).toBeLessThan(MAX_CLIP_SAMPLES * 2 + 3 * 65_536);
        expect(providerCalls).toBe(1);
        expect(deps.sttInFlight.openFor(ALL_ACCOUNTS)).toBe(0);
    });

    it('stops reading at a setup clip when the account has nothing to spend', async () => {
        const { post } = await setup('0');
        const { body, sent } = streamed(MAX_CLIP_SAMPLES * 2);
        const res = await post(body);
        expect(res.status).toBe(402);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('insufficient_credits');
        expect(sent.bytes).toBeLessThan(UNFUNDED_MAX_SECONDS * RATE * 2 + 3 * 65_536);
        expect(providerCalls).toBe(0);
    });

    it("bounds one account's audio in flight, and frees it once answered", async () => {
        const { deps, accountId, post } = await setup();
        let open!: () => void;
        gate = new Promise<void>((r) => (open = r));
        const held = [post(silence(MAX_CLIP_SAMPLES)), post(silence(MAX_CLIP_SAMPLES))];
        await vi.waitFor(() => expect(providerCalls).toBe(2));
        expect(deps.sttInFlight.openFor(accountId)).toBe(ACCOUNT_IN_FLIGHT_SAMPLES);
        // 502: the status a client's final pass is sent again on.
        expect((await post(silence(RATE))).status).toBe(502);
        open();
        expect((await Promise.all(held)).map((r) => r.status)).toEqual([200, 200]);
        expect(deps.sttInFlight.openFor(accountId)).toBe(0);
        expect((await post(silence(RATE))).status).toBe(200);
    });

    it("bounds everyone's together, and frees it when the provider fails", async () => {
        const { deps, post } = await setup();
        const others = deps.sttInFlight.tryAdd(ALL_ACCOUNTS, SERVER_IN_FLIGHT_SAMPLES - RATE, SERVER_IN_FLIGHT_SAMPLES)!;
        expect((await post(silence(RATE + 1))).status).toBe(502);
        expect(providerCalls).toBe(0);
        others();
        globalThis.fetch = (async () => new Response('boom', { status: 500 })) as typeof fetch;
        expect((await post(silence(RATE))).status).toBe(502);
        expect(deps.sttInFlight.openFor(ALL_ACCOUNTS)).toBe(0);
    });
});
