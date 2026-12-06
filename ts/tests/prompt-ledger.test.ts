/**
 * The prompt ledger's rules (scripts/prompt-ledger/ledger.ts) on made-up
 * pieces. Nothing here reads the real ledger or the real prompts: editing a
 * prompt never fails a test.
 */

import { describe, expect, it } from 'vitest';
import {
    alexAlone,
    compare,
    IdError,
    lastChanger,
    mark,
    resolveId,
    stamp,
    type Ledger,
    type Piece,
    type Touch,
} from '../scripts/prompt-ledger/ledger.js';

const piece = (id: string, hash: string): Piece => ({ id, reach: 'session', file: 'ts/a.ts', hash });
const at = (sha: string) => ({ sha, date: '2026-11-23' });
const touch = (sha: string, hash: string | null, parentHash: string | null, alex = false): Touch => ({ sha, alexAlone: alex, hash, parentHash });

describe('compare', () => {
    it('reports changed, new and removed pieces, and nothing else', () => {
        const ledger = stamp(null, [piece('a', '1'), piece('b', '2'), piece('c', '3')], at('s1'));
        const d = compare(ledger, [piece('a', '1'), piece('b', '9'), piece('d', '4')]);
        expect(d.changed.map((p) => p.id)).toEqual(['b']);
        expect(d.added.map((p) => p.id)).toEqual(['d']);
        expect(d.removed.map((p) => p.id)).toEqual(['c']);
    });
});

describe('stamp', () => {
    it('starts every piece as baseline', () => {
        const ledger = stamp(null, [piece('a', '1'), piece('b', '2')], at('s1'));
        expect(Object.values(ledger.pieces).map((e) => e.status)).toEqual(['baseline', 'baseline']);
        expect(ledger.stampedAt).toBe('s1');
    });

    it('makes changed and new pieces draft unless Alex is named for them or his own commit changed them', () => {
        const first = stamp(null, [piece('a', '1'), piece('b', '2'), piece('c', '3'), piece('e', '5')], at('s1'));
        const next = stamp(
            first,
            [piece('a', '1'), piece('b', '9'), piece('c', '8'), piece('d', '4'), piece('e', '6'), piece('f', '7')],
            at('s2'),
            ['c'],
            { e: 'e9cb770b21e10d7c', f: '0054251c69fa5c29' }
        );
        expect(next.pieces.a?.status).toBe('baseline');
        expect(next.pieces.b?.status).toBe('draft');
        expect(next.pieces.c).toEqual({ hash: '8', reach: 'session', file: 'ts/a.ts', status: 'verified' });
        expect(next.pieces.d?.status).toBe('draft');
        expect(next.pieces.e).toMatchObject({ status: 'verified', note: "Alex's commit e9cb770b" });
        expect(next.pieces.f).toMatchObject({ status: 'verified', note: "Alex's commit 0054251c" });
    });

    it('takes a piece named verified as his word, with no note, over his own commit', () => {
        const first = stamp(null, [piece('a', '1')], at('s1'));
        const next = stamp(first, [piece('a', '2')], at('s2'), ['a'], { a: 'e9cb770b21e10d7c' });
        expect(next.pieces.a).toEqual({ hash: '2', reach: 'session', file: 'ts/a.ts', status: 'verified' });
    });

    it('sends a verified piece back to draft when its text changes, saying when it was verified', () => {
        const first = stamp(null, [piece('a', '1'), piece('b', '2')], at('aaaaaaaa1111'), ['a', 'b']);
        const next = stamp(first, [piece('a', '7'), piece('b', '8')], at('s2'));
        expect(next.pieces.a).toMatchObject({ status: 'draft', note: 'was verified at aaaaaaaa, changed since' });
        const again = stamp(next, [piece('a', '6'), piece('b', '8')], at('s3'), ['b']);
        expect(again.pieces.a?.note).toBe('was verified at aaaaaaaa, changed since');
        expect(again.pieces.b).toEqual({ hash: '8', reach: 'session', file: 'ts/a.ts', status: 'verified' });
    });

    it('keeps an unchanged piece as it was, note included, and drops a removed one', () => {
        const first = stamp(null, [piece('a', '1'), piece('b', '2')], at('s1'));
        const own = stamp(first, [piece('a', '3'), piece('b', '2')], at('s2'), [], { a: 'e9cb770b21e10d7c' });
        const next = stamp(own, [piece('a', '3')], at('s3'));
        expect(next.pieces.a).toMatchObject({ status: 'verified', note: "Alex's commit e9cb770b" });
        expect(next.pieces.b).toBeUndefined();
    });
});

