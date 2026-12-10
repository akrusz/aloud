/**
 * The App Store relay (store-billing.ts createStoreRelay). The rule under
 * test: a transaction is finished only once aloud cloud has answered for it
 * for good (200 credited or already handled, 422 refused), and kept for
 * StoreKit to hand back on anything else, so a paid purchase can't be lost to
 * a dropped connection.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStoreRelay, type RelayIo, type StoreCreditResponse } from '../ui/src/store-billing.js';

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
