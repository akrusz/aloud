/**
 * Quicker responses (reply-preparer.ts): whether a session has them. On
 * wherever nothing is paid by use; a switch in Settings, off until turned on,
 * wherever something is. What they add to a session's rate is
 * quickRepliesCreditsPerHour (credit-rate.ts).
 */

import type { AppSettings, SttEngineChoice } from './app-settings.js';
import { isHostedSttChoice } from './adapters/stt-picker.js';

export interface QuickReplyParts {
    provider: string;
    /** Prefixed voice id (voice-picker.ts); null is the provider's default. */
    voice: string | null;
    stt: SttEngineChoice;
}

/** Providers that bill nothing by use: this machine, and a subscription. */
export const UNMETERED_PROVIDERS: ReadonlySet<string> = new Set(['ollama', 'claude_proxy']);

const hostedVoice = ({ provider, voice }: QuickReplyParts): boolean =>
    voice ? voice.startsWith('aloud:') : provider === 'aloud';

/** Nothing in the session is paid for by use, so there is nothing to choose. */
export function quickRepliesFree(parts: QuickReplyParts): boolean {
    return UNMETERED_PROVIDERS.has(parts.provider) && !hostedVoice(parts) && !isHostedSttChoice(parts.stt);
}

/** They ride the passes made during a pause, so an engine told to make none
 *  (sttSpeculation off) has none. */
export function quickRepliesPossible(s: Pick<AppSettings, 'sttSpeculation'>, stt: SttEngineChoice): boolean {
    return s.sttSpeculation || !(stt === 'whisper' || isHostedSttChoice(stt));
}

export function quickRepliesOn(
    s: Pick<AppSettings, 'sttSpeculation' | 'quickReplies'>,
    parts: QuickReplyParts
): boolean {
    return quickRepliesPossible(s, parts.stt) && (quickRepliesFree(parts) || s.quickReplies);
}