describe('lastChanger', () => {
    it('is the newest commit whose hash for the piece differs from its parent', () => {
        const found = lastChanger('3', [touch('c3', '3', '3'), touch('c2', '3', '2', true), touch('c1', '2', '1')]);
        expect(found).toMatchObject({ sha: 'c2', alexAlone: true });
    });

    it('is the commit where the piece first appears', () => {
        expect(lastChanger('3', [touch('c2', '3', '3'), touch('c1', '3', null)])?.sha).toBe('c1');
    });

    it('cannot tell when the text at that commit is not the text now', () => {
        // Changed later through another file, or edited and not committed.
        expect(lastChanger('4', [touch('c2', '3', '2', true)])).toBeUndefined();
        // Changed through another file between two commits that touched this one.
        expect(lastChanger('3', [touch('c3', '3', '3'), touch('c2', '2', '1', true)])).toBeUndefined();
        expect(lastChanger('3', [touch('c2', null, null)])).toBeUndefined();
    });

    it('cannot tell when none of the commits changed it', () => {
        expect(lastChanger('3', [touch('c2', '3', '3', true), touch('c1', '3', '3', true)])).toBeUndefined();
        expect(lastChanger('3', [])).toBeUndefined();
    });
});

describe('alexAlone', () => {
    const his = { email: 'alex@example.com', parents: 1, message: 'prompt tweak\n' };

    it('is a commit with his email, one parent and no co-author', () => {
        expect(alexAlone(his, 'alex@example.com')).toBe(true);
        expect(alexAlone({ ...his, email: 'Alex@Example.com' }, 'alex@example.com')).toBe(true);
    });

    it('is not one with a co-author, another email, two parents, or when his email is unknown', () => {
        expect(alexAlone({ ...his, message: 'x\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n' }, 'alex@example.com')).toBe(false);
        expect(alexAlone({ ...his, message: 'x\n\nco-authored-by: Claude <noreply@anthropic.com>\n\nmore\n' }, 'alex@example.com')).toBe(false);
        expect(alexAlone({ ...his, email: 'bot@example.com' }, 'alex@example.com')).toBe(false);
        expect(alexAlone({ ...his, parents: 2 }, 'alex@example.com')).toBe(false);
        expect(alexAlone(his, '')).toBe(false);
    });
});

describe('mark', () => {
    const ledger: Ledger = stamp(null, [piece('a', '1')], at('s1'));

    it('records the current text as verified, and keeps the stamped text for draft', () => {
        expect(mark(ledger, 'a', 'verified', piece('a', '5')).pieces.a).toMatchObject({ status: 'verified', hash: '5' });
        expect(mark(ledger, 'a', 'draft', piece('a', '5')).pieces.a).toMatchObject({ status: 'draft', hash: '1' });
    });

    it('refuses to mark a piece that is no longer a prompt as verified', () => {
        expect(() => mark(ledger, 'a', 'verified', undefined)).toThrow(IdError);
    });
});

describe('resolveId', () => {
    const ids = ['prompts/STEPPING_OUT_FRAGMENT', 'prompts/STEPPING_OUT_NOTE', 'rubric/1a', 'rubric/13', 'jev/trouble'];

    it('takes the id itself, a unique prefix, or a unique part', () => {
        expect(resolveId(ids, 'rubric/13')).toBe('rubric/13');
        expect(resolveId(ids, 'jev/')).toBe('jev/trouble');
        expect(resolveId(ids, 'out_note')).toBe('prompts/STEPPING_OUT_NOTE');
    });

    it('refuses an ambiguous id and names the candidates', () => {
        try {
            resolveId(ids, 'STEPPING_OUT');
            expect.unreachable();
        } catch (err) {
            expect(err).toBeInstanceOf(IdError);
            expect((err as IdError).candidates).toEqual(['prompts/STEPPING_OUT_FRAGMENT', 'prompts/STEPPING_OUT_NOTE']);
            expect((err as Error).message).toContain('prompts/STEPPING_OUT_NOTE');
        }
        expect(() => resolveId(ids, 'rubric/1')).toThrow(IdError);
        expect(() => resolveId(ids, 'nothing-like-it')).toThrow(/No prompt id matches/);
    });
});
