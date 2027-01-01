/**
 * Keep the sockets to the model, speech and voice providers open between turns.
 *
 * Node's fetch drops an idle socket after 4 s, and turns are further apart than
 * that, so every provider call opened a connection: measured 2027-01-01 from
 * the dev's Mac, 180 ms on each Azure synthesis (eastus) and 45-70 ms on the
 * others, all of it in front of the meditator.
 */

import { Agent, Pool, setGlobalDispatcher } from 'undici';

/** Under the time each host below holds an idle socket itself (all past 135 s,
 *  2027-01-01): a POST sent on one the host is closing fails. */
export const UPSTREAM_IDLE_MS = 120_000;

/** The hosts measured. Any other (Stripe, sign-in) keeps Node's 4 s. */
const TURN_HOSTS =
    /^(?:api\.(?:anthropic|openai|groq)\.com|api\.(?:inworld|typesafe)\.ai|openrouter\.ai|(?:texttospeech|generativelanguage)\.googleapis\.com|[a-z0-9]+\.tts\.speech\.microsoft\.com)$/;

export const isTurnHost = (hostname: string): boolean => TURN_HOSTS.test(hostname);

/** Applies to every fetch in the process, by host. */
export function keepUpstreamsOpen(idleMs = UPSTREAM_IDLE_MS, kept = isTurnHost): void {
    setGlobalDispatcher(
        new Agent({
            factory: (origin, opts) =>
                new Pool(origin, kept(new URL(origin).hostname) ? { ...opts, keepAliveTimeout: idleMs } : opts),
        })
    );
}
