import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici';

import { isTurnHost, keepUpstreamsOpen } from '../src/upstream-connections.js';

/** Node's own fetch has to take the setting from the undici package, which is
 *  a separate copy of the one it bundles. */
describe('keepUpstreamsOpen', () => {
    const before = getGlobalDispatcher();
    let server: Server;
    let connections = 0;

    beforeEach(async () => {
        connections = 0;
        server = createServer((_req, res) => res.end('ok'));
        // No Keep-Alive hint from the server, which would outrank the setting.
        server.keepAliveTimeout = 0;
        server.on('connection', () => connections++);
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    });

    afterEach(async () => {
        await getGlobalDispatcher().close();
        setGlobalDispatcher(before);
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
    });

    async function twoCallsApart(idleMs: number, gapMs: number): Promise<number> {
        keepUpstreamsOpen(idleMs, () => true);
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
        await (await fetch(url, { method: 'POST', body: 'a' })).text();
        await new Promise((r) => setTimeout(r, gapMs));
        await (await fetch(url, { method: 'POST', body: 'b' })).text();
        return connections;
    }

    it('reuses a socket idle for less than the limit', async () => {
        expect(await twoCallsApart(30_000, 300)).toBe(1);
    });

    it('covers the providers a turn calls, and nothing that takes a payment or a sign-in', () => {
        for (const host of ['api.anthropic.com', 'eastus.tts.speech.microsoft.com', 'openrouter.ai', 'texttospeech.googleapis.com']) {
            expect(isTurnHost(host), host).toBe(true);
        }
        for (const host of ['api.stripe.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'openrouter.ai.evil.example']) {
            expect(isTurnHost(host), host).toBe(false);
        }
    });

    it('lets one idle for longer go', async () => {
        expect(await twoCallsApart(50, 1500)).toBe(2);
    });
});
