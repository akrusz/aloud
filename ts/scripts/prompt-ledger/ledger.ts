/**
 * The prompt ledger's rules, apart from git and the registry so they can be
 * tested on made-up pieces: what differs from the ledger, who last changed a
 * piece, which pieces a stamp asks Alex about or offers him, what a restamp,
 * a mark or an adoption records, and which piece a typed id means.
 */

import { createHash } from 'node:crypto';

/** Where a prompt runs (dev-docs/prompt-writing.md, "When you touch a prompt"). */
export type Reach = 'session' | 'support' | 'dev';

/** baseline: in the app when the ledger began; draft: written or changed by
 *  an agent, not yet verified; verified: Alex verified it in the stamp (Enter
 *  or y), or his own commit last changed it; parked: what would be draft, in
 *  a piece written in Chinese (`isChinese`), set aside until he asks for a
 *  中文 pass (`ZH_PASS`). Nothing else shows him a parked piece. */
export type Status = 'baseline' | 'draft' | 'verified' | 'parked';
export const STATUSES: readonly Status[] = ['baseline', 'draft', 'verified', 'parked'];
const REACHES: readonly Reach[] = ['session', 'support', 'dev'];

export interface Piece {
    id: string;
    reach: Reach;
    file: string;
    hash: string;
    /** The language of a piece the registry keeps by language ('en',
     *  'zh-CN'). Unset on the rest: English prompts, some with Chinese
     *  examples in them. */
    language?: string;
}

/** Whether a piece is Chinese text, whose agent changes are parked. */
export const isChinese = (p: Pick<Piece, 'language'>): boolean => /^zh\b/i.test(p.language ?? '');

/** The stamp's word for the parked pieces, in place of an id part. */
export const ZH_PASS = 'zh';

/** Draft, or parked: a change that waits for Alex. */
const pending = (s: Status): boolean => s === 'draft' || s === 'parked';

export interface Entry {
    hash: string;
    reach: Reach;
    file: string;
    status: Status;
    note?: string;
    /** On a draft or parked piece whose text changed: the commit at which
     *  the text it had before can still be read (the stamp before the change,
     *  or for an adopted piece the commit before the date it was adopted
     *  from), which is what the stamp diffs against however many stamps it
     *  has waited through. */
    changedFrom?: string;
}

export interface Ledger {
    stampedAt: string;
    stampedOn: string;
    pieces: Record<string, Entry>;
}

export const hashText = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

export interface Differences {
    changed: Piece[];
    added: Piece[];
    removed: Array<Entry & { id: string }>;
}

export function compare(ledger: Ledger, current: readonly Piece[]): Differences {
    const ids = new Set(current.map((p) => p.id));
    return {
        changed: current.filter((p) => ledger.pieces[p.id] && ledger.pieces[p.id]!.hash !== p.hash),
        added: current.filter((p) => !ledger.pieces[p.id]),
        removed: Object.entries(ledger.pieces)
            .filter(([id]) => !ids.has(id))
            .map(([id, e]) => ({ id, ...e })),
    };
}

/** A commit that touched a piece's file, with the piece's hash there and at
 *  the commit's first parent (null where that registry does not list it). */
export interface Touch {
    sha: string;
    alexAlone: boolean;
    hash: string | null;
    parentHash: string | null;
}

/** The commit that last changed a piece now hashing `now`, given the commits
 *  since the stamp that touched its file, newest first along the first-parent
 *  line, as far as their registries could be run: the newest whose hash for
 *  it differs from its parent's. Undefined when that commit's text is not the
 *  text now (a later change came through another file, or is uncommitted), or
 *  when none of them changed it. */
export function lastChanger(now: string, touches: readonly Touch[]): Touch | undefined {
    const first = touches.find((t) => t.hash !== now || t.parentHash !== now);
    return first?.hash === now ? first : undefined;
}

/** Alex's alone: his email, one parent, and no Co-Authored-By line anywhere
 *  in the message (every agent commit here carries one). */
export const alexAlone = (commit: { email: string; parents: number; message: string }, alexEmail: string): boolean =>
    alexEmail !== '' &&
    commit.email.toLowerCase() === alexEmail.toLowerCase() &&
    commit.parents === 1 &&
    !/^co-authored-by:/im.test(commit.message);

/** The ledger at a new commit. The first stamp makes every piece baseline;
 *  after that a changed or new piece is draft, unless his own commit last
 *  changed it (`alexOwn`: id -> sha). A piece Alex verified in the stamp
 *  (`verified`) is verified whatever it was. A Chinese piece that would be
 *  draft is parked. */
