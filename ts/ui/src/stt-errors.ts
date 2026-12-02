/**
 * Map raw STT / hosted-service errors to clear, actionable user-facing lines.
 * Standalone (no DOM/view imports) so node-env tests can cover the matching
 * order - which matters: a mis-ordered match here once hid the "model
 * still loading" 503 behind a misleading "check your connection".
 */

import { t } from './i18n.js';
import { capacitorPlatform } from './is-desktop.js';
import { purchaseChannel } from './purchase-channel.js';

/** The phone's speech plugin, refusing to start where the platform has no
 *  recognition service at all. */
const RECOGNIZER_MISSING = 'Speech recognition service is not available.';
/** Android's recognizer, for a language it has no model for (errors 12 and 13
 *  as the patched plugin words them: not supported, or not downloaded). */
const LANGUAGE_MISSING = ['Language not supported', 'Language unavailable'];

/**
 * A recognizer that can't run here at all, rather than one that failed once:
 * no recognition service, or none for this language. Noting, which lets a
 * passing recognizer fault go by as silence, says so for these.
 */
export function isRecognizerUnusable(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    return msg === RECOGNIZER_MISSING || LANGUAGE_MISSING.includes(msg);
}

/**
 * Map a hosted-server error to a clear, actionable message. The server returns
 * structured errors ({error:{code}}, ts/server/src/contract.ts), but by the time
 * they reach the client they're flattened to a status + message string, so match
 * on both the code names and the embedded HTTP status. Returns null for
 * unrecognized errors so callers keep their own phrasing.
 */
export function describeCloudError(msg: string): string | null {
    if (/insufficient_credits|out of credits|endpoint 402/i.test(msg)) {
        // A build that sells nothing (purchase-channel.ts) can't say "purchase".
        return purchaseChannel() === 'none'
            ? t('aloud cloud requires credits. Choose a different provider in Settings.')
            : t(
                  'aloud cloud requires credits. Purchase more, or choose a different provider in Settings.'
              );
    }
    if (/unauthenticated|endpoint 401/i.test(msg)) {
        return t('aloud cloud needs you to sign in again. Check Settings.');
    }
    if (/email_unverified|endpoint 403/i.test(msg)) {
        return t('Verify your email to use aloud cloud, then try again.');
    }
    if (/quota_exceeded|endpoint 429/i.test(msg)) {
        return t("You've hit aloud's rate limit. Wait a moment and try again.");
    }
    return null;
}

/**
 * Did the request die for want of a connection - a phone changing cells,
 * dropping signal, or a stall our own deadlines caught? Each engine words a
 * failed fetch its own way: Chrome "Failed to fetch", Safari "Load failed" /
 * "The network connection was lost.", Firefox "NetworkError when attempting to
 * fetch resource.". The rest are the cloud adapters' timeouts (cloud-llm,
 * cloud-tts, whisper-pcm-stt).
 */
export function isConnectionFailure(msg: string): boolean {
    return (
        /failed to fetch|load failed|networkerror|network connection was lost|network error/i.test(msg) ||
        /aloud cloud (did not respond in time|stopped responding|transcription timed out|TTS timed out)/i.test(msg)
    );
}

export function describeSttError(err: unknown): string {
    const msg = err instanceof Error ? err.message : String(err);
    // Hosted credits/auth conditions get a clear line instead of a raw
    // "Whisper endpoint 402: {json}".
    const hosted = describeCloudError(msg);
    if (hosted) return hosted;
    // 503 = the Whisper backend answered but isn't ready (model downloading,
    // or a failed download being retried). The body says which - surface it.
    // Must precede the generic 5xx match or it never fires.
    const notReady = /Whisper endpoint 503: (.*)$/.exec(msg);
    if (notReady) {
        try {
            const detail = (JSON.parse(notReady[1]!) as { error?: string }).error;
            if (detail) return detail;
        } catch {
            // unstructured body - fall through to the generic line
        }
        return t('Whisper model still loading. Try again in a moment.');
    }
    if (/Whisper endpoint 5\d\d/.test(msg)) {
        return t('Speech-recognition backend unreachable. Check your connection.');
    }
    // The connection, not the service: hosted STT already re-sent the audio
    // for a while (net-retry.ts), so what was said is gone and has to be said
    // again - the one thing the meditator needs to know. `network-lost` is
    // Web Speech's `network` from a recognizer that had been working
    // (web-speech-stt.ts).
    if (msg === 'network-lost' || isConnectionFailure(msg)) {
        return t("Your words didn't get through - the connection dropped. Try saying that again.");
    }
    // `service-not-allowed` is a blocked *service*, not a denied mic. On
    // Windows/Edge it's usually the OS "online speech recognition" privacy
    // toggle or an enterprise policy; on Apple platforms it's Dictation being
    // off. Either way the recognizer can't work until that changes, so name
    // both and point at the in-session switch to aloud cloud.
    if (msg === 'service-not-allowed') {
        return t(
            "This browser is blocking its speech recognition (Windows: Settings → Privacy → Speech; Mac: turn on Dictation). Or switch to aloud cloud speech - it doesn't need it."
        );
    }
    // Web Speech's own denied-permission code is the hyphenated `not-allowed`
    // (distinct from getUserMedia's `NotAllowedError`, matched below).
    if (msg === 'not-allowed') {
        return t(
            'Microphone access is blocked. Allow the mic for this site (the padlock in the address bar), or switch to aloud cloud speech.'
        );
    }
    // The phone's recognizer can't run here at all, so no retry will help.
    if (msg === RECOGNIZER_MISSING) {
        return t('This phone has no speech recognizer. Switch to aloud cloud in Settings.');
    }
    if (LANGUAGE_MISSING.includes(msg)) {
        return t(
            "Your phone's speech recognizer doesn't have this language. Add it in your phone's settings, or switch to aloud cloud."
        );
    }
    if (/permission/i.test(msg) || /denied/i.test(msg) || /NotAllowed/.test(msg)) {
        // On Android the recognizer's permission is the mic itself, and after
        // a second refusal "try again" can't work: Android never asks again.
        // iOS keeps the old line: there it is usually Speech Recognition that
        // was refused, not the mic.
        if (capacitorPlatform() === 'android') return t("Microphone access is off. Allow it in your phone's settings.");
        return t('Mic permission denied. Allow microphone access and try again.');
    }
    // `network` means Web Speech's cloud recognizer was unreachable. Usually a
    // Chromium build (Brave, others) where Google blocks the speech endpoint, so
    // it can never succeed - point at the paths that work.
    if (msg === 'network') {
        return t(
            'Browser speech recognition is blocked in this browser. Switch to aloud cloud speech, or use Chrome/Edge.'
        );
    }
    return t('Mic error: {message}', { message: msg });
}
