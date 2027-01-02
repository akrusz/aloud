/**
 * Takes a per-utterance check off the critical path. The recognizer knows the
 * words a few seconds before the turn is submitted (it waits out a pause first),
 * so the question can be asked during that wait and the answer be ready at
 * submit.
 *
 * It only ever makes an answer EARLY. Nothing acts on a prefetched answer until
 * the final transcript arrives and matches the text that was asked about; a
 * final that differs is asked fresh, exactly as without this. (`answered` is
 * only for skipping other early work.)
 *
 * Debounced, because browser recognizers emit a partial per word and only the
 * one that stops changing is worth a request. An engine whose partials are
 * whole passes at a pause says so (`note`'s `settled`) and is asked at once.
 */
export class UtterancePrefetch<T> {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private pending: { key: string; result: Promise<T>; answer?: T; startedAt: number; abort: AbortController } | null = null;

    constructor(
        /** `signal` aborts when the words moved on and the answer is no longer
         *  wanted. Someone who pauses three times mid-sentence starts three
         *  asks, and on a local model each one left running is in the queue
         *  ahead of the reply. */
        private readonly ask: (text: string, signal: AbortSignal) => Promise<T>,
        /** A partial must sit unchanged this long before it's worth asking about. */
        private readonly settleMs = 350,
        private readonly worthAsking: (text: string) => boolean = () => true
    ) {}

    /** Case, edge whitespace and trailing punctuation differ between a partial
     *  and its final without the words differing. */
    private static keyOf(text: string): string {
        return text.trim().toLowerCase().replace(/[\s.,!?。，！？…]+$/u, '');
    }

    /** A partial transcript arrived. `settled`: it will not change word by
     *  word, so there is nothing to wait out. */
    note(partial: string, settled = false): void {
        const key = UtterancePrefetch.keyOf(partial);
        if (this.pending?.key === key) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        if (!key || !this.worthAsking(partial)) return;
        const ask = (): void => {
            this.timer = null;
            this.pending?.abort.abort();
            const abort = new AbortController();
            const pending: NonNullable<typeof this.pending> = { key, result: this.ask(partial, abort.signal), startedAt: Date.now(), abort };
            this.pending = pending;
            pending.result.then((answer) => (pending.answer = answer), () => {});
        };
        if (settled) ask();
        else this.timer = setTimeout(ask, this.settleMs);
    }

    /** The answer for these words if it is already in, without taking it. */
    answered(partial: string): T | undefined {
        return this.pending?.key === UtterancePrefetch.keyOf(partial) ? this.pending.answer : undefined;
    }

    /**
     * The final transcript arrived: the answer already asked for, if it was for
     * these words (possibly still in flight - awaiting it is still a head start),
     * else null and the caller asks fresh. Always resets.
     */
    take(finalText: string): Promise<T> | null {
        return this.takeAsk(finalText)?.result ?? null;
    }

    /** `take`, with when the ask started and a way to call it off. */
    takeAsk(finalText: string): { result: Promise<T>; startedAt: number; cancel: () => void } | null {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        const pending = this.pending;
        this.pending = null;
        if (!pending) return null;
        if (pending.key !== UtterancePrefetch.keyOf(finalText)) {
            pending.abort.abort();
            return null;
        }
        return { result: pending.result, startedAt: pending.startedAt, cancel: () => pending.abort.abort() };
    }
}
