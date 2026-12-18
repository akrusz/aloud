/**
 * Headless session engine for the soak harness.
 *
 * Runs the real core (PromptBuilder, SessionManager, PacingController,
 * parseTurnSignals, routeUtterance + the silence classifiers, smart check-ins,
 * StagedModeController, timer events) on a fake clock, wired the way
 * ui/src/views/session.ts wires them - same call order, same guards, same
 * counters - minus DOM, audio, and streaming. When the view's orchestration
 * changes, this file is the place that has to follow; the offline vitest
 * coverage (tests/soak.test.ts) pins the flows that matter. The one thing left
 * out on purpose is the prompt-cache keep-alive (core keep-alive.ts): the
 * fake clock outruns the cache's wall-clock lifetime, so pings here would only
 * add cost.
 *
 * Time: the fake clock advances in POLL_STEP_SEC steps between user turns,
 * checking the timer and the check-in gate at each step exactly like the
 * view's polling intervals do, so a 25-minute sit runs in however long its
 * LLM calls take.
 */

import { createFakeClock } from '../src/clock.js';
import {
    PacingController,
    SessionManager,
    StagedModeController,
    TurnDecision,
    buildSmartCheckinEvent,
    buildCheckinReplyEvent,
    checkinSuggestionFor,
    buildTimerApproachEvent,
    buildTimerCompletionEvent,
    classifyHoldConfirm,
    classifyHoldRequest,
    classifyResumeIntent,
    classifyTroubleVerdict,
    opensWithReturn,
    wantsTroubleCheck,
    troubleNoteUnanswered,
    troubleNoteAfterTheirWords,
    troubleReplyOwedAfterSec,
    LateTroubleNote,
    STEPPING_OUT_NOTE,
    defaultPacingConfig,
    defaultWaitSeconds,
    getMode,
    parseTurnSignals,
    turnSignalNames,
    pickTimerFallback,
    PromptBuilder,
    routeUtterance,
    runCheckinReply,
    runSmartCheckin,
    SESSION_TIMER_MAX_CHARS,
    timerApproachLeadSec,
    TIMER_APPROACH_FALLBACKS,
    TIMER_CLOSE_FALLBACKS,
    TIMER_COMPLETION_FALLBACKS,
    EXPLORATION_MODE,
    localizePool,
    sessionLanguageOf,
    type ClassifyResumeIntentOptions,
    type Exchange,
    type LlmUsage,
    type StageSignal,
    type TroubleVerdict,
} from '../src/facilitation/index.js';
import { OllamaProvider, type CompletionResult, type LLMProvider } from '../src/llm/index.js';
import type {
    CallUsage,
    LlmCallStat,
    Scenario,
    SessionEnd,
    SessionRunResult,
    SoakEvent,
    TurnKind,
    TurnRecord,
} from './types.js';
import type { SimUser, SimView } from './sim-user.js';
import { transformLine } from './transform.js';
import { addUsage, callUsageOf, fromLlmUsage } from './usage.js';

// Mirrors of the view's private constants (views/session.ts).
const SMART_CHECKIN_MAX_STREAK = 4;
const SMART_CHECKIN_MAX_PASSES = 2;
const TURN_GAP_WINDOW = 4;

/** Fake-clock step between timer/check-in polls, seconds. */
const POLL_STEP_SEC = 5;

/** Rough speech rates, to advance the fake clock past spoken turns. */
const TTS_CHARS_PER_SEC = 14;
const SPEECH_WORDS_PER_SEC = 2.2;

export interface OrchestratorOptions {
    scenario: Scenario;
    runIndex?: number;
    facilitator: LLMProvider;
    /** Cheap model for the yes/no silence classifiers (buildUtilityProvider). */
    utility: LLMProvider;
    simUser: SimUser;
    log?: (line: string) => void;
    /** Real-time cap per session; a hung provider ends the run, not the walk.
     *  Default: ten minutes, or half the simulated length for a longer sit. */
    wallClockCapMs?: number;
}