export function stamp(
    prev: Ledger | null,
    current: readonly Piece[],
    at: { sha: string; date: string },
    verified: readonly string[] = [],
    alexOwn: Readonly<Record<string, string>> = {}
): Ledger {
    const pieces: Record<string, Entry> = {};
    for (const p of current) {
        const was = prev?.pieces[p.id];
        const own = alexOwn[p.id];
        const entry: Entry = { hash: p.hash, reach: p.reach, file: p.file, status: 'draft' };
        if (verified.includes(p.id)) entry.status = 'verified';
        else if (!prev) entry.status = 'baseline';
        else if (was && was.hash === p.hash) {
            entry.status = was.status;
            if (was.note) entry.note = was.note;
            if (was.changedFrom) entry.changedFrom = was.changedFrom;
        } else if (own) {
            entry.status = 'verified';
            entry.note = `Alex's commit ${own.slice(0, 8)}`;
        } else if (was?.status === 'verified') {
            entry.note = `was verified at ${prev.stampedAt.slice(0, 8)}, changed since`;
        } else if (was?.note) {
            entry.note = was.note;
        }
        if (prev && was && pending(entry.status) && was.hash !== p.hash) {
            const from = was.changedFrom ?? (pending(was.status) ? undefined : prev.stampedAt);
            if (from) entry.changedFrom = from;
        }
        if (pending(entry.status)) entry.status = isChinese(p) ? 'parked' : 'draft';
        pieces[p.id] = entry;
    }
    return { stampedAt: at.sha, stampedOn: at.date, pieces };
}

/** A piece a stamp shows Alex, and why it is draft or parked: new since the
 *  last stamp, changed since then, or waiting already and unchanged. */
export interface Review {
    id: string;
    entry: Entry;
    since: 'new' | 'changed' | 'earlier';
}

/** An id's first segment, before its first /: `rubric` for `rubric/1a`. */
const groupOf = (id: string): string => id.split('/', 1)[0]!;

/** What a stamp asks Alex about: the pieces draft in the ledger it would
 *  write (`next`), session first, then support, then dev, each in the
 *  ledger's order. Without `parts` or `groups`, those of reach session or
 *  support; with them, those of any reach whose id holds one of `parts`,
 *  ignoring case, and the dev ones in one of `groups` (`devGroups`). The
 *  parked pieces only when `parts` holds `ZH_PASS`, which is not an id part. */
export function toReview(next: Ledger, prev: Ledger | null, parts: readonly string[] = [], groups: readonly string[] = []): Review[] {
    const words = parts.map((p) => p.toLowerCase()).filter(Boolean);
    const zh = words.includes(ZH_PASS);
    const wanted = words.filter((w) => w !== ZH_PASS);
    const chosen = ([id, e]: [string, Entry]): boolean =>
        wanted.some((w) => id.toLowerCase().includes(w)) || (e.reach === 'dev' && groups.includes(groupOf(id)));
    const shown = Object.entries(next.pieces).filter((pair) =>
        pair[1].status === 'parked' ? zh : pair[1].status === 'draft' && (words.length || groups.length ? chosen(pair) : pair[1].reach !== 'dev')
    );
    return REACHES.flatMap((reach) => shown.filter(([, e]) => e.reach === reach)).map(([id, entry]): Review => {
        const was = prev?.pieces[id];
        return { id, entry, since: !was ? 'new' : was.hash !== entry.hash ? 'changed' : 'earlier' };
    });
}

/** The dev drafts in `next` by their id's first segment, each with how many,
 *  in the ledger's order: what the stamp's menu offers. */
export function devGroups(next: Ledger): Array<{ group: string; drafts: number }> {
    const counts = new Map<string, number>();
    for (const [id, e] of Object.entries(next.pieces)) {
        if (e.status === 'draft' && e.reach === 'dev') counts.set(groupOf(id), (counts.get(groupOf(id)) ?? 0) + 1);
    }
    return [...counts].map(([group, drafts]) => ({ group, drafts }));
}

/** The ids whose entries differ between two ledgers, whatever their stamps:
 *  changed, added or gone. */
export function differing(a: Ledger | null, b: Ledger): string[] {
    const ids = new Set([...Object.keys(a?.pieces ?? {}), ...Object.keys(b.pieces)]);
    return [...ids].filter((id) => {
        const x = a?.pieces[id];
        const y = b.pieces[id];
        return !x || !y || x.hash !== y.hash || x.reach !== y.reach || x.file !== y.file || x.status !== y.status || x.note !== y.note || x.changedFrom !== y.changedFrom;
    });
}

