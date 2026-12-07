/**
 * The prompt ledger's rules, apart from git and the registry so they can be
 * tested on made-up pieces: what differs from the ledger, who last changed a
 * piece, which pieces a stamp asks Alex about, what a restamp or a mark
 * records, and which piece a typed id means.
 */

import { createHash } from 'node:crypto';

/** Where a prompt runs (dev-docs/prompt-writing.md, "When you touch a prompt"). */
export type Reach = 'session' | 'support' | 'dev';

/** baseline: in the app when the ledger began; draft: written or changed by
 *  an agent, not yet verified; verified: Alex answered y to it in the stamp,
 *  or his own commit last changed it. */
export type Status = 'baseline' | 'draft' | 'verified';
export const STATUSES: readonly Status[] = ['baseline', 'draft', 'verified'];
const REACHES: readonly Reach[] = ['session', 'support', 'dev'];

export interface Piece {
    id: string;
    reach: Reach;
    file: string;
    hash: string;
}

export interface Entry {
    hash: string;
    reach: Reach;
    file: string;
    status: Status;
    note?: string;
    /** On a draft whose text changed: the stamp commit at which the text it
     *  had before it became draft can still be read, which is what the stamp
     *  diffs against however many stamps it has waited through. */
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
 *  changed it (`alexOwn`: id -> sha). A piece Alex answered y to in the stamp
 *  (`verified`) is verified whatever it was. */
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
        if (prev && was && entry.status === 'draft' && was.hash !== p.hash) {
            const from = was.changedFrom ?? (was.status === 'draft' ? undefined : prev.stampedAt);
            if (from) entry.changedFrom = from;
        }
        pieces[p.id] = entry;
    }
    return { stampedAt: at.sha, stampedOn: at.date, pieces };
}

/** A piece a stamp shows Alex, and why it is draft: new since the last
 *  stamp, changed since then, or draft already and unchanged. */
export interface Review {
    id: string;
    entry: Entry;
    since: 'new' | 'changed' | 'earlier';
}

/** What a stamp asks Alex about: the pieces draft in the ledger it would
 *  write (`next`), session first, then support, then dev, each in the
 *  ledger's order. Without `parts`, those of reach session or support; with
 *  them, those of any reach whose id holds one of them, ignoring case. */
export function toReview(next: Ledger, prev: Ledger | null, parts: readonly string[] = []): Review[] {
    const wanted = parts.map((p) => p.toLowerCase()).filter(Boolean);
    const drafts = Object.entries(next.pieces).filter(
        ([id, e]) => e.status === 'draft' && (wanted.length ? wanted.some((w) => id.toLowerCase().includes(w)) : e.reach !== 'dev')
    );
    return REACHES.flatMap((reach) => drafts.filter(([, e]) => e.reach === reach)).map(([id, entry]): Review => {
        const was = prev?.pieces[id];
        return { id, entry, since: !was ? 'new' : was.hash !== entry.hash ? 'changed' : 'earlier' };
    });
}

/** Whether two ledgers record the same pieces, whatever their stamps. */
export function samePieces(a: Ledger | null, b: Ledger): boolean {
    if (!a || Object.keys(a.pieces).length !== Object.keys(b.pieces).length) return false;
    return Object.entries(b.pieces).every(([id, y]) => {
        const x = a.pieces[id];
        return x !== undefined && x.hash === y.hash && x.reach === y.reach && x.file === y.file && x.status === y.status && x.note === y.note && x.changedFrom === y.changedFrom;
    });
}

/** One piece back to draft, without a restamp. It keeps the ledger's text
 *  (`piece`'s, for one the ledger lacks), so a change since the stamp still
 *  shows. */
export function markDraft(ledger: Ledger, id: string, piece: Piece | undefined): Ledger {
    const was = ledger.pieces[id];
    const base = was ?? piece;
    if (!base) throw new IdError(`"${id}" is no longer a prompt.`, []);
    const entry: Entry = { hash: base.hash, reach: base.reach, file: base.file, status: 'draft' };
    if (was?.note) entry.note = was.note;
    if (was?.changedFrom) entry.changedFrom = was.changedFrom;
    return { ...ledger, pieces: { ...ledger.pieces, [id]: entry } };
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
