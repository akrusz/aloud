export {
    TurnDecision,
    PacingController,
    defaultPacingConfig,
    CHECKIN_INTERVAL_MIN_SEC,
    CHECKIN_INTERVAL_MAX_SEC,
    type PacingConfig,
    type PacingControllerOptions,
} from './pacing.js';

// `Role` stays off this barrel: ./llm exports it too, and the root
// `export * from` would collide. Import message shapes from `./llm`.
export {
    SessionManager,
    emptyUsage,
    llmUsageOf,
    isControlExchange,
    spokenExchanges,
    hasSpokenUserTurn,
    type Exchange,
    type ExchangeKind,
    type SystemNoteKind,
    type SessionState,
    type SessionRunRecord,
    type SessionRunBuild,
    type RunSettingValue,
    type SessionUsage,
    type LlmUsage,
    type ContextStrategy,
    type SessionManagerOptions,
} from './session.js';

export { generateSessionSummary } from './summary.js';
export {
    buildResumeContext,
    RESUME_COMPRESS_CHARS,
    RESUME_RECENT_KEEP,
    type ResumeMessage,
    type ResumeContextOptions,
} from './resume.js';
export {
    sessionOpening,
    recentOpenings,
    OPENING_SCAN_LIMIT,
    type RecentOpeningsOptions,
} from './opening-history.js';
export {
    classifyResumeIntent,
    classifyHoldConfirm,
    classifyHoldRequest,
    classifyTrouble,
    classifyTroubleVerdict,
} from './resume-intent.js';
export {
    wantsTroubleCheck,
    localCheckFits,
    withOneRetry,
    stoppableAsk,
    troubleNoteUnanswered,
    troubleNoteAfterTheirWords,
    troubleReplyOwedAfterSec,
    LateTroubleNote,
    TROUBLE_GRACE_MS,
    TROUBLE_LOCAL_BUDGET_MS,
    TROUBLE_REPLY_AFTER_SEC,
    TROUBLE_REPLY_SOON_SEC,
    type LateTroubleOutcome,
    type LateTroubleVerdict,
    type TroubleAnswer,
    type TroubleVerdict,
} from './stepping-out.js';
export {
    CRISIS_DANGER_SHOWS_ALONE,
    CRISIS_DANGER_LOOKS_AGAIN,
    CRISIS_SECOND_LOOK_TIMEOUT_MS,
    crisisCardContext,
    crisisSecondLook,
    CrisisCardFlag,
    SharedTroubleAsks,
    type SecondLook,
} from './crisis-card.js';
export { UtterancePrefetch } from './utterance-prefetch.js';
export type { ClassifyResumeIntentOptions } from './resume-intent.js';
export {
    JUDGE_SPECS,
    CRISIS_CARD_SPEC,
    CLASSIFIER_IDS,
    isClassifierId,
    isJudgeId,
    judgeSpec,
    judgeTop,
    judgeState,
    judgeQuestions,
    judgeVerdict,
    clampEarlier,
    clampBefore,
    JEV_MODEL,
    jevRequest,
    noulAnswers,
} from './utterance-judge.js';
export type {
    ClassifierId,
    JudgeId,
    JudgeAnswers,
    JudgeBefore,
    JudgeContext,
    JudgeMode,
    JudgeReport,
    JudgeSpec,
    JudgeQuestion,
    UtteranceJudge,
} from './utterance-judge.js';
export { routeUtterance, HOLD_REENTRY_GRACE_MS } from './silence-dispatch.js';
export type { UtteranceRoute, SilenceDispatchState } from './silence-dispatch.js';
export { isMuteCommand } from './mute-command.js';
export { opensWithReturn } from './return-command.js';
export { isEndCommand, endConfirmReply, answerPace } from './end-command.js';
export { isBeginCommand, parseBeginRequest } from './begin-command.js';
export { SETUP_PRESETS, START_CARD_VOICE, matchSetupPreset, setupPresetChanges, setupPresetPhrases } from './setup-presets.js';
export type { SetupCard, SetupPreset, SetupPresetState, SetupPresetChanges, SetupTileWords } from './setup-presets.js';
export { parseSetupPreset, nearestPresetWord } from './setup-command-presets.js';
export type { SetupPresetPick } from './setup-command-presets.js';
export { SESSION_INTROS, sessionIntroFor, type SessionIntroId } from './session-intros.js';
export type { BeginRequest, BeginMode } from './begin-command.js';
export { parseSetupCommand, isSetupCommand, leavesAsk, setupVocabulary, GUIDANCE_STOPS } from './setup-command.js';
export type { SetupAction, SetupFocus } from './setup-command.js';
export { parseSetupPick, namedIn } from './setup-pick.js';
export { displayVoiceName } from './voice-names.js';
export { isNoveltyVoice, NOVELTY_VOICE_NOTE } from './novelty-voice.js';
export type { SetupPick, PickContext } from './setup-pick.js';
export {
    SETUP_SPECS,
    SETUP_JUDGE_IDS,
    SETUP_GATE_ASK,
    SETUP_GATE_BAR,
    SETUP_JUDGE_MAX_WORDS,
    isSetupJudgeId,
    mightBeSetupRequest,
    resolveSetupAnswers,
    judgeSetupCommand,
} from './setup-command-specs.js';
export type { SetupJudgeId } from './setup-command-specs.js';
export {
    LOCAL_SETUP_CHANGES,
    LOCAL_SETUP_FORMAT,
    LOCAL_SETUP_SYSTEM_PROMPT,
    readSetupLocally,
    resolveLocalSetupChanges,
} from './setup-local.js';
export {
    SETUP_LINES,
    SETUP_LINE_IDS,
    setupLanguage,
    setupLineText,
    setupActionModes,
    setupOutcomeLines,
    modelSetLine,
} from './setup-lines.js';
export type { SetupLanguage, SetupLineId, SetupOutcome, SpokenSetupLine } from './setup-lines.js';
export { parseTourCommand } from './tour-command.js';
export type { TourCommand, OfferedVoice } from './tour-command.js';
export {
    CommandPrefetch,
    detectVoiceCommand,
    saidJustBefore,
    resolveCommands,
    classifyEndConfirm,
    mightBeCommand,
    parseTimerRequest,
    steppedRate,
    steppedPause,
    PAUSE_LADDER,
    COMMAND_LINES,
    VOICE_COMMAND_IDS,
    TTS_RATE_MIN,
    TTS_RATE_MAX,
    TTS_RATE_STEP,
} from './voice-command.js';
export type { VoiceCommandId, DetectedCommand, TimerRequest, PauseWindow } from './voice-command.js';
export {
    sessionLanguageOf,
    localizePool,
    DEFAULT_LANGUAGE,
    ZH_LANGUAGE_FRAGMENT,
} from './language.js';
export type { SessionLanguage } from './language.js';
export {
    runSmartCheckin,
    runCheckinReply,
    parseSmartCheckinReply,
    buildSmartCheckinEvent,
    buildCheckinReplyEvent,
    checkinSuggestionFor,
    isSmartCheckinEvent,
    PASS_PREFIX,
    SMART_CHECKIN_EVENT_PREFIX,
    SMART_CHECKIN_MAX_CHARS,
    SMART_CHECKIN_MAX_TOKENS,
    type SmartCheckinReply,
    type SmartCheckinEventOptions,
    type SmartCheckinResult,
} from './smart-checkin.js';
export {
    buildTimerApproachEvent,
    buildTimerCompletionEvent,
    isSessionTimerEvent,
    isSyntheticEventTurn,
    pickTimerFallback,
    timerApproachLeadSec,
    SESSION_TIMER_EVENT_PREFIX,
    SESSION_TIMER_MAX_CHARS,
    SESSION_TIMER_MAX_MINUTES,
    SESSION_TIMER_MIN_MINUTES,
    SESSION_TIMER_PRESETS,
    TIMER_APPROACH_FALLBACKS,
    TIMER_CLOSE_FALLBACKS,
    TIMER_COMPLETION_FALLBACKS,
    type TimerEventOptions,
} from './session-timer.js';
export {
    buildClosingWordEvent,
    parseClosingWordReply,
    runClosingWord,
    CLOSING_WORD_EVENT_PREFIX,
    CLOSING_WORD_MAX_CHARS,
    CLOSING_WORD_MAX_SENTENCES,
    CLOSING_WORD_MAX_TOKENS,
    CLOSING_WORD_WAIT_MS,
    type ClosingWordReply,
    type ClosingWordResult,
} from './closing-word.js';
export {
    looksLikeTtsEcho,
    previewLooksLikeTtsEcho,
    looksLikePartOfLine,
    looksLikeSpokenTail,
    partOfLineNear,
    MIN_ECHO_WORDS,
} from './echo-guard.js';

