/**
 * What each incident kind means to the operator: a plain title, whether the
 * person noticed, and one line on what it says about the app. Typed over
 * IncidentKind, so a new kind does not compile until it has an entry.
 */

import type { IncidentKind } from '../credits/incidents.js';

/** failure: someone got something broken, or nothing.
 *  handled: the app or server recovered; the person at most waited longer.
 *  note: not a fault, but worth knowing. */
export type IncidentWeight = 'failure' | 'handled' | 'note';

export interface IncidentMeaning {
    title: string;
    weight: IncidentWeight;
    means: string;
}

export const INCIDENT_MEANINGS: Readonly<Record<IncidentKind, IncidentMeaning>> = {
    llm_empty: {
        title: 'The model answered with nothing',
        weight: 'handled',
        means: 'The app asks again. finish=length with tokens_out above 0 means reasoning used up the budget.',
    },
    llm_max_tokens: {
        title: 'A reply was cut off',
        weight: 'failure',
        means: 'It reached its output ceiling, which is max_tokens in the row.',
    },
    llm_fallback: {
        title: 'Another model stood in',
        weight: 'handled',
        means: 'The chosen model declined the turn (refusal= says why) and a fallback answered. declined= and served= name them.',
    },
    llm_error: { title: 'A model call failed', weight: 'failure', means: 'The provider refused or dropped the call.' },
    stt_error: {
        title: 'Speech recognition failed',
        weight: 'failure',
        means: 'What someone said was not transcribed.',
    },
    stt_fallback: {
        title: 'Parakeet failed, GPT transcribed',
        weight: 'handled',
        means: 'served= names who answered; none means both failed.',
    },
    stt_hedge: {
        title: 'Parakeet was slow, GPT was asked too',
        weight: 'handled',
        means: 'Parakeet passed its deadline and the first answer won.',
    },
    tts_error: {
        title: 'The voice failed',
        weight: 'failure',
        means: 'preview: or canned rows came from the free clips, one a minute at most. A 401 or 403 means the provider refused our account.',
    },
    judge_error: {
        title: 'The fast judge failed',
        weight: 'handled',
        means: 'Sessions fell back to slower checks without saying so. One row a minute, with a count.',
    },
    insufficient_credits: {
        title: 'Someone ran out of credits',
        weight: 'note',
        means: 'The call was refused and the app said so.',
    },
    billing_error: {
        title: 'Billing needs a look',
        weight: 'failure',
        means: 'A checkout that could not start, a gift refund not fully recovered, a refund or dispute matching no purchase, or an App Store transaction that could not be credited.',
    },
    model_retired: {
        title: 'A provider retired a model',
        weight: 'handled',
        means: 'It is hidden from the pickers. Drop its price-table entry.',
    },
    client_llm_empty_retry: {
        title: 'A blank turn, tried again',
        weight: 'handled',
        means: 'Reported by the app. The person waited a little longer.',
    },
    client_llm_empty_fallback: {
        title: 'Blank twice, so a canned line was spoken',
        weight: 'failure',
        means: 'Reported by the app.',
    },
    client_llm_error: {
        title: 'A turn failed in the app',
        weight: 'failure',
        means: 'Reported by the app: network, timeout or provider.',
    },
    client_tts_error: {
        title: 'The voice failed in the app',
        weight: 'failure',
        means: 'Reported by the app: a line was not synthesized or did not play.',
    },
    client_stt_error: {
        title: 'Speech recognition failed in the app',
        weight: 'failure',
        means: 'Reported by the app.',
    },
    client_playback_blocked: {
        title: 'The browser blocked the voice',
        weight: 'failure',
        means: 'Reported by the app. The reply went unheard.',
    },
    client_crisis_card: {
        title: 'The crisis card was shown',
        weight: 'note',
        means: 'Not a fault. A bare count, with no account or session kept.',
    },
};
