/**
 * The hush for a reply in a mode that asks again on a stage move
 * (ModeSpec.reaskOnStageChange, core modes.ts). Such a reply is never the
 * turn's reply, so none of it may be heard. Its tokens come first, and the
 * stream holds speech until they are settled, so the move is known before a
 * word could be spoken: `watch`, given as the reply's onTextDelta, lowers this
 * hush then, and the hush is given as its ttsSignal. Generation carries on to
 * the end unheard, as after a barge-in, so the reply's signals and usage still
 * arrive; nothing is synthesized for it.
 */

import type { StagedModeController } from '../../src/facilitation/index.js';

export interface StageMoveHush {
    /** The reply's ttsSignal: the turn's own hush, or a move at its start. */
    signal: AbortSignal;
    /** The reply's onTextDelta (cumulative text). */
    watch: (soFar: string) => void;
}

export function stageMoveHush(
    stager: Pick<StagedModeController, 'opensWithMove'>,
    turnHush: AbortSignal
): StageMoveHush {
    const hush = new AbortController();
    if (turnHush.aborted) hush.abort();
    else turnHush.addEventListener('abort', () => hush.abort(), { once: true });
    return {
        signal: hush.signal,
        watch: (soFar) => {
            if (!hush.signal.aborted && stager.opensWithMove(soFar)) hush.abort();
        },
    };
}
