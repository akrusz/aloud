/**
 * Noting circle orchestrator: drives generateNotingLabel, per-participant
 * TTS, and the STT engine.
 *
 * Flow: opener → User → P1 → P2 → … → User → … Each LLM participant notes a
 * 1-2 word label in its own voice; the user notes by speaking on their turn.
 * Empty participant list = solo noting. Muting the mic pauses the circle.
 *
 * NOTE: the audio path (STT capture, TTS, chime) can't be exercised headlessly
 * and needs hands-on testing.
 */

import {
    SessionManager,
    generateNotingLabel,
    generateSessionSummary,
    pickTimerFallback,
    timerApproachLeadSec,
    NOTING_STATIC_OPENERS,
    SESSION_INTROS,
    sessionLanguageOf,
    isMuteCommand,
    isEndCommand,
    endConfirmReply,
    COMMAND_LINES,
    localizePool,
    TIMER_APPROACH_FALLBACKS,
    TIMER_CLOSE_FALLBACKS,
    TIMER_COMPLETION_FALLBACKS,
} from '../../../src/facilitation/index.js';
import { OllamaProvider, type LLMProvider } from '../../../src/llm/index.js';
import type { SttEngine, TtsEngine } from '../../../src/platform/index.js';
import { isNonSpeechOnly } from '../../../src/platform/index.js';
import type { SessionState } from '../../../src/facilitation/session.js';
import {
    buildProvider,
    buildUtilityProvider,
    describeCloudError,
    type SessionEndDestination,
} from './session.js';
import { describeSttError, isRecognizerUnusable } from '../stt-errors.js';
import { showErrorToast } from '../toast.js';
import { showEndConfirm as wireEndConfirm } from './end-confirm.js';
import { loadAppSettings, patchAppSettings } from '../app-settings.js';
import { SessionClock } from '../session-clock.js';
import { createTtsForVoice } from '../adapters/tts-picker.js';
import { createSttForChoice, sttChoiceForMode, sttModelForChoice } from '../adapters/stt-picker.js';
import { buildRunRecord, notingRunSettings, runBuild } from '../session-run-record.js';
import { WhisperPcmSttEngine } from '../adapters/whisper-pcm-stt.js';
import { voiceEchoCancelled, waitOutUncancelledVoice } from '../barge-in.js';
import { isWebMode } from '../app-mode.js';
import { narratorSilencedForCloud } from '../cloud-gate.js';
import { reportCloudIncident, isCloudTtsError } from '../cloud-incidents.js';
import { isCapacitor } from '../is-desktop.js';
import { sessionStore, sharedKv } from '../state.js';
import { sessionAutosave } from '../session-autosave.js';
import { downloadSttClips } from '../stt-clip-recorder.js';
import { downloadSessionFile } from '../session-file-log.js';
import { markSessionStarted } from '../tour/index-guide.js';
import { introToPlay, markIntroHeard } from '../first-sit.js';
import { acquireWakeLock, releaseWakeLock } from '../wakelock.js';
import { playClosing, playOpening, resolveSignatureSound } from '../signature-sound.js';
import { navOrbPainted } from '../orb-pulse.js';
import { speakShown } from '../orb-voice.js';
import { initThemeToggle } from '../theme.js';
import {
    emberBlocksHTML,
    emberLineSpoken,
    mountEmberContainer,
    unmountEmberContainer,
    wireEmberControls,
} from '../embers.js';
import { initKasinaMode } from '../kasina.js';
import { type SessionSetup, ALL_PROVIDERS, notingSoundLabel, sessionNeedsLlm } from '../settings.js';
import { sessionModelLabel, isSlowModel, SLOW_MODEL_NOTE } from '../model-picker.js';
import { stripVoicePrefix, voiceLabel } from '../voice-picker.js';
import { mountSessionInfoPanel, type SessionInfoRow } from '../session-info.js';
import { openAiContentReport, openBugReport } from '../bug-report.js';
import { newestDistinct } from '../ai-report.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../escape-html.js';
import { playChime, playCue } from '../sound-player.js';
import { mountVolumeNotice } from '../output-volume.js';

export interface NotingSessionViewHandle {
    teardown(): void;
    /** Open the in-session info panel (model, mode, …). See the exploration
     *  session's SessionViewHandle.showInfo. */
    showInfo(): void;
    /**
     * Open the leave-confirmation overlay for an external nav request
     * (browser/hardware Back). On confirm the circle ends and onEnd fires with
     * `destination`.
     */
    requestLeave(destination?: SessionEndDestination): void;
    /** Enter/exit kasina gazing. Wired to the More sheet's Kasina entry; the
     *  nav orb toggles it directly (kasina.ts). */
    toggleKasina(): void;
}

const DEFAULT_CADENCE_MS = 4000;
// The first round's adaptive wait is the meditator's first note alone, which
// carries their settling in after the opener: take this off it, down to the
// shortest wait the fixed timing offers.
const FIRST_ROUND_HEAD_START_MS = 3000;
const MIN_ADAPTIVE_DELAY_MS = 1000;
const USER_TURN_CUE_DELAY_MS = 1000; // breathing room before the cue
const ECHO_REJECT_MS = 1500; // ignore "speech" this soon after the turn starts

