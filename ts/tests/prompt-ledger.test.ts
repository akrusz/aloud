/**
 * The prompt ledger's rules (scripts/prompt-ledger/ledger.ts) on made-up
 * pieces. Nothing here reads the real ledger, and only the last tests run the
 * real registry, to see which pieces it marks Chinese and that every canned
 * line set is there: editing a prompt's wording never fails a test.
 */

import { describe, expect, it } from 'vitest';
import {
    adopt,
    adoptedEntry,
    alexAlone,
    compare,
    devGroups,
    differing,
    differingForAlex,
    IdError,
    isChinese,
    lastChanger,
    markDraft,
    resolveId,
    samePieces,
    stamp,
    toReview,
    ZH_PASS,
    type Ledger,
    type Piece,
    type Touch,
} from '../scripts/prompt-ledger/ledger.js';
import { promptPieces } from '../scripts/prompt-ledger/registry.js';

const piece = (id: string, hash: string, reach: Piece['reach'] = 'session'): Piece => ({ id, reach, file: 'ts/a.ts', hash });
const zhPiece = (id: string, hash: string, reach: Piece['reach'] = 'session'): Piece => ({ ...piece(id, hash, reach), language: 'zh-CN' });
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

    it('makes changed and new pieces draft unless Alex verified them in the stamp or his own commit changed them', () => {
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

    it('takes his answer over his own commit, with no note', () => {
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

    it('remembers where a changed draft\'s earlier text can be read, through later stamps, until he verifies it', () => {
        const first = stamp(null, [piece('a', '1'), piece('b', '2')], at('s1'));
        const second = stamp(first, [piece('a', '9'), piece('b', '2'), piece('n', '5')], at('s2'));
        expect(second.pieces.a).toMatchObject({ status: 'draft', changedFrom: 's1' });
        expect(second.pieces.n?.changedFrom).toBeUndefined();
        // Left draft, then changed again, then left again: still against s1.
        const third = stamp(second, [piece('a', '9'), piece('b', '2'), piece('n', '6')], at('s3'));
        expect(third.pieces.a?.changedFrom).toBe('s1');
        expect(third.pieces.n?.changedFrom).toBeUndefined();
        const fourth = stamp(third, [piece('a', '8'), piece('b', '2'), piece('n', '6')], at('s4'));
        expect(fourth.pieces.a?.changedFrom).toBe('s1');
        const fifth = stamp(fourth, [piece('a', '8'), piece('b', '2'), piece('n', '6')], at('s5'), ['a']);
        expect(fifth.pieces.a).toEqual({ hash: '8', reach: 'session', file: 'ts/a.ts', status: 'verified' });
    });

    it('keeps an unchanged piece as it was, note included, and drops a removed one', () => {
        const first = stamp(null, [piece('a', '1'), piece('b', '2')], at('s1'));
        const own = stamp(first, [piece('a', '3'), piece('b', '2')], at('s2'), [], { a: 'e9cb770b21e10d7c' });
        const next = stamp(own, [piece('a', '3')], at('s3'));
        expect(next.pieces.a).toMatchObject({ status: 'verified', note: "Alex's commit e9cb770b" });
        expect(next.pieces.b).toBeUndefined();
    });
});

describe('parked', () => {
    // A Chinese piece and its English twin, side by side through each case.
    const first = stamp(null, [piece('a/en', '1'), zhPiece('a/zh-CN', '2'), zhPiece('b/zh-CN', '3')], at('aaaaaaaa1111'));

    it('parks a new or changed Chinese piece where an English one would be draft', () => {
        const next = stamp(first, [piece('a/en', '9'), zhPiece('a/zh-CN', '8'), zhPiece('b/zh-CN', '3'), piece('n/en', '5'), zhPiece('n/zh-CN', '6')], at('s2'));
        expect(next.pieces['a/en']).toEqual({ hash: '9', reach: 'session', file: 'ts/a.ts', status: 'draft', changedFrom: 'aaaaaaaa1111' });
        expect(next.pieces['a/zh-CN']).toEqual({ hash: '8', reach: 'session', file: 'ts/a.ts', status: 'parked', changedFrom: 'aaaaaaaa1111' });
        expect(next.pieces['b/zh-CN']?.status).toBe('baseline');
        expect(next.pieces['n/en']?.status).toBe('draft');
        expect(next.pieces['n/zh-CN']).toEqual({ hash: '6', reach: 'session', file: 'ts/a.ts', status: 'parked' });
    });

    it('verifies a Chinese piece by his own commit or his answer, as an English one', () => {
        const next = stamp(first, [piece('a/en', '9'), zhPiece('a/zh-CN', '8'), zhPiece('b/zh-CN', '7')], at('s2'), ['b/zh-CN'], {
            'a/zh-CN': 'e9cb770b21e10d7c',
        });
        expect(next.pieces['a/zh-CN']).toMatchObject({ status: 'verified', note: "Alex's commit e9cb770b" });
        expect(next.pieces['b/zh-CN']).toEqual({ hash: '7', reach: 'session', file: 'ts/a.ts', status: 'verified' });
        expect(next.pieces['a/en']?.status).toBe('draft');
    });

    it('keeps a parked piece parked through later stamps, changed again or not, still against the text it had before', () => {
        const verified = stamp(first, [piece('a/en', '1'), zhPiece('a/zh-CN', '2'), zhPiece('b/zh-CN', '3')], at('bbbbbbbb2222'), ['a/zh-CN']);
        const second = stamp(verified, [piece('a/en', '1'), zhPiece('a/zh-CN', '8'), zhPiece('b/zh-CN', '3')], at('s3'));
        expect(second.pieces['a/zh-CN']).toMatchObject({ status: 'parked', changedFrom: 'bbbbbbbb2222', note: 'was verified at bbbbbbbb, changed since' });
        const third = stamp(second, [piece('a/en', '1'), zhPiece('a/zh-CN', '7'), zhPiece('b/zh-CN', '3')], at('s4'));
        expect(third.pieces['a/zh-CN']).toMatchObject({ status: 'parked', hash: '7', changedFrom: 'bbbbbbbb2222' });
        const fourth = stamp(third, [piece('a/en', '1'), zhPiece('a/zh-CN', '7'), zhPiece('b/zh-CN', '3')], at('s5'));
        expect(fourth.pieces['a/zh-CN']).toEqual(third.pieces['a/zh-CN']);
    });

    it('parks a Chinese piece an older ledger left draft, and turns a parked one the registry no longer marks Chinese to draft', () => {
        const old: Ledger = {
            ...first,
            pieces: { ...first.pieces, 'a/zh-CN': { ...first.pieces['a/zh-CN']!, status: 'draft' }, 'b/zh-CN': { ...first.pieces['b/zh-CN']!, status: 'parked' } },
        };
        const next = stamp(old, [piece('a/en', '1'), zhPiece('a/zh-CN', '2'), piece('b/zh-CN', '3')], at('s2'));
        expect(next.pieces['a/zh-CN']?.status).toBe('parked');
        expect(next.pieces['b/zh-CN']?.status).toBe('draft');
    });

    const now = [piece('a/en', '9'), zhPiece('a/zh-CN', '8'), zhPiece('b/zh-CN', '3'), piece('persona/zh-sitter', '4', 'dev'), zhPiece('d/zh-CN', '6', 'support')];
    const next = stamp(first, now, at('s2'));

    it('leaves parked pieces out of every walk but the zh pass, and out of the dev groups', () => {
        expect(toReview(next, first).map((r) => r.id)).toEqual(['a/en']);
        expect(toReview(next, first, ['zh-cn']).map((r) => r.id)).toEqual([]);
        expect(toReview(next, first, ['sitter']).map((r) => r.id)).toEqual(['persona/zh-sitter']);
        expect(devGroups(next)).toEqual([{ group: 'persona', drafts: 1 }]);
    });

    it('walks only the parked pieces for zh, whatever their ids, and those besides the drafts other parts choose', () => {
        expect(toReview(next, first, [ZH_PASS]).map((r) => [r.id, r.since])).toEqual([
            ['a/zh-CN', 'changed'],
            ['d/zh-CN', 'new'],
        ]);
        expect(toReview(next, first, ['ZH']).map((r) => r.id)).toEqual(['a/zh-CN', 'd/zh-CN']);
        expect(toReview(next, first, ['zh', 'a/en']).map((r) => r.id)).toEqual(['a/en', 'a/zh-CN', 'd/zh-CN']);
    });

    it('verifies the parked pieces he passes in the zh pass and keeps the rest parked', () => {
        const answered = stamp(first, now, at('s2'), ['d/zh-CN']);
        expect(answered.pieces['d/zh-CN']).toEqual({ hash: '6', reach: 'support', file: 'ts/a.ts', status: 'verified' });
        expect(answered.pieces['a/zh-CN']?.status).toBe('parked');
        expect(answered.pieces['a/en']?.status).toBe('draft');
        expect(toReview(answered, first, [ZH_PASS]).map((r) => r.id)).toEqual(['a/zh-CN']);
    });

    it('records parked pieces in a restamp without counting them as changes for Alex', () => {
        const onlyZh = stamp(first, [piece('a/en', '1'), zhPiece('a/zh-CN', '8'), zhPiece('b/zh-CN', '3')], at('s2'));
        expect(differing(first, onlyZh)).toEqual(['a/zh-CN']);
        expect(differingForAlex(first, onlyZh)).toEqual([]);
        expect(samePieces(first, onlyZh)).toBe(false);
        const gone = stamp(onlyZh, [piece('a/en', '1'), zhPiece('b/zh-CN', '3')], at('s3'));
        expect(differingForAlex(onlyZh, gone)).toEqual([]);
        expect(differingForAlex(first, next)).toEqual(['a/en', 'persona/zh-sitter']);
    });

    it('marks a Chinese piece parked, not draft', () => {
        expect(markDraft(first, 'b/zh-CN', zhPiece('b/zh-CN', '3')).pieces['b/zh-CN']).toMatchObject({ status: 'parked', hash: '3' });
        expect(markDraft(first, 'a/en', piece('a/en', '1')).pieces['a/en']?.status).toBe('draft');
    });
});

describe('adopt', () => {
    // A ledger stamped before the registry listed the a/ and b/ pieces.
    const ledger = stamp(null, [piece('x', '1'), piece('y', '2')], at('s1'));
    const current = [piece('x', '1'), piece('a/en', '3'), zhPiece('a/zh-CN', '4'), piece('y', '9'), piece('b/en', '5'), piece('c/en', '6'), piece('n/en', '7')];
    const facts = { cutoff: 'cccccccc1111' };

    it('records English unchanged since the cutoff as baseline, or verified with a note once Alex says he has heard it', () => {
        expect(adoptedEntry(piece('a/en', '3'), { ...facts, before: '3' })).toEqual({ hash: '3', reach: 'session', file: 'ts/a.ts', status: 'baseline' });
        expect(adoptedEntry(piece('a/en', '3'), { ...facts, before: '3' }, '2026-12-17')).toEqual({
            hash: '3',
            reach: 'session',
            file: 'ts/a.ts',
            status: 'verified',
            note: 'heard in the app, adopted 2026-12-17',
        });
    });

    it('records English changed since as draft against its text at the cutoff, or whole where it is new, unless his own commit changed it', () => {
        expect(adoptedEntry(piece('b/en', '5'), { ...facts, before: '2' }, '2026-12-17')).toEqual({
            hash: '5',
            reach: 'session',
            file: 'ts/a.ts',
            status: 'draft',
            changedFrom: 'cccccccc1111',
        });
        expect(adoptedEntry(piece('n/en', '7'), facts, '2026-12-17')).toEqual({ hash: '7', reach: 'session', file: 'ts/a.ts', status: 'draft' });
        expect(adoptedEntry(piece('c/en', '6'), { ...facts, before: '2', own: 'e9cb770b21e10d7c' }, '2026-12-17')).toMatchObject({
            status: 'verified',
            note: "Alex's commit e9cb770b",
        });
    });

    it('parks all 中文, unchanged, changed or his own', () => {
        expect(adoptedEntry(zhPiece('a/zh-CN', '4'), { ...facts, before: '4' }, '2026-12-17')).toEqual({ hash: '4', reach: 'session', file: 'ts/a.ts', status: 'parked' });
        expect(adoptedEntry(zhPiece('a/zh-CN', '4'), { ...facts, before: '1', own: 'e9cb770b21e10d7c' })?.status).toBe('parked');
    });

    const entries = Object.fromEntries(current.map((p) => [p.id, adoptedEntry(p, { ...facts, before: p.id === 'b/en' ? '2' : p.hash }, '2026-12-17')]));
    const adopted = adopt(ledger, current, entries);

    it('adds the pieces the ledger lacks after the piece before them, and leaves every other entry and the stamp as they were', () => {
        expect(Object.keys(adopted.pieces)).toEqual(['x', 'a/en', 'a/zh-CN', 'y', 'b/en', 'c/en', 'n/en']);
        expect(adopted.pieces.x).toBe(ledger.pieces.x);
        expect(adopted.pieces.y).toEqual({ hash: '2', reach: 'session', file: 'ts/a.ts', status: 'baseline' });
        expect([adopted.stampedAt, adopted.stampedOn]).toEqual([ledger.stampedAt, ledger.stampedOn]);
        expect(adopt(adopted, current, { x: { ...entries['a/en']!, status: 'draft' } })).toEqual(adopted);
    });

    it('holds through the next stamp: what it adopted is neither new nor changed, and only its drafts wait', () => {
        const d = compare(adopted, current);
        expect([...d.changed, ...d.added].map((p) => p.id)).toEqual(['y']);
        const next = stamp(adopted, current, at('s2'));
        for (const id of ['a/en', 'a/zh-CN', 'b/en', 'c/en', 'n/en']) expect(next.pieces[id]).toEqual(adopted.pieces[id]);
        expect(toReview(next, adopted).map((r) => [r.id, r.since, r.entry.changedFrom])).toEqual([
            ['y', 'changed', 's1'],
            ['b/en', 'earlier', 'cccccccc1111'],
        ]);
        expect(toReview(next, adopted, [ZH_PASS]).map((r) => r.id)).toEqual(['a/zh-CN']);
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

describe('toReview', () => {
    const first = stamp(null, [piece('a', '1'), piece('b', '2', 'support'), piece('c', '3', 'dev'), piece('d', '4')], at('aaaaaaaa1111'));
    // The ledger before: b and c left draft, a and d baseline.
    const prev: Ledger = {
        ...first,
        pieces: { ...first.pieces, b: { ...first.pieces.b!, status: 'draft' }, c: { ...first.pieces.c!, status: 'draft' } },
    };
    const now = [piece('r', '9', 'dev'), piece('c', '3', 'dev'), piece('b', '2', 'support'), piece('a', '7'), piece('d', '4'), piece('n', '5')];
    const next = stamp(prev, now, at('s2'));

    it('walks the session and support pieces that would be draft, session first, unchanged drafts included', () => {
        expect(toReview(next, prev).map((r) => [r.id, r.since])).toEqual([
            ['a', 'changed'],
            ['n', 'new'],
            ['b', 'earlier'],
        ]);
    });

    it('leaves out what his own commit verifies and what stays baseline', () => {
        const own = stamp(prev, now, at('s2'), [], { a: 'e9cb770b21e10d7c' });
        expect(toReview(own, prev).map((r) => r.id)).toEqual(['n', 'b']);
    });

    it('with id parts, walks the drafts of any reach whose id holds one, ignoring case', () => {
        const ids = ['prompts/NOTE', 'rubric/1a', 'rubric/12', 'persona/calm'];
        const ledger = stamp(null, ids.map((id) => piece(id, '1', id.startsWith('prompts') ? 'session' : 'dev')), at('s1'));
        const drafts = stamp(ledger, ids.map((id) => piece(id, '2', id.startsWith('prompts') ? 'session' : 'dev')), at('s2'));
        expect(toReview(drafts, ledger, ['RUBRIC']).map((r) => r.id)).toEqual(['rubric/1a', 'rubric/12']);
        expect(toReview(drafts, ledger, ['note', 'calm']).map((r) => r.id)).toEqual(['prompts/NOTE', 'persona/calm']);
        expect(toReview(drafts, ledger, ['nothing']).map((r) => r.id)).toEqual([]);
    });

    it('with groups, walks the dev drafts whose id begins with one, and id parts besides', () => {
        const ids = ['soak/one', 'soak-judge/held', 'soak/two', 'rubric/1a', 'soak/session'];
        const reach = (id: string): Piece['reach'] => (id === 'soak/session' ? 'session' : 'dev');
        const ledger = stamp(null, ids.map((id) => piece(id, '1', reach(id))), at('s1'));
        const drafts = stamp(ledger, ids.map((id) => piece(id, '2', reach(id))), at('s2'));
        expect(toReview(drafts, ledger, [], ['soak']).map((r) => r.id)).toEqual(['soak/one', 'soak/two']);
        expect(toReview(drafts, ledger, ['1A'], ['soak-judge']).map((r) => r.id)).toEqual(['soak-judge/held', 'rubric/1a']);
    });

    it('has nothing to walk on the first stamp', () => {
        expect(toReview(first, null)).toEqual([]);
    });

    it('with his answers, stamps y as verified and the rest as they would be', () => {
        const answered = stamp(prev, now, at('s2'), ['a', 'b'], { r: '0054251c69fa5c29' });
        expect(answered.pieces.a).toEqual({ hash: '7', reach: 'session', file: 'ts/a.ts', status: 'verified' });
        expect(answered.pieces.b).toEqual({ hash: '2', reach: 'support', file: 'ts/a.ts', status: 'verified' });
        expect(answered.pieces.n).toEqual({ hash: '5', reach: 'session', file: 'ts/a.ts', status: 'draft' });
        expect(answered.pieces.c?.status).toBe('draft');
        expect(answered.pieces.d?.status).toBe('baseline');
        expect(answered.pieces.r).toMatchObject({ status: 'verified', note: "Alex's commit 0054251c" });
    });
});

describe('devGroups', () => {
    it('counts the dev drafts by the id before its first /, in the ledger\'s order', () => {
        const ids = ['rubric/1a', 'soak-judge/held', 'rubric/12', 'persona/calm', 'soak/one', 'rubric/13', 'audition', 'prompts/NOTE', 'persona/kept'];
        const reach = (id: string): Piece['reach'] => (id.startsWith('prompts') ? 'session' : 'dev');
        const ledger = stamp(null, ids.map((id) => piece(id, '1', reach(id))), at('s1'));
        // All but persona/kept changed: it stays baseline, and the session draft is not dev.
        const next = stamp(ledger, ids.map((id) => piece(id, id === 'persona/kept' ? '1' : '2', reach(id))), at('s2'));
        expect(devGroups(next)).toEqual([
            { group: 'rubric', drafts: 3 },
            { group: 'soak-judge', drafts: 1 },
            { group: 'persona', drafts: 1 },
            { group: 'soak', drafts: 1 },
            { group: 'audition', drafts: 1 },
        ]);
        expect(devGroups(ledger)).toEqual([]);
    });
});

describe('samePieces', () => {
    const ledger = stamp(null, [piece('a', '1'), piece('b', '2')], at('s1'));

    it('stands on differing, which names each piece changed, added or gone', () => {
        const next = stamp(ledger, [piece('a', '1'), piece('b', '3'), piece('c', '4')], at('s2'));
        expect(differing(ledger, next)).toEqual(['b', 'c']);
        expect(differing(next, ledger)).toEqual(['b', 'c']);
        expect(differing(null, ledger)).toEqual(['a', 'b']);
        expect(differing(ledger, stamp(ledger, [piece('a', '1'), piece('b', '2')], at('s2')))).toEqual([]);
    });

    it('ignores the stamp and the order of the pieces', () => {
        expect(samePieces(ledger, stamp(ledger, [piece('b', '2'), piece('a', '1')], at('s2')))).toBe(true);
    });

    it('sees a changed status, hash or note, a piece gone or added, and no ledger before', () => {
        expect(samePieces(ledger, stamp(ledger, [piece('a', '1'), piece('b', '2')], at('s2'), ['a']))).toBe(false);
        expect(samePieces(ledger, stamp(ledger, [piece('a', '1'), piece('b', '3')], at('s2')))).toBe(false);
        expect(samePieces(ledger, stamp(ledger, [piece('a', '1')], at('s2')))).toBe(false);
        expect(samePieces(ledger, stamp(ledger, [piece('a', '1'), piece('b', '2'), piece('c', '3')], at('s2')))).toBe(false);
        expect(samePieces(ledger, { ...ledger, pieces: { ...ledger.pieces, a: { ...ledger.pieces.a!, note: 'x' } } })).toBe(false);
        expect(samePieces(null, ledger)).toBe(false);
    });
});

describe('markDraft', () => {
    const ledger: Ledger = stamp(null, [piece('a', '1')], at('s1'));

    it('keeps the stamped text, so a change since still shows', () => {
        expect(markDraft(ledger, 'a', piece('a', '5')).pieces.a).toMatchObject({ status: 'draft', hash: '1' });
    });

    it('takes the current text for a piece the ledger lacks', () => {
        expect(markDraft(ledger, 'b', piece('b', '6')).pieces.b).toMatchObject({ status: 'draft', hash: '6' });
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

describe('the registry', () => {
    const pieces = promptPieces();

    // A piece written in Chinese must say so, or an agent's change to it
    // would wait for Alex instead of being parked (registry.ts, `add`).
    it('marks Chinese every piece written mostly in Chinese, and no other', async () => {
        // Row keys (`slower: `) and stand-ins ({name}) are not the line.
        const words = (text: string): string => text.replace(/^[\w ,-]+: /gm, '').replace(/\{\w+\}/g, '').replace(/\s/g, '');
        const han = (text: string): number => (words(text).match(/\p{Script=Han}/gu) ?? []).length / Math.max(1, words(text).length);
        const written = (await pieces).filter((p) => han(p.text) > 0.5).map((p) => p.id);
        expect((await pieces).filter(isChinese).map((p) => p.id)).toEqual(written);
        expect(written).toContain('prompts/FIRST_SESSION_INTRO/zh-CN');
        expect(written).toContain('session-intros/unwind/zh-CN');
        expect(written).toContain('canned/COMMAND_LINES/zh-CN');
    });

    // canned.ts reads each set by name, untyped, so a renamed constant would
    // drop its piece without a word.
    it('lists every canned line set, English and 中文', async () => {
        const canned = (await pieces).filter((p) => p.id.startsWith('canned/')).map((p) => p.id);
        const both = [
            'EMPTY_REPLY_FALLBACKS',
            'RESUME_FALLBACKS',
            'CLAUDE_STALLED_APOLOGIES',
            'HOLD_REENTRY_LINES',
            'COMMON_OPENERS',
            'MINIMAL_OPENERS',
            'FOCUS_OPENERS',
            'QUALITY_OPENERS',
            'TIMER_APPROACH_FALLBACKS',
            'TIMER_COMPLETION_FALLBACKS',
            'TIMER_CLOSE_FALLBACKS',
            'FELT_SENSE_OPENERS',
            'OUTCOME_CHAIN_OPENERS',
            'NOTING_STATIC_OPENERS',
            'CREDITS_LOW_LINES',
            'COMMAND_LINES',
        ];
        expect(canned).toEqual([
            ...both.flatMap((name) => [`canned/${name}/en`, `canned/${name}/zh-CN`]),
            'canned/SETUP_LINES/en',
            'canned/SETUP_LINES/tour/en',
            'canned/SETUP_LINES/zh-CN',
            'canned/SETUP_LINES/tour/zh-CN',
            'canned/PREVIEW_PHRASE/en',
            'canned/PREVIEW_PHRASE/zh-CN',
            'canned/CANNED_MESSAGES/en',
            'canned/model-switch/en',
        ]);
        const answers = (await pieces).find((p) => p.id === 'canned/SETUP_LINES/zh-CN')?.text ?? '';
        expect(answers).toMatch(/^timer-set, other lengths: \S/m);
        expect(answers).toMatch(/^model-set, a voice that synthesizes: \S/m);
    });
});