/** differing, less the pieces parked in `b` (or, gone from it, in `a`): what
 *  a restamp would record that is any of Alex's business. */
export function differingForAlex(a: Ledger | null, b: Ledger): string[] {
    return differing(a, b).filter((id) => (b.pieces[id] ?? a?.pieces[id])?.status !== 'parked');
}

/** Whether two ledgers record the same pieces, whatever their stamps. */
export function samePieces(a: Ledger | null, b: Ledger): boolean {
    return a !== null && differing(a, b).length === 0;
}

/** One piece back to draft, or parked if it is Chinese (by `piece`, the
 *  registry's now, else by the ledger), without a restamp. It keeps the
 *  ledger's text (`piece`'s, for one the ledger lacks), so a change since the
 *  stamp still shows. */
export function markDraft(ledger: Ledger, id: string, piece: Piece | undefined): Ledger {
    const was = ledger.pieces[id];
    const base = was ?? piece;
    if (!base) throw new IdError(`"${id}" is no longer a prompt.`, []);
    const parked = piece ? isChinese(piece) : was?.status === 'parked';
    const entry: Entry = { hash: base.hash, reach: base.reach, file: base.file, status: parked ? 'parked' : 'draft' };
    if (was?.note) entry.note = was.note;
    if (was?.changedFrom) entry.changedFrom = was.changedFrom;
    return { ...ledger, pieces: { ...ledger.pieces, [id]: entry } };
}

/** What adopting a piece knows of it: `cutoff`, the last commit before the
 *  date it is adopted from; its hash there (`before`, unset where it was not
 *  there or could not be read); and the commit of Alex's own that last
 *  changed it since, if one did. */
export interface AdoptFacts {
    cutoff: string;
    before?: string;
    own?: string;
}

/** A piece new to the ledger as an adoption records it. Chinese: parked.
 *  English unchanged since the cutoff: baseline, or verified with a note
 *  when Alex has said he has heard those lines (`heardOn`, the date he
 *  said it). Changed since: verified when his own commit last changed it,
 *  else draft, diffed against its text at the cutoff where it had one. */
export function adoptedEntry(p: Piece, facts: AdoptFacts, heardOn?: string): Entry {
    const entry: Entry = { hash: p.hash, reach: p.reach, file: p.file, status: 'draft' };
    if (isChinese(p)) entry.status = 'parked';
    else if (facts.before === p.hash) {
        entry.status = heardOn ? 'verified' : 'baseline';
        if (heardOn) entry.note = `heard in the app, adopted ${heardOn}`;
    } else if (facts.own) {
        entry.status = 'verified';
        entry.note = `Alex's commit ${facts.own.slice(0, 8)}`;
    } else if (facts.before !== undefined) {
        entry.changedFrom = facts.cutoff;
    }
    return entry;
}

/** The ledger with an entry from `entries` for each piece of `current` it
 *  has none for, placed after the piece before it in `current`. Every entry
 *  it has, and its stamp, stay as they are. */
export function adopt(ledger: Ledger, current: readonly Piece[], entries: Readonly<Record<string, Entry>>): Ledger {
    const out = Object.entries(ledger.pieces);
    let at = 0;
    for (const p of current) {
        const i = out.findIndex(([id]) => id === p.id);
        const entry = entries[p.id];
        if (i >= 0) at = i + 1;
        else if (entry) out.splice(at++, 0, [p.id, entry]);
    }
    return { ...ledger, pieces: Object.fromEntries(out) };
}

export class IdError extends Error {
    constructor(
        message: string,
        readonly candidates: readonly string[]
    ) {
        super(message);
    }
}

/** The id itself, else the one id it starts, else the one id holding it
 *  (ignoring case). Refuses an ambiguous one, naming the candidates. */
export function resolveId(ids: readonly string[], query: string): string {
    if (ids.includes(query)) return query;
    const q = query.toLowerCase();
    const prefixed = ids.filter((id) => id.toLowerCase().startsWith(q));
    const found = prefixed.length ? prefixed : ids.filter((id) => id.toLowerCase().includes(q));
    if (found.length === 1) return found[0]!;
    if (found.length === 0) {
        throw new IdError(`No prompt id matches "${query}". Every id is listed in ts/prompt-ledger.json.`, []);
    }
    throw new IdError(`"${query}" matches ${found.length} prompts; give more of the id:\n  ${found.join('\n  ')}`, found);
}