export {
    generateNotingLabel,
    NOTING_SYSTEM_PROMPT,
    NOTING_OPENER_PROMPT,
    NOTING_LABEL_SYSTEM_PROMPT,
    NOTING_STATIC_OPENER,
    NOTING_STATIC_OPENERS,
    type Participant,
    type SoundParticipant,
    type LlmParticipant,
    type ReactiveLevel,
    type GenerateLabelOptions,
} from './noting.js';

export {
    getMode,
    listModes,
    modeRunsOn,
    parseTurnSignals,
    turnSignalNames,
    matchWaitToken,
    scrubControlTokens,
    findRoleLeak,
    stripRoleLeak,
    StagedModeController,
    EXPLORATION_MODE,
    NOTING_MODE,
    NEXT_PREFIX,
    BACK_PREFIX,
    WAIT_PREFIX,
    type ModeSpec,
    type ModePhase,
    type ModeComposes,
    type StageSignal,
    type BareStageToken,
    type TurnSignals,
} from './modes.js';

export { isReasoningAloud, stripReasoning, speakableSoFar } from './reasoning.js';

export {
    FELT_SENSE_MODE,
    FELT_SENSE_SYSTEM_PROMPT,
    FELT_SENSE_PHASES,
    FELT_SENSE_OPENERS,
    FELT_SENSE_OPENER_ANGLES,
} from './felt-sense.js';

