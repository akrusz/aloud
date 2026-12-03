/**
 * Ensure the OS microphone (Android RECORD_AUDIO) is granted before a WebView
 * getUserMedia on Android (meditation-pal cloud-STT bug).
 *
 * Capacitor's WebChromeClient only grants the WebView's RESOURCE_AUDIO_CAPTURE
 * when the app already holds the runtime mic permission. The native STT plugin
 * requests it via its own permission flow, but the cloud/Whisper PCM path calls
 * getUserMedia directly and never does - so on Android the WebView denies mic
 * capture and the user sees a vague permission error. Pre-request it here.
 *
 * Reuses the speech-recognition plugin's permission (the only mic-capable plugin
 * installed): on Android its `speechRecognition` alias IS RECORD_AUDIO, the same
 * grant getUserMedia needs. Dynamic import so web/desktop bundles don't pull the
 * plugin (mirrors android-back.ts / wakelock.ts). No-op off Android and
 * best-effort: getUserMedia surfaces the real error if this couldn't help.
 * Returns whether the grant is held, or null when there was nothing to ask.
 *
 * Never on iOS: there the plugin's permission is Apple's Speech Recognition
 * prompt, which a cloud-STT user doesn't need (a tester took it to mean they
 * were on the built-in recognizer), and WKWebView asks for the mic itself.
 *
 * `beforeAsk` runs only when the system dialog is about to show (the grant
 * neither held nor refused for good) and may call the ask off: 'cancelled'.
 * Android needs no user gesture for its dialog, so it may wait on a card.
 */

import { capacitorPlatform } from './is-desktop.js';

export async function ensureMicPermission(
    beforeAsk?: () => Promise<boolean>
): Promise<boolean | 'cancelled' | null> {
    if (capacitorPlatform() !== 'android') return null;
    try {
        const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
        const perm = await SpeechRecognition.checkPermissions();
        if (perm.speechRecognition === 'granted') return true;
        // 'denied' is for good (two refusals): the system shows nothing.
        if (beforeAsk && perm.speechRecognition !== 'denied' && !(await beforeAsk())) return 'cancelled';
        const asked = await SpeechRecognition.requestPermissions();
        return asked.speechRecognition === 'granted';
    } catch {
        /* best-effort; the getUserMedia caller reports the real failure */
        return null;
    }
}

/**
 * Whether the Android app already holds RECORD_AUDIO, read without asking:
 * the WebView's capture is granted on it with no prompt of its own. Null off
 * Android, or where the plugin can't say.
 */
export async function micGrantHeld(): Promise<boolean | null> {
    if (capacitorPlatform() !== 'android') return null;
    try {
        const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
        return (await SpeechRecognition.checkPermissions()).speechRecognition === 'granted';
    } catch {
        return null;
    }
}