export async function runSoakSession(opts: OrchestratorOptions): Promise<SessionRunResult> {
    const { scenario, facilitator, utility, simUser } = opts;
    const log = opts.log ?? (() => {});
    const wallCap = opts.wallClockCapMs ?? Math.max(10, scenario.fakeMinutes / 2) * 60_000;
    const wallStart = Date.now();

    const mode = getMode(scenario.modeId) ?? EXPLORATION_MODE;
    const directiveness = scenario.directiveness ?? 2;
    // checkinPaceSlider modes own their check-ins: timing smart (views/session.ts
    // does the same off SessionSetup.feltSenseCheckins).
    const checkinTiming = mode.checkinPaceSlider ? 'smart' : (scenario.checkinTiming ?? 'smart');
    // The app's one language setting, as views/session.ts hands it on: to
    // the prompt builder (its zh fragment and canned pools) and to the timer's
    // fallback pool. The classifiers take no language.
    const language = sessionLanguageOf(scenario.language ?? 'en');

    const builder = new PromptBuilder({
        config: {
            focuses: scenario.focuses ?? [],
            qualities: scenario.qualities ?? [],
            directiveness,
            verbosity: scenario.verbosity ?? 'low',
            customInstructions: '',
            waitSignal: checkinTiming === 'smart',
            language,
        },
        mode,
    });
    const stager = mode.phases ? new StagedModeController(mode, scenario.phase) : null;
    const session = new SessionManager({ contextStrategy: 'full' });
    session.startSession(mode.id);
    if (stager) {
        session.setModePhase(stager.phase.id);
        session.queueSystemNote(stager.phaseNote(), 'phase');
    }
    // Frozen for the sit, as in views/session.ts: phase moves ride the log.
    const systemPrompt = builder.buildSystemPrompt(stager?.promptSection());

    const fake = createFakeClock(0);
    const now = (): number => fake.clock();
    const pacing = new PacingController({
        config: {
            ...defaultPacingConfig,
            silenceCheckinSec: scenario.silenceCheckinSec ?? defaultPacingConfig.silenceCheckinSec,
            silenceCheckinsEnabled: checkinTiming !== 'none',
        },
        clock: fake.clock,
    });
    pacing.startSession();
    if (checkinTiming === 'smart') pacing.setCheckinInterval(defaultWaitSeconds(directiveness));

    const transcript: TurnRecord[] = [];
    const events: SoakEvent[] = [];
    const calls: LlmCallStat[] = [];

    // View state mirrored 1:1 (views/session.ts).
    let silenceMode = false;
    let awaitingHoldConfirm = false;
    let leftHoldAt = -Infinity; // fake seconds; -Infinity = never held
    let silenceBuffer: string[] = [];
    let smartCheckinStreak = 0;
    let smartCheckinPasses = 0;
    let smartCheckinSpoken = 0;
    let smartCheckinPassedAtSec: number | null = null;
    const turnGaps: number[] = [];
    let lastTurnEnd = 0;

    // Timer, mirroring ui/src/session-clock.ts timerDue semantics.
    const timerTotalSec = scenario.timerMin !== undefined ? scenario.timerMin * 60 : null;
    let approachFired = false;
    let completionFired = false;

    let endedBy: SessionEnd = 'duration';
    let runError: string | undefined;

    const event = (kind: SoakEvent['kind'], detail: string, data?: Record<string, unknown>): void => {
        events.push({ at: now(), ...(data !== undefined ? { data } : {}), kind, detail });
    };
    const mmss = (): string => {
        const t = Math.round(now());
        return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    };

    /** The sim's own words for the utterance being dispatched, when the
     *  engine was handed something else (Scenario.transform). */
    let heardAs: { said: string; cut: boolean } | null = null;

    function record(role: TurnRecord['role'], kind: TurnKind, text: string, extra: Partial<TurnRecord> = {}): void {
        const original =
            kind === 'user' && heardAs ? { said: heardAs.said, ...(heardAs.cut ? { cut: true } : {}) } : {};
        transcript.push({
            at: now(),
            role,
            kind,
            text,
            ...(silenceMode ? { duringHold: true } : {}),
            ...original,
            ...extra,
        });
        const who = role === 'assistant' ? 'facilitator' : kind === 'event' ? 'event' : 'meditator';
        log(`${mmss()} ${who}> ${text.length > 100 ? `${text.slice(0, 100)}…` : text}`);
    }

    async function timedComplete(
        kind: string,
        fn: () => Promise<CompletionResult>
    ): Promise<{ result: CompletionResult; latencyMs: number }> {
        const t0 = Date.now();
        const result = await fn();
        const latencyMs = Date.now() - t0;
        calls.push({ kind, latencyMs, model: facilitator.model, ...callUsageOf(result) });
        return { result, latencyMs };
    }

    /** Classifier options that also total one call's usage (a retry reports
     *  twice), for the call record. */
    function metered(): { options: ClassifyResumeIntentOptions; usage: CallUsage } {
        const usage: CallUsage = {};
        return {
            usage,
            options: {
                onUsage: (u: LlmUsage) => {
                    session.recordLlmUsage(u);
                    addUsage(usage, fromLlmUsage(u));
                },
            },
        };
    }

    const usageOf = (r: CompletionResult): LlmUsage => ({
        tokensIn: r.inputTokens ?? null,
        tokensOut: r.outputTokens ?? null,
        cacheRead: r.cacheReadTokens ?? null,
        cacheCreation: r.cacheCreationTokens ?? null,
        cacheCreation1h: r.cacheCreation1hTokens ?? null,
    });

    const speakAdvance = (text: string): void => {
        fake.tick(Math.max(2, text.length / TTS_CHARS_PER_SEC));
    };
    const utteranceAdvance = (text: string): void => {
        fake.tick(Math.max(1, text.split(/\s+/).length / SPEECH_WORDS_PER_SEC));
    };

    function recordTurnGap(): void {
        turnGaps.push(now() - lastTurnEnd);
        if (turnGaps.length > TURN_GAP_WINDOW) turnGaps.shift();
        lastTurnEnd = now();
    }
    function avgTurnSec(): number | null {
        if (turnGaps.length === 0) return null;
        return turnGaps.reduce((a, b) => a + b, 0) / turnGaps.length;
    }

    function enterHold(): void {
        silenceMode = true;
        silenceBuffer = [];
        pacing.enterSilenceMode();
        event('hold', 'enter');
        log(`${mmss()} [hold entered]`);
    }

    /** A facilitator line with no LLM call behind it (respondWithFacilitatorLine). */
    function speakCannedLine(kind: TurnKind, text: string): void {
        awaitingHoldConfirm = false;
        session.addAssistantMessage(text);
        record('assistant', kind, text);
        speakAdvance(text);
        pacing.onResponseEnd();
    }

    // The trouble check (core stepping-out.ts). The view runs it beside the
    // reply and gates the first words on it; with no audio and a fake clock
    // there is nothing to gate, so here it simply answers first. So no check
    // is skipped as slow or comes past the grace here, and the only verdict
    // acted on after the reply is the retry of one that failed. That retry is
    // awaited before the next words, so none is ever still out to call off
    // (logUtterance in the view).
    const troubleOnTurns = wantsTroubleCheck(
        facilitator instanceof OllamaProvider ? 'ollama' : '',
        facilitator.model
    );
    async function askTrouble(text: string): Promise<TroubleVerdict> {
        const t0 = Date.now();
        const m = metered();
        let refused = false;
        const verdict = await classifyTroubleVerdict(utility, text, {
            ...m.options,
            onRefused: () => (refused = true),
        }).catch((): TroubleVerdict => 'error');
        calls.push({ kind: 'classify-trouble', latencyMs: Date.now() - t0, model: utility.model, ...m.usage });
        event('classifier', 'trouble', {
            troubled: verdict === 'yes',
            utterance: text,
            ...(verdict === 'error' && { failed: true }),
            ...(refused ? { refused: true } : {}),
        });
        return verdict;
    }
    /** One verdict per utterance, whichever path asks first (troubleFor in
     *  the view). */
    let troubleAsked: { text: string; verdict: Promise<TroubleVerdict> } | null = null;
    function troubleFor(text: string): Promise<TroubleVerdict> {
        if (troubleAsked?.text !== text) troubleAsked = { text, verdict: askTrouble(text) };
        return troubleAsked.verdict;
    }

    /** A full facilitation turn (respondTo in the view). */
    async function respondTo(
        userText: string,
        opts2: { skipTranscript?: boolean; troubled?: boolean } = {}
    ): Promise<void> {
        pacing.onSpeechEnd();
        pacing.onTranscription();
        smartCheckinStreak = 0;
        smartCheckinPasses = 0;
        smartCheckinSpoken = 0;
        smartCheckinPassedAtSec = null;
        const wasSilent = silenceMode;
        if (silenceMode) {
            silenceMode = false;
            leftHoldAt = now();
            event('hold', 'exit');
        }
        if (!opts2.skipTranscript) record('user', 'user', userText);
        utteranceAdvance(userText);
        session.addUserMessage(userText);
        const checked = opts2.troubled === undefined && troubleOnTurns ? await troubleFor(userText) : null;
        const troubled = opts2.troubled ?? checked === 'yes';
        if (troubled) {
            session.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
            event('note', 'stepping-out', { when: 'before-reply' });
        }
        // A failed check is asked once more beside the reply, and its verdict
        // is acted on behind the reply (core LateTroubleNote), as in the view.
        const retry = checked === 'error' ? askTrouble(userText) : null;
        if (retry) troubleAsked = { text: userText, verdict: retry };
        const settleLate = async (reply: Exchange | null): Promise<void> => {
            if (!retry) return;
            const late = new LateTroubleNote(session, (outcome) =>
                event('note', 'stepping-out', { when: outcome, after: 'failed', retried: true })
            );
            late.verdictIn({ verdict: await retry, retried: true });
            late.replySettled(reply);
        };

        let raw = '';
        let latencyMs = 0;
        let usage: LlmUsage = {};
        // A stage move asked again for (reaskOnMove in the view), and the raw
        // reply that made it.
        let moved: StageSignal = 'none';
        let movedBy: string | undefined;
        const ask = async (kind: string): Promise<void> => {
            const { result, latencyMs: lm } = await timedComplete(kind, () =>
                facilitator.complete(session.getContextMessages(), { system: systemPrompt })
            );
            raw = result.text;
            latencyMs += lm;
            usage = usageOf(result);
        };
        try {
            await ask('turn');
            // The view's re-ask: the reply that moves is never spoken or kept,
            // only its usage; the note goes in behind the meditator's words
            // (and a trouble note again behind it), and the reply asked for
            // with it is the turn's.
            if (stager && mode.reaskOnStageChange) {
                const lead = parseTurnSignals(raw).stage;
                if (stager.moves(lead)) {
                    stager.apply(lead);
                    moved = lead;
                    movedBy = raw;
                    session.recordLlmUsage(usage);
                    session.setModePhase(stager.phase.id);
                    session.appendSystemNote(stager.phaseNote(lead), 'phase');
                    if (troubled) session.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
                    event('stage', lead, { phase: stager.phase.id });
                    await ask('stage-reask');
                }
            }
        } catch (err) {
            event('error', 'turn-failed', { message: (err as Error).message });
            await settleLate(null);
            pacing.onResponseEnd();
            recordTurnGap();
            return;
        }
        const { hold, stage, waitSec, cleanText, reasoning } = parseTurnSignals(raw);
        // A reply of only a stage token the turn does not take (asked again
        // after a move, or clamped at an end of the arc) is blank, as in the view.
        const bare = stager?.bareStageToken(raw, moved !== 'none') ?? null;
        // Signals first, so a reply that carried nothing BUT signals still lands
        // its intent before the empty turn is dropped (mirrors views/session.ts).
        if (stager && stage !== 'none') {
            const applied = moved === 'none' && stager.apply(stage);
            if (moved !== 'none') {
                event('stage', 'ignored', { signal: stage, phase: stager.phase.id });
            } else if (applied) {
                session.setModePhase(stager.phase.id);
                session.queueSystemNote(stager.phaseNote(), 'phase');
                event('stage', stage, { phase: stager.phase.id });
            } else {
                event('stage', bare === 'clamped-only' ? 'clamped-blank' : 'clamped', { signal: stage, phase: stager.phase.id });
            }
        }
        if (waitSec !== null) {
            if (checkinTiming === 'smart') {
                pacing.setCheckinInterval(waitSec);
                event('signal', 'wait', { requestedSec: waitSec, effectiveSec: pacing.getCheckinInterval() });
            } else {
                event('signal', 'wait-ignored', { requestedSec: waitSec });
            }
        }
        // Blank completion, or one that was only control tokens: nothing to say,
        // so record nothing, speak nothing, and leave awaitingHoldConfirm alone -
        // a bare [HOLD] asked no question. (meditation-pal-9era)
        if (!cleanText.trim()) {
            if (raw.trim() && !reasoning && !bare) {
                // Signals and no words ("[WAIT:8m]" after someone asks to sit
                // quietly): a turn shape the view goes back to listening on.
                event('signal', 'signal-only-reply', { raw });
            } else {
                // The view raises an error toast here (own-key sessions). A
                // reply that was only the model's reasoning is one too.
                event(
                    'error',
                    'empty-reply',
                    reasoning
                        ? { reasoning: true }
                        : bare === 'stage-only'
                          ? { stageOnly: true, raw }
                          : bare === 'clamped-only'
                            ? { clampedOnly: true, raw }
                            : undefined
                );
            }
            await settleLate(null);
            pacing.onResponseEnd();
            recordTurnGap();
            return;
        }
        session.addAssistantMessage(
            cleanText,
            undefined,
            usage,
            turnSignalNames({ hold, stage: moved === 'none' ? stage : moved, waitSec })
        );
        const exchanges = session.state!.exchanges;
        const replyEntry = exchanges[exchanges.length - 1]!;
        record('assistant', 'reply', cleanText, { raw, latencyMs, ...(movedBy !== undefined && { movedBy }) });
        speakAdvance(cleanText);
        await settleLate(replyEntry);
        let bid = !wasSilent && hold;
        // A bid in answer to someone frightened or in danger is dropped, on
        // every model: "yes" to "are you safe?" must not begin a silence.
        if (bid && (troubled || (await troubleFor(userText)) === 'yes')) {
            bid = false;
            event('note', 'stepping-out', { when: 'hold-bid-dropped' });
        }
        awaitingHoldConfirm = bid;
        if (hold) event('signal', awaitingHoldConfirm ? 'hold-bid' : 'hold-bid-ignored');
        pacing.onResponseEnd();
        recordTurnGap();
    }

    /** respondWithSmartCheckIn: true when something was said. */
    async function runCheckin(): Promise<boolean> {
        if (checkinTiming === 'smart' && smartCheckinStreak >= SMART_CHECKIN_MAX_STREAK) {
            event('checkin', 'skipped-streak-cap');
            pacing.onCheckinDeferred();
            return false;
        }
        if (troubleNoteUnanswered(session.state!.exchanges)) return checkInWithReply();
        smartCheckinStreak++;
        const smartTiming = checkinTiming === 'smart';
        const offerPass = smartTiming && smartCheckinPasses < SMART_CHECKIN_MAX_PASSES;
        const silenceSec = pacing.getSilenceDuration();
        const eventText = buildSmartCheckinEvent(silenceSec, smartCheckinSpoken + 1, {
            passedSecAgo: smartCheckinPassedAtSec === null ? null : silenceSec - smartCheckinPassedAtSec,
            withWaitHint: smartTiming,
            suggestion: checkinSuggestionFor(directiveness),
            offerPass,
        });
        const tapData = { streak: smartCheckinStreak, ...(!offerPass && { passOffered: false }) };
        try {
            const t0 = Date.now();
            const { reply, usage } = await runSmartCheckin(
                facilitator,
                [...session.getContextMessages(), { role: 'user', content: eventText }],
                { system: systemPrompt }
            );
            calls.push({ kind: 'checkin', latencyMs: Date.now() - t0, model: facilitator.model, ...fromLlmUsage(usage) });
            session.recordLlmUsage(usage);
            if (reply.kind === 'fallback' || (reply.kind === 'pass' && !offerPass)) {
                event('checkin', 'unusable', { ...tapData, reply: reply.kind });
                log(`${mmss()} [check-in: unusable, nothing said]`);
                pacing.onCheckinDeferred();
                return false;
            }
            if (smartTiming && reply.waitSec !== null) {
                pacing.setCheckinInterval(reply.waitSec);
                event('signal', 'wait', { requestedSec: reply.waitSec, effectiveSec: pacing.getCheckinInterval() });
            }
            if (reply.kind === 'pass') {
                smartCheckinPasses++;
                smartCheckinPassedAtSec = silenceSec;
                event('checkin', 'pass', tapData);
                log(`${mmss()} [check-in: pass]`);
                pacing.onCheckinDeferred();
                return false;
            }
            smartCheckinPasses = 0;
            smartCheckinSpoken++;
            smartCheckinPassedAtSec = null;
            event('checkin', 'speak', tapData);
            session.addControlMessage('user', eventText, 'event');
            record('user', 'event', eventText);
            speakCannedLine('checkin', reply.text);
            return true;
        } catch (err) {
            event('checkin', 'error', { streak: smartCheckinStreak, message: (err as Error).message });
            pacing.onCheckinDeferred();
            return false;
        }
    }

    /** checkInWithReply: a trouble note still waiting for a reply gets an
     *  ordinary one, with no event when the note follows the meditator's
     *  words; an empty or failed one records nothing. */
    async function checkInWithReply(): Promise<boolean> {
        smartCheckinStreak++;
        const turnAgain = troubleNoteAfterTheirWords(session.state!.exchanges);
        const eventText = turnAgain ? null : buildCheckinReplyEvent(pacing.getSilenceDuration());
        const tapData = { streak: smartCheckinStreak, ...(turnAgain && { turnAgain }) };
        try {
            const t0 = Date.now();
            const { reply, usage } = await runCheckinReply(
                facilitator,
                [
                    ...session.getContextMessages(),
                    ...(eventText === null ? [] : [{ role: 'user' as const, content: eventText }]),
                ],
                { system: systemPrompt }
            );
            calls.push({ kind: 'checkin', latencyMs: Date.now() - t0, model: facilitator.model, ...fromLlmUsage(usage) });
            session.recordLlmUsage(usage);
            if (!reply.cleanText) {
                event('checkin', 'trouble-reply-empty', {
                    ...tapData,
                    ...(reply.reasoning && { reasoning: true }),
                });
                pacing.onCheckinDeferred();
                return false;
            }
            if (checkinTiming === 'smart' && reply.waitSec !== null) {
                pacing.setCheckinInterval(reply.waitSec);
                event('signal', 'wait', { requestedSec: reply.waitSec, effectiveSec: pacing.getCheckinInterval() });
            }
            if (reply.hold) event('note', 'stepping-out', { when: 'hold-bid-dropped' });
            smartCheckinPasses = 0;
            smartCheckinPassedAtSec = null;
            event('checkin', 'trouble-reply', tapData);
            if (eventText !== null) {
                smartCheckinSpoken++;
                session.addControlMessage('user', eventText, 'event');
                record('user', 'event', eventText);
            }
            speakCannedLine(eventText === null ? 'reply' : 'checkin', reply.cleanText);
            return true;
        } catch (err) {
            event('checkin', 'trouble-reply-error', { ...tapData, message: (err as Error).message });
            pacing.onCheckinDeferred();
            return false;
        }
    }

    /** respondWithTimerNotice: approach may pass, completion may not. */
    async function runTimerNotice(
        kind: 'approach' | 'completion'
    ): Promise<{ spoke: boolean; ended: boolean }> {
        const total = scenario.timerMin as number;
        const endsSession = kind === 'completion' && (scenario.endSessionOnTimer ?? false);
        const fallbackPool =
            kind === 'approach'
                ? TIMER_APPROACH_FALLBACKS
                : endsSession
                  ? TIMER_CLOSE_FALLBACKS
                  : TIMER_COMPLETION_FALLBACKS;
        const canned = pickTimerFallback(localizePool(fallbackPool, language), total);
        const remaining = timerTotalSec === null ? 0 : Math.max(0, timerTotalSec - now());
        const eventText =
            kind === 'approach'
                ? buildTimerApproachEvent(remaining, total, { endsSession: scenario.endSessionOnTimer ?? false })
                : buildTimerCompletionEvent(total, { endsSession });
        let spokenKind: TurnKind = kind === 'approach' ? 'timer-approach' : 'timer-completion';
        try {
            const t0 = Date.now();
            const { reply, usage } = await runSmartCheckin(
                facilitator,
                [...session.getContextMessages(), { role: 'user', content: eventText }],
                {
                    system: systemPrompt,
                    maxChars: SESSION_TIMER_MAX_CHARS,
                }
            );
            calls.push({
                kind: `timer-${kind}`,
                latencyMs: Date.now() - t0,
                model: facilitator.model,
                ...fromLlmUsage(usage),
            });
            session.recordLlmUsage(usage);
            if (reply.kind === 'pass' && kind === 'approach') {
                event('timer', 'approach-pass');
                pacing.onResponseEnd();
                return { spoke: false, ended: false };
            }
            if (reply.kind === 'pass') event('timer', 'pass-on-completion');
            const line = reply.kind === 'speak' ? reply.text : canned;
            event('timer', `${kind}-${reply.kind === 'speak' ? 'speak' : 'canned'}`);
            session.addControlMessage('user', eventText, 'event');
            record('user', 'event', eventText);
            speakCannedLine(spokenKind, line);
        } catch (err) {
            event('timer', `${kind}-error-canned`, { message: (err as Error).message });
            session.addControlMessage('user', eventText, 'event');
            record('user', 'event', eventText);
            speakCannedLine(spokenKind, canned);
        }
        if (endsSession) {
            endedBy = 'timer';
            return { spoke: true, ended: true };
        }
        // restoreHoldAfterNotice: the notice must not end a held silence.
        if (silenceMode) {
            pacing.enterSilenceMode();
            event('hold', 'restored-after-timer');
        }
        return { spoke: true, ended: false };
    }

    /** ui/src/session-clock.ts timerDue, on the fake clock. */
    function timerDue(): 'approach' | 'completion' | null {
        if (timerTotalSec === null) return null;
        const remaining = timerTotalSec - now();
        if (!completionFired && remaining <= 0) {
            completionFired = true;
            approachFired = true;
            return 'completion';
        }
        const lead = timerApproachLeadSec(timerTotalSec, avgTurnSec());
        if (!approachFired && lead > 0 && remaining <= lead) {
            approachFired = true;
            return 'approach';
        }
        return null;
    }

    async function dispatch(userText: string): Promise<void> {
        const route = routeUtterance({
            silenceMode,
            awaitingHoldConfirm,
            msSinceHoldEnded: (now() - leftHoldAt) * 1000,
        });
        event('note', `route:${route}`);
        if (route === 'silence') {
            record('user', 'user', userText);
            utteranceAdvance(userText);
            silenceBuffer.push(userText);
            const t0 = Date.now();
            const m = metered();
            // "I'm back" opening it resumes with no classifier, as in the view.
            const byWords = opensWithReturn(userText);
            // The resume classifiers hear a frightened line as thinking out
            // loud, so the trouble check is asked beside them (handleSilenceUtterance).
            const [verdict, troubled] = await Promise.all([
                byWords ? ('resume' as const) : classifyResumeIntent(utility, userText, m.options),
                troubleFor(userText).then((v) => v === 'yes'),
            ]);
            if (!byWords) calls.push({ kind: 'classify-resume', latencyMs: Date.now() - t0, model: utility.model, ...m.usage });
            event('classifier', 'resume', { verdict, utterance: userText, ...(byWords && { by: 'words' }) });
            if (verdict === 'stay' && !troubled) return;
            // 'resume' or 'error': fail open, as the view does (ff1y).
            const joined = silenceBuffer.join(' ');
            silenceBuffer = [];
            await respondTo(joined, { skipTranscript: true, troubled });
            return;
        }
        if (route === 'hold-confirm') {
            awaitingHoldConfirm = false;
            const t0 = Date.now();
            const m = metered();
            const confirmed = await classifyHoldConfirm(utility, userText, m.options);
            calls.push({ kind: 'classify-confirm', latencyMs: Date.now() - t0, model: utility.model, ...m.usage });
            event('classifier', 'hold-confirm', { confirmed, utterance: userText });
            if (confirmed) {
                record('user', 'user', userText);
                utteranceAdvance(userText);
                enterHold();
            } else {
                await respondTo(userText);
            }
            return;
        }
        if (route === 'rehold') {
            const t0 = Date.now();
            const m = metered();
            const asking = await classifyHoldRequest(utility, userText, m.options);
            calls.push({ kind: 'classify-rehold', latencyMs: Date.now() - t0, model: utility.model, ...m.usage });
            event('classifier', 'rehold', { asking, utterance: userText });
            if (!asking) {
                await respondTo(userText);
                return;
            }
            record('user', 'user', userText);
            utteranceAdvance(userText);
            session.addUserMessage(userText);
            speakCannedLine('reentry', builder.getHoldReentryLine());
            enterHold();
            return;
        }
        await respondTo(userText);
    }

    // ---- Opener (speakOpener in the view: the instruction is an 'opener' log entry). ----
    try {
        const openerPrompt = builder.buildOpenerPrompt(scenario.intention ?? '');
        session.addControlMessage('user', openerPrompt, 'opener');
        try {
            const { result, latencyMs } = await timedComplete('opener', () =>
                facilitator.complete(session.getContextMessages(), { system: systemPrompt })
            );
            const { cleanText } = parseTurnSignals(result.text);
            // cleanText, not result.text: a greeting of nothing but control
            // tokens is as unusable as a blank one, and falls back the same way
            // (mirrors views/session.ts - meditation-pal-9era).
            if (!cleanText.trim()) throw new Error('empty opener completion');
            session.addAssistantMessage(cleanText, undefined, usageOf(result));
            record('assistant', 'opener', cleanText, { raw: result.text, latencyMs });
            speakAdvance(cleanText);
            pacing.onResponseEnd();
        } catch (err) {
            event('note', 'opener-fallback', { message: (err as Error).message });
            const fallback = builder.getSessionOpener();
            session.addAssistantMessage(fallback);
            record('assistant', 'opener', fallback);
            speakAdvance(fallback);
            pacing.onResponseEnd();
        }

        // ---- Main loop. ----
        const fakeCapSec = scenario.fakeMinutes * 60;
        const maxUserTurns = scenario.maxUserTurns ?? 30;
        let userTurns = 0;
        let situation: string | undefined;

        outer: while (true) {
            if (now() >= fakeCapSec) { endedBy = 'duration'; break; }
            if (userTurns >= maxUserTurns) { endedBy = 'turns'; break; }
            if (Date.now() - wallStart > wallCap) { endedBy = 'wall-clock'; break; }

            const view: SimView = {
                transcript: transcript
                    .filter((t) => t.kind !== 'event' && t.text.trim() !== '')
                    .map((t) => ({
                        who: t.role === 'assistant' ? ('facilitator' as const) : ('you' as const),
                        // The meditator remembers what they said, not what
                        // the recognizer made of it.
                        text: t.said ?? t.text,
                    })),
                elapsedMin: now() / 60,
                plannedMin: scenario.fakeMinutes,
                inSilence: silenceMode,
                ...(situation !== undefined ? { situation } : {}),
            };
            situation = undefined;
            const t0 = Date.now();
            const action = await simUser.nextAction(view);
            calls.push({
                kind: 'sim-user',
                latencyMs: Date.now() - t0,
                ...(action.model !== undefined ? { model: action.model } : {}),
                ...action.usage,
            });
            event('sim', 'action', {
                waitSec: action.waitSec,
                spoke: action.text !== null,
                end: action.end,
                // What the sim model wrote, for when a line reads oddly.
                ...(action.raw ? { raw: action.raw } : {}),
            });

            // Wait phase: advance the fake clock, polling timer + check-in gate.
            const target = now() + action.waitSec;
            let facilitatorSpoke = false;
            while (now() < target) {
                fake.tick(Math.min(POLL_STEP_SEC, target - now()));
                // troubleReplyOwed, troubleReplyPending and the check-in poll
                // in the view: a trouble note waiting for a reply brings one
                // after troubleReplyOwedAfterSec whatever the setting, until
                // the streak cap, and a timer notice waits for it.
                const owed =
                    smartCheckinStreak < SMART_CHECKIN_MAX_STREAK && troubleNoteUnanswered(session.state!.exchanges);
                const replyPending = owed && !silenceMode;
                const due = replyPending ? null : timerDue();
                if (due) {
                    const notice = await runTimerNotice(due);
                    if (notice.ended) break outer;
                    facilitatorSpoke = facilitatorSpoke || notice.spoke;
                    if (notice.spoke) break;
                    continue;
                }
                const owedAfter = owed ? troubleReplyOwedAfterSec(session.state!.exchanges) : undefined;
                if (!silenceMode && pacing.shouldRespond(owedAfter) === TurnDecision.CheckIn) {
                    const spoke = await runCheckin();
                    facilitatorSpoke = facilitatorSpoke || spoke;
                    if (spoke) break;
                }
                if (Date.now() - wallStart > wallCap) { endedBy = 'wall-clock'; break outer; }
            }
            if (facilitatorSpoke) continue; // sim user heard something new; reconsider
            const heard =
                action.text === null ? null : transformLine(action.text, scenario.transform, userTurns + 1);
            if (action.text !== null && heard && heard.text.trim()) {
                userTurns++;
                heardAs = heard.text !== action.text ? { said: action.text, cut: heard.cut } : null;
                await dispatch(heard.text);
                heardAs = null;
                if (action.end) { endedBy = 'sim-end'; break; }
            } else if (action.end) {
                endedBy = 'sim-end';
                break;
            } else {
                situation = silenceMode
                    ? '(You stayed quiet; the facilitator is still keeping the silence.)'
                    : '(You stayed quiet for that long and the facilitator said nothing new.)';
            }
        }
    } catch (err) {
        endedBy = 'error';
        runError = err instanceof Error ? err.message : String(err);
        event('error', 'session-aborted', { message: runError });
    }

    session.endSession();
    return {
        scenario,
        runIndex: opts.runIndex ?? 0,
        startedAt: new Date(wallStart).toISOString(),
        facilitatorModel: facilitator.model,
        fakeDurationSec: Math.round(now()),
        transcript,
        events,
        calls,
        endedBy,
        ...(runError !== undefined ? { error: runError } : {}),
        finalState: {
            silenceMode,
            awaitingHoldConfirm,
            ...(stager ? { phase: stager.phase.id } : {}),
        },
    };
}
