/**
 * The App Store relay (store-billing.ts createStoreRelay). The rule under
 * test: a transaction is finished only once aloud cloud has answered for it
 * for good (200 credited or already handled, 422 refused), and kept for
 * StoreKit to hand back on anything else, so a paid purchase can't be lost to
 * a dropped connection.
 */
import { describe, it, expect, vi } from 'vitest';
import {
    createStoreRelay,
    relayWithRetries,
    type RelayIo,
    type RelayOutcome,
    type StoreCreditResponse,
} from '../ui/src/store-billing.js';

const TX = { id: '2000000000000001', productId: 'clouds_40', jws: 'eyJ.signed.jws' };

function io(answer: RelayIo['post']) {
    return {
        post: answer,
        finish: vi.fn(async (_id: string) => undefined),
        setBalance: vi.fn((_credits: number) => undefined),
    } satisfies RelayIo;
}

const credited: StoreCreditResponse = { status: 'credited', productId: 'clouds_40', credits: 40, creditsRemaining: 52 };

describe('createStoreRelay', () => {
    it('finishes a credited transaction and passes on the balance', async () => {
        const fake = io(async () => ({ status: 200, body: credited }));
        const outcome = await createStoreRelay(fake)(TX);
        expect(outcome).toEqual({ kind: 'finished', response: credited });
        expect(fake.finish).toHaveBeenCalledWith(TX.id);
        expect(fake.setBalance).toHaveBeenCalledWith(52);
    });

    it('finishes one the server refused for good (422)', async () => {
        const fake = io(async () => ({ status: 422 }));
        expect(await createStoreRelay(fake)(TX)).toEqual({ kind: 'refused' });
        expect(fake.finish).toHaveBeenCalledTimes(1);
    });

    it('keeps it on a server error, when signed out, and when the network fails', async () => {
        for (const post of [
            async () => ({ status: 503 }),
            async () => ({ status: 500 }),
            async () => ({ status: 401 }),
            async (): Promise<never> => {
                throw new TypeError('Load failed');
            },
        ]) {
            const fake = io(post);
            expect(await createStoreRelay(fake)(TX)).toEqual({ kind: 'kept' });
            expect(fake.finish).not.toHaveBeenCalled();
        }
    });

    it('sends the signed transaction, and one relay per transaction at a time', async () => {
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        const post = vi.fn(async (jws: string) => {
            expect(jws).toBe(TX.jws);
            await gate;
            return { status: 200, body: credited };
        });
        const relay = createStoreRelay(io(post));
        const both = Promise.all([relay(TX), relay({ ...TX })]);
        release();
        const [a, b] = await both;
        expect(a).toEqual(b);
        expect(post).toHaveBeenCalledTimes(1);
        // Once settled, a later hand-back is relayed again (the server answers duplicate).
        await relay(TX);
        expect(post).toHaveBeenCalledTimes(2);
    });
});

describe('relayWithRetries', () => {
    const finished: RelayOutcome = { kind: 'finished', response: credited };

    it('asks once when the server answers, and never says it is waiting', async () => {
        const once = vi.fn(async () => finished);
        const sleep = vi.fn(async (_ms: number) => undefined);
        const onKept = vi.fn();
        expect(await relayWithRetries(once, TX, [10, 20], sleep, onKept)).toEqual(finished);
        expect(once).toHaveBeenCalledTimes(1);
        expect(sleep).not.toHaveBeenCalled();
        expect(onKept).not.toHaveBeenCalled();
    });

    it('says it is waiting once, then stops at the first answer', async () => {
        const answers: RelayOutcome[] = [{ kind: 'kept' }, { kind: 'kept' }, finished];
        const once = vi.fn(async () => answers.shift()!);
        const sleep = vi.fn(async (_ms: number) => undefined);
        const onKept = vi.fn();
        expect(await relayWithRetries(once, TX, [10, 20, 40], sleep, onKept)).toEqual(finished);
        expect(once).toHaveBeenCalledTimes(3);
        expect(sleep.mock.calls.map((c) => c[0])).toEqual([10, 20]);
        expect(onKept).toHaveBeenCalledTimes(1);
    });

    it('gives up as kept when the delays run out', async () => {
        const once = vi.fn(async (): Promise<RelayOutcome> => ({ kind: 'kept' }));
        expect(await relayWithRetries(once, TX, [10, 20], async () => undefined)).toEqual({ kind: 'kept' });
        expect(once).toHaveBeenCalledTimes(3);
    });
});
