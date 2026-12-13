/**
 * The LLM minimum (meter.ts llmFloorUsd) as a running total per account. Every
 * billed LLM call has its real cost and its floor, and the account carries a
 * surplus in USD between calls:
 *
 *   - a call at or over its floor bills its cost and adds the difference to
 *     the surplus;
 *   - a call under it bills its floor, less whatever the surplus covers.
 *
 * So an account's LLM billing comes to about max(running cost, running floor):
 * a model that pays well over the floor on its cache writes carries its own
 * cheap cached replies and the session's background calls, and a session on a
 * cheap model bills the floor. Nothing here reads the client's purpose tag or
 * session id. Order counts a little: a call billed at its floor before any
 * surplus exists stays billed so.
 *
 * Keep-alive pings, retreat-pass turns and the free calls stay out of it,
 * neither adding nor drawing (routes/llm.ts).
 *
 * The surplus starts over after FLOOR_SURPLUS_IDLE_MS with no call, which makes
 * it roughly per session. In memory, like InFlightSum (quota/in-flight.ts): a
 * restart forgets it, which only bills the next calls nearer their floor.
 */

import { pricingFor } from './providers.js';
import { llmFloorUsd } from './meter.js';
import type { ProviderId } from '../contract.js';
import { isKeepAlive, type UsageEvent } from '../credits/usage.js';

export const FLOOR_SURPLUS_IDLE_MS = 60 * 60 * 1000;

export class FloorTally {
    private readonly accounts = new Map<string, { surplusUsd: number; lastAt: number }>();

    constructor(
        private readonly now: () => number = Date.now,
        private readonly idleMs = FLOOR_SURPLUS_IDLE_MS
    ) {}

    /**
     * The USD to bill one call that cost `costUsd` against a floor of
     * `floorUsd`, updating the account's surplus. Synchronous, and called
     * before the settle's first await: two calls settling together must not
     * both spend the same surplus.
     */
    bill(accountId: string, costUsd: number, floorUsd: number): number {
        const at = this.now();
        let surplus = this.surplusAt(accountId, at);
        let billed: number;
        if (costUsd >= floorUsd) {
            surplus += costUsd - floorUsd;
            billed = costUsd;
        } else {
            const gap = floorUsd - costUsd;
            const use = Math.min(surplus, gap);
            surplus -= use;
            billed = costUsd + (gap - use);
        }
        this.accounts.set(accountId, { surplusUsd: surplus, lastAt: at });
        return billed;
    }

    /** The account's surplus now (tests, diagnostics). */
    surplusFor(accountId: string): number {
        return this.surplusAt(accountId, this.now());
    }

    private surplusAt(accountId: string, at: number): number {
        const entry = this.accounts.get(accountId);
        return entry && at - entry.lastAt < this.idleMs ? entry.surplusUsd : 0;
    }
}

/**
 * What one account's usage rows come to in USD as the meter would bill them:
 * its LLM calls through a fresh FloorTally in time order; keep-alives, the
 * judge (no price-table model), STT and TTS at cost. For pricing usage that
 * was not billed when it ran (a retreat pass) the way an account pays.
 */
export function accountBillUsd(rows: readonly UsageEvent[]): number {
    let clock = 0;
    const tally = new FloorTally(() => clock);
    let total = 0;
    for (const row of [...rows].sort((a, b) => a.ts - b.ts)) {
        clock = row.ts * 1000;
        const provider = row.provider as ProviderId;
        const metered = row.kind === 'llm' && !isKeepAlive(row) && pricingFor(provider, row.model);
        total += metered ? tally.bill(row.accountId, row.providerCostUsd, llmFloorUsd(row)) : row.providerCostUsd;
    }
    return total;
}