export async function mountNotingSessionView(
    root: HTMLElement,
    setup: SessionSetup,
    onEnd: (destination?: SessionEndDestination) => void
): Promise<NotingSessionViewHandle> {
    const participants = setup.notingParticipants ?? [];
    const appSettings = await loadAppSettings();
    // zh circles: zh opener, labels, and timer lines (meditation-pal-c3a0.3).
    const notingLanguage = sessionLanguageOf(setup.language);
    const session = new SessionManager({ contextStrategy: 'full' });
    session.startSession('noting');
    const autosave = sessionAutosave(sessionStore);
    if (session.state) session.state.language = setup.language;
    // Mark the user as no-longer-new so the setup-page tour stops auto-popping
    // on later boots (fire-and-forget).
    void markSessionStarted();
    // Noting's introduction, if this device has not heard it (first-sit.ts).
    const introKind = introToPlay(setup, { kv: sharedKv, sessions: sessionStore });

    // A circle of fixed phrases and sounds calls no model, and the opener is
    // static, so don't build a provider for one: on mobile the only provider is
    // 'aloud', and constructing it fetches a cloud token the session never
    // needs, making an AI-free circle demand sign-in (meditation-pal-vr3w).
    const needsLlm = sessionNeedsLlm('noting', setup.notingParticipants);
    // The account-free flow: a cloud narrator voice with nothing to bill it to
    // (signed out / out of credits) and no other metered leg. The opener and
    // timer notices then show as text only; the circle runs the same.
    const narratorSilenced = await narratorSilencedForCloud(setup, appSettings, 'noting');
    let provider: LLMProvider | null = null;
    // Noting labels and the session recap run on a cheap, fast, non-reasoning
    // model (see buildUtilityProvider), not the possibly slow/always-thinking
    // facilitation model. Falls back to `provider`.
    let utilityProvider: LLMProvider | null = null;
    if (needsLlm) {
        try {
            provider = await buildProvider(setup);
        } catch (err) {
            return mountError(root, (err as Error).message, onEnd);
        }
        utilityProvider = provider;
        try {
            utilityProvider = await buildUtilityProvider(setup, provider);
        } catch {
            utilityProvider = provider;
        }
    }

    // ---- nav chrome (breathing orb + End/History) ----
    const navLinks = document.getElementById('navLinks');
    const navCenter = document.getElementById('navCenter');
    const savedNavLinks = navLinks ? navLinks.innerHTML : null;
    if (navCenter) {
        navCenter.innerHTML = `
            <div class="nav-session-info">
                <div class="orb-drop"><div class="orb orb-breathing orb-nav" id="orb"></div></div>
                <button type="button" class="session-hamburger" id="sessionHamburger" aria-label="${t('Session menu')}" aria-haspopup="true" aria-controls="mobileMoreSheet" data-mobile-more-open>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>
                </button>
            </div>`;
        navOrbPainted();
    }
    // Flags the session chrome as exploration does: hides the mobile bottom-nav,
    // reveals the session-only More-sheet items (End/History), keeps the
    // wakelock/footer rules active. Cleared in endSession.
    document.body.dataset['sessionActive'] = 'true';
    void acquireWakeLock();
    if (navLinks) {
        navLinks.innerHTML = `
            <a href="#" id="end-btn" class="nav-end-link">${t('End')}<span class="nav-word-session"> ${t('Session')}</span></a>
            <a href="#" data-nav="history">${t('History')}</a>
            <button type="button" class="nav-info-btn" id="session-info-btn" aria-label="${t('Session info')}" title="${t('Session info')}">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="11"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
            </button>
            <button type="button" class="theme-toggle" data-theme-toggle aria-label="${t('Toggle theme')}"></button>`;
        const themeBtn = navLinks.querySelector<HTMLElement>('[data-theme-toggle]');
        if (themeBtn) initThemeToggle(themeBtn);
    }

    root.innerHTML = `
        <div class="session-container">
            <div class="conversation" id="conversation"></div>
            <div class="input-area">
                <!-- The phone's volume is off or nearly off (output-volume.ts). -->
                <div class="stt-trouble hidden" id="volume-trouble" role="status"></div>
                <div class="input-row input-row-noting">
                    <div id="voice-status" class="voice-status">${t('Starting…')}</div>
                    <button type="button" class="session-timer" id="timer" title="${t('Session Clock')}">0:00</button>
                    <button id="tts-toggle" class="btn btn-tts active" title="${t('Read notes aloud')}" aria-label="${t('Toggle text-to-speech')}">
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                            <path class="tts-waves" d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                            <path class="tts-waves" d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
                            <line class="mute-line" x1="3" y1="3" x2="21" y2="21"></line>
                        </svg>
                    </button>
                    <button id="voice-btn" class="btn btn-voice active" title="${t('Toggle microphone')}" aria-label="${t('Toggle microphone')}">
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
                            <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
                            <line x1="12" y1="19" x2="12" y2="23"></line>
                            <line x1="8" y1="23" x2="16" y2="23"></line>
                            <line class="mute-line" x1="3" y1="3" x2="21" y2="21"></line>
                        </svg>
                    </button>
                </div>
                <div class="input-controls">
                    <div class="ember-level" role="group" title="${t('Floating ember particles')}" aria-label="${t('Floating ember particles')}">
                        <button class="ember-btn" id="ember-minus" type="button">−</button>
                        <div class="ember-blocks" id="ember-blocks">${emberBlocksHTML()}</div>
                        <button class="ember-btn" id="ember-plus" type="button">+</button>
                    </div>
                    <!-- Hidden state holder for kasina gazing (initKasinaMode).
                         Entry points: tapping the nav orb, or the More sheet's
                         Kasina entry on mobile; click-outside exits. -->
                    <input type="checkbox" id="kasina-toggle" class="hidden">
                </div>
            </div>
        </div>

        <div class="ember-container" id="ember-container"></div>

        <div class="session-ended-overlay hidden" id="session-confirm">
            <div class="session-ended-content">
                <p id="confirm-text"></p>
                <div class="session-ended-actions">
                    <button id="confirm-yes" type="button" class="btn btn-primary">${t('End Session')}</button>
                    <button id="confirm-no" type="button" class="btn btn-secondary">${t('Cancel')}</button>
                </div>
                <button id="confirm-skip-save" type="button" class="btn-link hidden">${t('End Without Saving')}</button>
            </div>
        </div>`;

    const providerLabel =
        ALL_PROVIDERS.find((p) => p.value === setup.provider)?.label ?? setup.provider;
    // The AI participants' notes, oldest first, for "Report AI content".
    const aiLabels: string[] = [];
    // Session info panel behind the nav "ⓘ" button (and the mobile More sheet).
    // Mounted AFTER the innerHTML above, which would otherwise wipe the overlay
    // it appends to root.
    const infoPanel = mountSessionInfoPanel(root, (): SessionInfoRow[] => {
        const modelLabel = sessionModelLabel(setup.provider, setup.model);
        const streams =
            typeof (provider as { completeStream?: unknown } | null)?.completeStream === 'function';
        return [
            {
                label: t('Model'),
                value: modelLabel,
                ...(isSlowModel(setup.model) ? { note: t(SLOW_MODEL_NOTE) } : {}),
            },
            { label: t('Mode'), value: t('Noting circle') },
            {
                label: t('Circle'),
                value:
                    participants.length === 1
                        ? t('1 participant')
                        : t('{n} participants', { n: participants.length }),
            },
            { label: t('Source'), value: providerLabel },
            {
                label: t('Delivery'),
                value: streams ? t('Speaks as it generates') : t('Speaks after receiving full reply'),
            },
            // Actionable: the clock can be hidden from the input row, and this
            // is then the only way back to its settings mid-circle.
            {
                label: t('Clock'),
                value: sessionClock.faceLabel(),
                onClick: () => void sessionClock.openPicker(),
            },
        ];
    }, t('Session'), [
        { label: t('Report a bug'), onClick: () => void openBugReport() },
        // AI circle participants generate content too (a word or two at a
        // time), so the Play GenAI-policy flag belongs here as well. Only
        // their notes are offered: the opener and fixed phrases aren't AI.
        {
            label: t('Report AI content'),
            onClick: () =>
                void openAiContentReport({
                    sourceLabel: providerLabel,
                    ownProvider: setup.provider !== 'aloud',
                    lines: newestDistinct(aiLabels),
                    meta: {
                        provider: setup.provider,
                        model: utilityProvider?.model ?? setup.model,
                        mode: 'noting',
                        language: notingLanguage,
                    },
                }),
        },
    ]);
    document
        .getElementById('session-info-btn')
        ?.addEventListener('click', () => infoPanel.toggle());

    const conversation = root.querySelector<HTMLElement>('#conversation')!;
    const statusEl = root.querySelector<HTMLElement>('#voice-status')!;
    const micBtn = root.querySelector<HTMLButtonElement>('#voice-btn')!;
    const ttsToggle = root.querySelector<HTMLButtonElement>('#tts-toggle')!;
    const timerEl = root.querySelector<HTMLElement>('#timer')!;
    const kasinaToggle = root.querySelector<HTMLInputElement>('#kasina-toggle')!;
    const orbEl = document.getElementById('orb');

    // Whether notes are read aloud (starts on; the button has .active). Gates
    // speakVia so the user can silence the circle's voices without muting their
    // own mic.
    let ttsEnabled = true;

    // TTS/STT errors are non-fatal to the circle, but hosted billing/auth
    // failures must still be visible, or an out-of-credits voice just goes
    // silent with no explanation. So must a phone recognizer that can't run
    // here at all, or every turn of the meditator's is silently skipped. Toast
    // each distinct condition once - the circle loops every few seconds, so
    // repeating the same toast is noise.
    let lastCloudErrorToast: string | null = null;
    function surfaceCloudError(err: unknown): void {
        if (torn) return;
        const msg = err instanceof Error ? err.message : String(err);
        // Non-billing cloud failures go to the operator's incident log
        // (402s are recorded server-side already).
        if (!/insufficient_credits|out of credits|endpoint 402/i.test(msg)) {
            if (isCloudTtsError(msg)) reportCloudIncident('client_tts_error', { detail: msg });
            else if (/Whisper endpoint/.test(msg)) reportCloudIncident('client_stt_error', { detail: msg });
        }
        const described = describeCloudError(msg) ?? (isRecognizerUnusable(err) ? describeSttError(err) : null);
        if (described && described !== lastCloudErrorToast) {
            lastCloudErrorToast = described;
            showErrorToast(described);
        }
    }

    const sessionStartMs = Date.now();

    // Same clock as the exploration view: elapsed / time of day / countdown,
    // switched by tapping it, persisted app-wide.
    const sessionClock = new SessionClock(timerEl, sessionStartMs, appSettings, (choice) => {
        appSettings.sessionClockMode = choice.mode;
        appSettings.sessionTimerMin = choice.timerMin;
        appSettings.showSessionClock = choice.showClock;
        appSettings.endSessionOnTimer = choice.endOnComplete;
        void patchAppSettings({
            sessionClockMode: choice.mode,
            sessionTimerMin: choice.timerMin,
            showSessionClock: choice.showClock,
            endSessionOnTimer: choice.endOnComplete,
        });
    });

    // Floating embers + kasina gazing, shared with exploration. The
    // document-level kasina listeners (drag, outside-click) and the beforeunload
    // guard are tied to viewCleanup so they detach on teardown.
    const viewCleanup = new AbortController();
    viewCleanup.signal.addEventListener('abort', () => infoPanel.dispose());
    window.addEventListener(
        'beforeunload',
        (e) => {
            e.preventDefault();
            e.returnValue = '';
        },
        { signal: viewCleanup.signal }
    );
    mountEmberContainer(sessionClock);
    wireEmberControls(root);
    ttsToggle.addEventListener('click', () => {
        ttsEnabled = !ttsEnabled;
        ttsToggle.classList.toggle('active', ttsEnabled);
    });
    // Settled by playOpening below, which opens the mic: the volume banner
    // reads nothing before it (output-volume.ts).
    let micOpened!: (opening: unknown) => void;
    const micOpen = new Promise<unknown>((resolve) => (micOpened = resolve));
    viewCleanup.signal.addEventListener(
        'abort',
        mountVolumeNotice(root.querySelector<HTMLElement>('#volume-trouble'), { wanted: () => ttsEnabled, micOpen })
    );
    if (orbEl) {
        initKasinaMode({ orb: orbEl, root, toggle: kasinaToggle, signal: viewCleanup.signal });
    }

    function setStatus(text: string): void {
        statusEl.textContent = text;
    }
    function appendMessage(role: 'user' | 'facilitator', text: string, name: string): HTMLElement {
        const el = document.createElement('div');
        el.className = `message ${role}`;
        const content = document.createElement('div');
        content.className = 'message-content';
        content.textContent = text;
        const sender = document.createElement('div');
        sender.className = 'message-sender';
        sender.textContent = name;
        el.append(sender, content);
        conversation.appendChild(el);
        conversation.scrollTop = conversation.scrollHeight;
        return el;
    }

    // ---- audio: STT, per-participant TTS, chime cue ----
    // The Settings pick, same as views/session.ts - NOT an auto-detect. The
    // start gate (ensureCloudAccess) pre-flights sign-in against this resolved
    // choice, and a separate detection here can disagree with it: a browser
    // with no Web Speech gets asked to sign in for cloud STT and then handed a
    // mic-less session anyway (meditation-pal-j8k1).
    const sttChoice = sttChoiceForMode(appSettings, isWebMode(), 'noting');
    const stt: SttEngine | null = await createSttForChoice(
        sttChoice,
        {
            micDeviceId: appSettings.micDeviceId,
            whisperModelSize: appSettings.sttWhisperModel,
            language: setup.language,
            silenceBaseMs: 1200,
            silenceMaxMs: 6000,
            silenceRampRate: 1,
            // Notes are SHORT ("warmth", "tension"), so keep the min-speech gate
            // low or the server-Whisper VAD discards a quick word and the turn
            // sticks re-listening.
            minSpeechDurationMs: 150,
        }
    );
    try {
        const sttModel = sttModelForChoice(sttChoice, appSettings.sttWhisperModel);
        const settings = notingRunSettings(setup, { engine: sttChoice, model: sttModel });
        if (session.state) session.state.run = buildRunRecord(runBuild(), settings);
    } catch (err) {
        console.warn('Session run record not stamped', err);
    }
    // The opening sound and the mic, one after the other (playOpening says in
    // which order); the opener waits for both.
    const signatureSound = resolveSignatureSound(appSettings.signatureSound);
    const openingOver = playOpening(signatureSound, () => {
        const opening = stt?.prime?.();
        micOpened(opening);
        return opening;
    });

    // One TTS engine per distinct voice id (participants + narrator).
    const ttsCache = new Map<string, TtsEngine>();
    async function ttsFor(voiceId: string | null): Promise<TtsEngine> {
        const key = voiceId ?? '__default__';
        let engine = ttsCache.get(key);
        if (!engine) {
            const built = await createTtsForVoice(voiceId, {
                onServerSynthesize: (chars) => session.recordTts(chars),
            });
            engine = built.engine;
            ttsCache.set(key, engine);
        }
        return engine;
    }

    // ---- circle state ----
    const turnOrder: Array<'user' | number> = ['user', ...participants.map((_, i) => i)];
    let currentTurn = -1;
    const recentLabels: string[] = [];
    const ownLabels: string[][] = participants.map(() => []);
    const userCadences: number[] = [];
    let paused = false;
    let muted = false;
    let torn = false;
    let waitTimer: ReturnType<typeof setTimeout> | null = null;
    // When the last line in a voice echo cancellation can't remove (a voice
    // the OS speaks: voiceEchoCancelled) ended, if one has spoken.
    let uncancelledEndedAt: number | null = null;

    function participantName(index: number): string {
        const p = participants[index];
        if (!p) return t('Participant {n}', { n: index + 1 });
        if (p.type === 'sound') return t(notingSoundLabel(p.sound));
        return stripVoiceLabel(p.voice ?? setup.voice) || t('Participant {n}', { n: index + 1 });
    }

    function clearWait(): void {
        if (waitTimer) {
            clearTimeout(waitTimer);
            waitTimer = null;
        }
    }

    function scheduleNextTurn(delayMs: number): void {
        if (torn || paused) return;
        clearWait();
        waitTimer = setTimeout(() => {
            waitTimer = null;
            void advanceTurn();
        }, delayMs);
    }

    function adaptiveDelay(): number {
        if (userCadences.length === 0) return DEFAULT_CADENCE_MS;
        if (userCadences.length === 1) {
            return Math.max(MIN_ADAPTIVE_DELAY_MS, userCadences[0]! - FIRST_ROUND_HEAD_START_MS);
        }
        const sum = userCadences.reduce((a, b) => a + b, 0);
        return sum / userCadences.length;
    }

    /**
     * The timer's spoken notices, canned rather than LLM-written: this mode's
     * only prose is the static opener, for the reason documented there, and a
     * generated paragraph would break the register of a circle of one-word
     * labels. Spoken by the facilitator voice at a turn boundary, so it never
     * lands on top of a participant or the user's turn.
     */
    async function speakTimerNotice(kind: 'approach' | 'completion'): Promise<void> {
        const ending = kind === 'completion' && sessionClock.endsSessionOnComplete();
        const pool =
            kind === 'approach'
                ? TIMER_APPROACH_FALLBACKS
                : ending
                  ? TIMER_CLOSE_FALLBACKS
                  : TIMER_COMPLETION_FALLBACKS;
        const text = pickTimerFallback(localizePool(pool, notingLanguage), sessionClock.timerMinutes());
        session.addAssistantMessage(text, 'Facilitator');
        appendMessage('facilitator', text, t('Facilitator'));
        await speakNarrator(text);
        void autosaveSession();
    }

    async function advanceTurn(): Promise<void> {
        if (torn || paused) return;
        // Turn boundary: the natural seam for a timer notice. The circle keeps
        // going afterwards - completion is a word, not a stop, unless the user
        // asked for the sit to end, and then only after the word is spoken.
        const due = sessionClock.timerDue(
            timerApproachLeadSec(sessionClock.timerTotalSec(), null)
        );
        if (due) {
            const ending = due === 'completion' && sessionClock.endsSessionOnComplete();
            await speakTimerNotice(due);
            if (torn || paused) return;
            if (ending) {
                await endSession(undefined, !appSettings.saveSessionLogs);
                return;
            }
        }
        currentTurn = (currentTurn + 1) % turnOrder.length;
        const turn = turnOrder[currentTurn];
        if (turn === 'user') await startUserTurn();
        else await participantTurn(turn as number);
    }

    let userTurnStart = 0;
    // A lock/unlock or app switch during the user's turn otherwise lands in
    // userCadences as one huge sample, and the adaptive delay then stalls the
    // circle for a minute after coming back (2026-09-04: 58s to the next
    // turn). Restart the turn clock on foreground; the phone fires
    // appStateChange, not visibilitychange, across a background round trip
    // (see views/session.ts), browsers the reverse.
    const restartUserTurnClock = (): void => {
        if (!torn && !paused && userTurnStart > 0 && turnOrder[currentTurn] === 'user') {
            userTurnStart = Date.now();
        }
    };
    document.addEventListener(
        'visibilitychange',
        () => {
            if (document.visibilityState === 'visible') restartUserTurnClock();
        },
        { signal: viewCleanup.signal }
    );
    let appStateListener: Promise<{ remove(): Promise<void> }> | null = null;
    if (isCapacitor()) {
        appStateListener = (async () => {
            const { App } = await import('@capacitor/app');
            return App.addListener('appStateChange', ({ isActive }) => {
                if (isActive) restartUserTurnClock();
            });
        })();
    }

    /** One STT capture: shows partials, returns the final text (or '' on
     *  silence/error). */
    async function listenOnce(): Promise<string> {
        if (!stt) return '';
        // After a voice the OS speaks the mic heard every word at full level,
        // and a Whisper engine opens the turn with the two seconds before it:
        // a note said soon after a participant's (or after the opener) would
        // come back with their last words in it.
        if (uncancelledEndedAt !== null) {
            await waitOutUncancelledVoice(uncancelledEndedAt, stt instanceof WhisperPcmSttEngine ? stt : null);
            if (torn || paused) return '';
        }
        let partialEl: HTMLElement | null = null;
        let finalText = '';
        try {
            for await (const event of stt.start()) {
                if (torn || paused) break;
                if (event.type === 'partial') {
                    if (!partialEl) partialEl = appendMessage('user', event.text, t('You'));
                    else {
                        const c = partialEl.querySelector('.message-content');
                        if (c) c.textContent = event.text;
                    }
                    partialEl.classList.add('partial');
                } else if (event.type === 'final') {
                    finalText = event.text;
                    if (event.seconds) session.recordStt(event.seconds);
                    if (event.timing) session.recordSttTiming(event.timing);
                    break;
                } else if (event.type === 'error') {
                    // The Whisper engine yields errors as events rather than
                    // throwing; same surfacing as the catch below.
                    surfaceCloudError(event.error);
                }
            }
        } catch (err) {
            // Treat as empty for the circle, but surface hosted billing/auth
            // failures (cloud STT) so the user knows why their turns stall.
            surfaceCloudError(err);
        }
        if (partialEl) partialEl.remove();
        return finalText;
    }

    async function startUserTurn(): Promise<void> {
        if (torn || paused) return;
        // Cue (after a breath) BEFORE listening, so the chime isn't transcribed
        // as the user's note.
        if (setup.notingUserTurnCue) {
            const cueDelay = userCadences.length === 0 ? 0 : USER_TURN_CUE_DELAY_MS;
            if (cueDelay > 0) await sleep(cueDelay);
            if (torn || paused) return;
            if (setup.notingUserTurnCueSound) await playCue(setup.notingUserTurnCueSound).done;
            else playChime();
            await sleep(250);
        }
        if (torn || paused) return;
        setStatus(t('Your turn. Say something you notice now, 1-2 words.'));
        userTurnStart = Date.now();

        if (!stt) {
            // Unreachable: the circle doesn't start without an engine (below).
            // Kept so a future path into here can't hang the turn loop.
            scheduleNextTurn(DEFAULT_CADENCE_MS);
            return;
        }

        // Listen until a real note lands; silence/echo re-listens without
        // replaying the cue. The echo guard only rejects audio right at turn
        // start (TTS tail from the previous participant).
        while (!torn && !paused) {
            let note = (await listenOnce()).trim();
            if (torn || paused) return;
            // The two things that can be said to the app rather than noted,
            // matched outright as in a facilitated sit (core mute-command.ts,
            // end-command.ts). A note is a word or two about what is noticed;
            // neither of these is one.
            if (isMuteCommand(note)) {
                // The mic button's own path: mutes, and pauses the circle.
                micBtn.click();
                return;
            }
            if (isEndCommand(note)) {
                const reply = await askToEnd();
                if (torn || paused) return;
                // Not an answer: whatever they said instead is their note.
                if (reply === null) continue;
                note = reply;
            }
            const tooSoon = Date.now() - userTurnStart < ECHO_REJECT_MS;
            // A cough/breath transcribing to only non-speech markers ("[cough]",
            // "(sigh)") shouldn't become a noting label: re-listen, as for
            // silence/echo.
            if (note && !tooSoon && !isNonSpeechOnly(note)) {
                const cadence = Date.now() - userTurnStart;
                userCadences.push(cadence);
                if (userCadences.length > 5) userCadences.shift();
                recentLabels.push(note);
                session.addUserMessage(note, 'You');
                emberLineSpoken();
                appendMessage('user', note, t('You'));
                void autosaveSession();
                // Clear the "Your turn" prompt now, or it lingers through the
                // next participant's breathing delay and reads as "still my
                // turn" after the note is already shown.
                setStatus('');
                scheduleNextTurn(500);
                return;
            }
            await sleep(200); // brief breath before re-listening
        }
    }

    /**
     * "End the session" was said on the meditator's turn. Ending is a bid here
     * too: ask, and listen once for the answer. A yes ends the sit on the same
     * terms as the timer's close; a no says so and returns null, so the turn
     * goes on listening for a note. Anything else is returned as what they
     * said, since on their turn that is most likely the note itself.
     */
    async function askToEnd(): Promise<string | null> {
        const say = async (line: string): Promise<void> => {
            session.addAssistantMessage(line, 'Facilitator');
            appendMessage('facilitator', line, t('Facilitator'));
            setStatus(narratorSilenced ? '' : t('Speaking…'));
            await speakNarrator(line);
        };
        await say(COMMAND_LINES.endConfirm(notingLanguage));
        if (torn || paused) return null;
        setStatus(t('Listening…'));
        // The question was just spoken, so the first thing heard can be its
        // own tail: the same window the turn loop rejects at turn start.
        let reply = '';
        for (let tries = 0; tries < 3 && !reply; tries++) {
            const listenedFrom = Date.now();
            const heard = (await listenOnce()).trim();
            if (torn || paused) return null;
            if (heard && !isNonSpeechOnly(heard) && Date.now() - listenedFrom >= ECHO_REJECT_MS) reply = heard;
        }
        const verdict = endConfirmReply(reply);
        if (verdict === 'yes') {
            await endSession(undefined, !appSettings.saveSessionLogs);
            return null;
        }
        if (verdict === 'no') {
            await say(COMMAND_LINES.endDeclined(notingLanguage));
            if (!torn && !paused) setStatus(t('Your turn. Say something you notice now, 1-2 words.'));
            return null;
        }
        return reply || null;
    }

    /** The narrator's lines (opener, timer notices) in setup.voice. Silenced
     *  in the account-free flow: a beat of quiet in place of the reading, so
     *  the text can be taken in before the circle starts. */
    async function speakNarrator(text: string): Promise<void> {
        if (narratorSilenced) {
            await sleep(Math.min(4000, 1500 + text.length * 25));
            return;
        }
        await speakVia(setup.voice, text);
    }

    async function speakVia(voiceId: string | null, text: string): Promise<void> {
        // TTS off: the circle runs silently, labels still appear and turns
        // still advance.
        if (!ttsEnabled) return;
        let tts: TtsEngine | null = null;
        try {
            tts = await ttsFor(voiceId);
            await speakShown(tts, text, { rate: setup.ttsRate });
        } catch (err) {
            // TTS is optional (the circle continues text-only), but hosted
            // billing/auth failures get a toast instead of vanishing.
            surfaceCloudError(err);
        } finally {
            if (tts && !voiceEchoCancelled(tts)) uncancelledEndedAt = Date.now();
        }
    }

    async function participantTurn(index: number): Promise<void> {
        if (torn || paused) return;
        const p = participants[index];
        if (!p) {
            scheduleNextTurn(1000);
            return;
        }
        // Wait before noting: fixed seconds, or adapted to the user's cadence
        // (the per-participant timing option).
        const delayMs = p.timing === 'fixed' ? (p.fixedDelaySec || 4) * 1000 : adaptiveDelay();
        await sleep(delayMs);
        if (torn || paused) return;

        const name = participantName(index);
        if (p.type === 'llm') {
            setStatus(t('{name} is noting…', { name }));
            // Unreachable without a provider: an 'llm' participant is exactly
            // what makes needsLlm true.
            if (!utilityProvider) return;
            const label = await generateNotingLabel(utilityProvider, {
                context: recentLabels.slice(),
                ownLabels: ownLabels[index]!.slice(),
                reactive: p.reactive,
                language: notingLanguage,
                onUsage: (u) => session.recordLlmUsage(u),
            });
            if (torn || paused) return;
            recentLabels.push(label);
            ownLabels[index]!.push(label);
            aiLabels.push(label);
            session.addAssistantMessage(label, name);
            appendMessage('facilitator', label, name);
            await speakVia(p.voice ?? setup.voice, label);
        } else if (p.type === 'fixed') {
            const phrase = p.phrase.trim() || 'breathing';
            recentLabels.push(phrase);
            ownLabels[index]!.push(phrase);
            session.addAssistantMessage(phrase, name);
            appendMessage('facilitator', phrase, name);
            await speakVia(p.voice ?? setup.voice, phrase);
        } else {
            // Sound effect: bracketed marker, then the clip.
            session.addAssistantMessage(`〈${name}〉`, name);
            appendMessage('facilitator', `〈${name}〉`, name);
            if (p.sound === 'chime') {
                playChime();
                await sleep(300);
            } else {
                await playCue(p.sound).done;
            }
        }
        if (torn || paused) return;
        // Persist this round's labels so a crash mid-circle keeps them. No-op
        // unless logging is on.
        void autosaveSession();
        scheduleNextTurn(300);
    }

    // ---- opener ----
    // Static, not LLM: some models return meta-commentary here ("Here are a
    // few ways to say this…").
    async function speakOpener(): Promise<void> {
        if (torn) return;
        const kind = await introKind;
        if (torn) return;
        const text = kind
            ? SESSION_INTROS[kind][notingLanguage]
            : localizePool(NOTING_STATIC_OPENERS, notingLanguage)[0]!;
        session.addAssistantMessage(text, 'Facilitator');
        appendMessage('facilitator', text, t('Facilitator'));
        if (kind) void markIntroHeard(kind, sharedKv);
        setStatus(narratorSilenced ? '' : t('Speaking…'));
        await speakNarrator(text);
    }

    // ---- mute / pause ----
    function setMicButtonState(): void {
        micBtn.classList.toggle('active', !muted);
        orbEl?.classList.toggle('orb-muted', muted);
        micBtn.setAttribute('aria-label', muted ? t('Unmute microphone') : t('Mute microphone'));
    }
    micBtn.addEventListener('click', () => {
        muted = !muted;
        setMicButtonState();
        if (muted) {
            paused = true;
            clearWait();
            void stt?.stop();
            setStatus(t('Paused, unmute to resume'));
        } else if (paused) {
            paused = false;
            setStatus(t('Resuming…'));
            // Resume from the current turn.
            const turn = turnOrder[currentTurn];
            if (turn === 'user') void startUserTurn();
            else if (typeof turn === 'number') void participantTurn(turn);
        }
    });

    // ---- end / teardown ----
    // End button + History link live in the global nav (injected on mount).
    // Both route through showEndConfirm so a stray tap can't drop a circle,
    // mirroring the live-session guard in session.ts.
    const endBtn = document.getElementById('end-btn') as HTMLAnchorElement | null;
    endBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        showEndConfirm(t('End this session?'), undefined);
    });
    const historyLink = navLinks?.querySelector<HTMLAnchorElement>('[data-nav="history"]');
    historyLink?.addEventListener('click', (e) => {
        e.preventDefault();
        // Stop the global data-nav handler so this confirm is the only path out
        // of a live circle.
        e.stopImmediatePropagation();
        showEndConfirm(
            t('Leave session to view history? This will end your current session.'),
            'history'
        );
    });

    /**
     * Show the leave/end confirmation overlay (end-confirm.ts). On confirm,
     * ends the circle and routes to `destination` (or back to setup).
     */
    function showEndConfirm(message: string, destination: SessionEndDestination | undefined): void {
        wireEndConfirm(root, message, {
            saveByDefault: appSettings.saveSessionLogs,
            end: (skipSave) => void endSession(destination, skipSave),
        });
    }

    /**
     * Persist the in-progress circle to local storage without an LLM summary,
     * so a crash or going offline still leaves a recoverable transcript. No-op
     * when "Save session logs" is off, before any user turn exists, or once the
     * circle has ended (session-autosave.ts). The
     * detailed summary is generated only on a clean end (endSession).
     */
    async function autosaveSession(): Promise<void> {
        if (!appSettings.saveSessionLogs) return;
        const state = session.state;
        if (!state || !state.exchanges.some((ex) => ex.role === 'user')) return;
        const snapshot: SessionState = {
            ...state,
            endTime: Math.floor(Date.now() / 1000),
        };
        await autosave.save(snapshot);
    }

    async function endSession(destination?: SessionEndDestination, skipSave = false): Promise<void> {
        if (torn) return;
        torn = true;
        const autosaveSettled = autosave.close();
        downloadSttClips();
        paused = true;
        clearWait();
        sessionClock.destroy();
        // The mic is let go once the closing sound is over.
        void playClosing(signatureSound, stt);
        if (provider instanceof OllamaProvider) void provider.relaxKeepAlive();
        // Embers are session-only.
        unmountEmberContainer();
        // Exit kasina if active: the toggle's exit branch restores the theme and
        // returns the orb to the nav before we clear it, rather than orphaning
        // it in <body>.
        if (kasinaToggle.checked) {
            kasinaToggle.checked = false;
            kasinaToggle.dispatchEvent(new Event('change'));
        }
        viewCleanup.abort();
        void appStateListener?.then((h) => h.remove());
        const finalState = session.endSession();
        // Save only if there's a user turn (skip empty/abandoned circles).
        if (!skipSave && finalState && finalState.exchanges.some((ex) => ex.role === 'user')) {
            // History summary, as exploration sessions do (never throws;
            // returns '' on failure). The exchanges are short notes ("warmth",
            // "tension") distilled into a one-line recap.
            setStatus(t('Saving session…'));
            // No provider means an AI-free circle: save without a recap rather
            // than reaching for a metered one the user never asked for
            // (meditation-pal-vr3w). No intention fallback here - noting has no
            // intention field, so setup.intention is always '' (see
            // SessionSetup.intention). History renders a missing summary fine.
            finalState.notes = utilityProvider
                ? await generateSessionSummary(utilityProvider, finalState.exchanges, {
                      language: notingLanguage,
                      noting: true,
                      onUsage: (u) => session.recordLlmUsage(u),
                  })
                : '';
            try {
                await autosaveSettled;
                await sessionStore.save(finalState);
                downloadSessionFile(finalState);
            } catch {
                /* non-fatal */
            }
        } else if (skipSave) {
            // Before onEnd: History, if that is where this lands, lists the
            // rows as it mounts.
            try {
                await autosave.discard();
            } catch (err) {
                console.warn('Failed to discard session', err);
            }
        }
        delete document.body.dataset['sessionActive'];
        releaseWakeLock();
        if (navCenter) navCenter.innerHTML = '';
        if (navLinks && savedNavLinks !== null) {
            navLinks.innerHTML = savedNavLinks;
            const btn = navLinks.querySelector<HTMLElement>('[data-theme-toggle]');
            if (btn) initThemeToggle(btn);
        }
        onEnd(destination);
    }

    // ---- kick off ----
    setMicButtonState();
    if (!stt) {
        // app.ts gates every session start on a working mic, so this is a
        // can't-happen. If it happens anyway, don't run a circle whose every
        // user turn would be skipped - say why and leave it unstarted.
        setStatus(t('No microphone available. Noting needs a mic for your turns.'));
    } else {
        void (async () => {
            // The opening opens the mic (no stt.prime() here, which could open
            // it under the sound), filling the onset pre-buffer during the
            // opening line, or a barge-in on the first turn clips its word (d35).
            await openingOver;
            await speakOpener();
            if (!torn) void advanceTurn();
        })();
    }

    return {
        teardown(): void {
            void endSession();
        },
        requestLeave(destination?: SessionEndDestination): void {
            showEndConfirm(leaveMessage(destination), destination);
        },
        showInfo(): void {
            infoPanel.open();
        },
        toggleKasina(): void {
            kasinaToggle.checked = !kasinaToggle.checked;
            kasinaToggle.dispatchEvent(new Event('change'));
        },
    };
}

