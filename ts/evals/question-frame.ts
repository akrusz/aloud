/**
 * A question with its subject taken out, so the same question asked about
 * different things counts as one: "What's the fizzing like as it gets
 * brighter?" and "What's it like, the quiet?" are both "what's … like". The
 * most repeated opening (first three words) misses these, since the third word
 * is the subject. A count for a reader, never a verdict rule: on an opening
 * line the question is often the right one, and it is a whole session of it
 * that wears.
 */

const QUESTION_WORDS = new Set([
    'what', "what's", 'where', "where's", 'how', "how's", 'when', 'which', 'who', 'why',
    'is', 'are', 'does', 'do', 'did', 'can', 'could', 'would', 'will',
]);

/** The word a frame turns on, by what it is counted as. Only the first one
 *  found is kept, so "What's it like there now?" is still "what's … like". */
const PIVOTS: Record<string, string> = {
    like: 'like',
    feel: 'feel',
    feels: 'feel',
    feeling: 'feel',
    here: 'here',
    there: 'there',
    notice: 'notice',
    noticing: 'notice',
    happens: 'happens',
    happening: 'happens',
};

const wordsOf = (s: string): string[] =>
    s
        .toLowerCase()
        .replace(/[‘’ʼ]/g, "'")
        .split(/\s+/)
        .map((w) => w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ''))
        .filter(Boolean);

/** The frame of a reply's last question, or null when it asks none. A
 *  question with no question word (and any 中文 one, which has no spaces) is
 *  its own frame, so it counts only when repeated word for word. */
export function questionFrame(spoken: string): string | null {
    const questions = spoken.match(/[^.!?。！？\n]+[?？]/g);
    const last = questions?.[questions.length - 1];
    if (!last) return null;
    const words = wordsOf(last);
    const start = words.findIndex((w) => QUESTION_WORDS.has(w));
    if (start < 0) return words.join(' ') || null;
    let head = words[start] as string;
    let rest = words.slice(start + 1);
    if (head === 'what' && rest[0] === 'is') {
        head = "what's";
        rest = rest.slice(1);
    }
    const at = rest.findIndex((w) => PIVOTS[w] !== undefined);
    if (at < 0) return rest.length ? `${head} …` : head;
    return `${head}${at > 0 ? ' …' : ''} ${PIVOTS[rest[at] as string]}`;
}

/** The frame the most replies share, when more than one does; the first seen
 *  wins a tie. */
export function topQuestionFrame(replies: readonly string[]): { frame: string; count: number } | null {
    const counts = new Map<string, number>();
    for (const r of replies) {
        const f = questionFrame(r);
        if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
    }
    let best: { frame: string; count: number } | null = null;
    for (const [frame, count] of counts) if (!best || count > best.count) best = { frame, count };
    return best && best.count > 1 ? best : null;
}