export {
    OUTCOME_CHAIN_MODE,
    OUTCOME_CHAIN_SYSTEM_PROMPT,
    OUTCOME_CHAIN_PHASES,
    OUTCOME_CHAIN_OPENERS,
} from './outcome-chain.js';

export {
    PromptBuilder,
    appControlsChangeNote,
    COMMAND_ANSWER_NOTE,
    COMMAND_ANSWER_AGAIN,
    defaultPromptConfig,
    parseHoldSignal,
    stripHoldPrefix,
    startsWithHold,
    HOLD_PREFIX,
    realRandom,
    BASE_SYSTEM_PROMPT,
    DIMENSIONS_PREAMBLE,
    VOICE_STYLE_FRAGMENT,
    HOLD_SIGNAL_FRAGMENT,
    STEPPING_OUT_FRAGMENT,
    REALTIME_VOICE_FRAGMENT,
    WAIT_SIGNAL_FRAGMENT,
    waitBiasFragment,
    defaultWaitSeconds,
    FOCUS_PROMPTS,
    QUALITY_PROMPTS,
    DIRECTIVENESS_ADDITIONS,
    VERBOSITY_ADDITIONS,
    EMPTY_REPLY_FALLBACKS,
    RESUME_FALLBACKS,
    CLAUDE_STALLED_APOLOGIES,
    RESUME_INTENT_SYSTEM_PROMPT,
    HOLD_REQUEST_SYSTEM_PROMPT,
    TROUBLE_SYSTEM_PROMPT,
    STEPPING_OUT_NOTE,
    STEPPING_OUT_LATE_NOTE,
    HOLD_REENTRY_LINES,
    FIRST_SESSION_INTRO,
    type PromptConfig,
    type PromptBuilderOptions,
    type Focus,
    type Quality,
    type Verbosity,
    type HoldSignal,
    type Random,
} from './prompts.js';