/** Confirm-overlay copy for an external nav request. Keep in sync with the
 *  matching helper in session.ts so the wording matches across modes. */
function leaveMessage(destination?: SessionEndDestination): string {
    if (destination === 'history') {
        return t('Leave session to view history? This will end your current session.');
    }
    if (destination === 'settings') {
        return t('Leave session to view settings? This will end your current session.');
    }
    if (destination === 'account') {
        return t('Leave session to view your account? This will end your current session.');
    }
    return t('Leave your session?');
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

/** Strip the engine prefix and any "(Premium)"-style qualifier. */
function stripVoiceLabel(voice: string | null): string {
    return voiceLabel((stripVoicePrefix(voice) ?? '').replace(/\s*\(.*\)$/, '').trim());
}

function mountError(
    root: HTMLElement,
    message: string,
    onEnd: (destination?: SessionEndDestination) => void
): NotingSessionViewHandle {
    root.innerHTML = `
        <section class="session-stage">
            <div class="status"><div id="status">${escapeHtml(message)}</div></div>
            <div class="controls">
                <button type="button" class="btn btn-secondary" id="noting-back-btn">${t('Back to setup')}</button>
            </div>
        </section>`;
    root.querySelector('#noting-back-btn')?.addEventListener('click', () => onEnd());
    return {
        teardown() { /* nothing to tear down */ },
        // No live circle to confirm the end of, but the nav and the browser's
        // Back still arrive here (app.ts wireNav, wirePopstate): let them out.
        requestLeave: onEnd,
        showInfo() { /* no panel on the error view */ },
        toggleKasina() { /* no orb on the error view */ },
    };
}
