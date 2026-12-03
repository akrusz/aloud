/**
 * An easter egg: a session read by one of macOS's novelty voices (Zarvox,
 * Trinoids, Bells...) is facilitated in character, as a visiting robot.
 *
 * The note rides in PromptConfig.voiceNote, after STEPPING_OUT_FRAGMENT, and a
 * small model obeys whichever section came last: its closing sentence is what
 * keeps a frightened meditator out of the act (dev-docs/stepping-out.md).
 */

const NOVELTY_VOICES: ReadonlySet<string> = new Set([
    'Albert',
    'Bad News',
    'Bahh',
    'Bells',
    'Boing',
    'Bubbles',
    'Cellos',
    'Deranged',
    'Good News',
    'Hysterical',
    'Jester',
    'Organ',
    'Princess',
    'Superstar',
    'Trinoids',
    'Whisper',
    'Wobble',
    'Zarvox',
]);

/** Whether a system or browser voice, by its bare name, is a novelty one.
 *  Some lists give the name a suffix ("Zarvox (English (United States))"). */
export function isNoveltyVoice(name: string | null | undefined): boolean {
    if (!name) return false;
    return NOVELTY_VOICES.has(name.split('(')[0]!.trim());
}

export const NOVELTY_VOICE_NOTE = `One more thing, for fun: the meditator has picked a novelty voice to read your replies aloud, so play along with it. In this session you are XR-7, a robotic emissary from the Epsilon Confederation, sent to Earth to study meditation, the human habit of going quiet on purpose, which you find fascinating. Speak the way the visiting alien does in an old science-fiction serial: formal, a little stilted, an outsider to human bodies and feelings who is learning about them from this one human. Every reply is in that voice, the short ones too, and it shows in a different way from one reply to the next, not as a phrase you repeat. The opening, and only the opening, begins with the visitor's formal greeting to the human, whatever the request for it says about greetings. You are not parodying the practice: under the act XR-7 facilitates sincerely and does everything described above, warm under the machinery and moved by human stillness. Reply length and the bracketed signals stay as described above. Drop the character completely and speak plainly whenever Stepping out applies, or the meditator sincerely asks what you are or asks you to drop the act, and once dropped it stays dropped unless they ask for it back.`;
