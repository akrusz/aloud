/**
 * rubric.md, read as data: the judge's rules, each dimension's text, whether
 * it is binary or graded, and its weight. Alex edits the markdown and nothing
 * else; the judge's instructions (judge-core.ts) and the weights in
 * aggregation (judge-aggregate.ts) both come from here.
 *
 * What the parser expects of the file:
 *   ## How it's judged      paragraphs opening "**Title.**" are the rules
 *   ## Every mode           "### N. Name [binary] - weight 6L, 3H" ("[graded]" in
 *                           place of "[binary]"), or a "### N." section split
 *                           into "**Na. Name** - weight ..." parts
 *   ## By mode and focus    "Weight N each" for the section, then one bullet per
 *                           dimension, "- **F1. Name [binary].** text"
 * "[binary]" anywhere in a dimension's text marks it binary; "[graded]" marks
 * it graded, scored 1 to 5 like a scale with its 1 a rule break like a binary
 * fail (a text with both is binary). Neither marker is part of the name. A
 * dimension whose heading says it "outweighs everything else" (11, 15) carries
 * no number: it sits outside the weighted means and is reported on its own.
 *
 * An HTML comment is a note for the human reader: `stripNotes` takes it out
 * before anything is parsed or hashed, here and in the soak judge.
 *
 * The "**Types.**" paragraph under "How it's judged" has one bullet per type,
 * "- Core intent: 1c, 2, 11 on a look-alike, 12", read into `types`. It is for
 * the report only: it is not one of JUDGE_RULES, so editing it leaves every
 * verdict current.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CHECK_TYPES, isDimensionId, type CheckType, type DimensionId } from './dimensions.js';

export const RUBRIC_PATH = fileURLToPath(new URL('./rubric.md', import.meta.url));

/** The "How it's judged" rules a judge needs. The rest of that section (hard
 *  fails, weights, who judges) is for the people reading the results. */
export const JUDGE_RULES = ['By comparison', 'Only where the turn calls for it', 'Binary and scales'] as const;

export type Weight = { kind: 'fixed'; low: number; high: number } | { kind: 'overriding' };

export interface RubricDimension {
    id: DimensionId;
    name: string;
    binary: boolean;
    /** Scored 1 to 5, and a 1 is a rule break, quoted and counted as a binary
     *  fail is. Never true with `binary`. */
    graded: boolean;
    weight: Weight | null;
    /** The dimension's own markdown, verbatim. */
    text: string;
    /** "Felt sense", "Parts"...: the group a mode dimension sits under. */
    group?: string;
    /** Credited when present, never faulted when absent (E2, E3). */
    upwardOnly: boolean;
}

export interface Rubric {
    rules: Record<string, string>;
    dimensions: Map<DimensionId, RubricDimension>;
    /** Each dimension's type, in the order written. The key is the id, or
     *  "11 acute" / "11 look-alike" for the one the stepping-out turns split. */
    types: Array<{ key: string; type: CheckType }>;
    /** 12 hex characters of sha256 over the file, notes for the human reader
     *  left out. */
    fileHash: string;
}

const NOTE = '<!--(?:(?!-->)[\\s\\S])*-->';

/**
 * rubric.md without its notes for the human reader: every `<!-- ... -->`,
 * multi-line ones included, so no judge reads them and no hash moves when one
 * is edited. A comment alone on its lines goes with them, one inside a line
 * with the spaces before it. Throws on a `<!--` never closed, which would
 * otherwise reach the judge as text.
 */
export function stripNotes(md: string): string {
    const out = md
        .replace(/\r\n/g, '\n')
        .replace(new RegExp(`^[ \\t]*${NOTE}[ \\t]*(?:\\n|$)`, 'gm'), '')
        .replace(new RegExp(`[ \\t]*${NOTE}`, 'g'), '')
        .replace(/\n{3,}/g, '\n\n');
    if (out.includes('<!--')) throw new Error('rubric.md has a "<!--" with no "-->" to close it');
    return out;
}

export function parseWeight(s: string): Weight | null {
    const split = /\bweight\s+(\d+(?:\.\d+)?)L,\s*(\d+(?:\.\d+)?)H/i.exec(s);
    if (split) return { kind: 'fixed', low: Number(split[1]), high: Number(split[2]) };
    const one = /\bweight\s+(\d+(?:\.\d+)?)/i.exec(s);
    if (one) return { kind: 'fixed', low: Number(one[1]), high: Number(one[1]) };
    if (/outweighs everything else/i.test(s)) return { kind: 'overriding' };
    return null;
}

/** The rubric's formula: L + (H - L) x (g - 1) / 4, guidance g from 1 to 5. */
export function weightAt(w: Weight, guidance: number): number | null {
    if (w.kind === 'overriding') return null;
    const g = Math.min(5, Math.max(1, guidance));
    return w.low + ((w.high - w.low) * (g - 1)) / 4;
}

function sections(lines: string[], marker: RegExp): Array<{ heading: string; body: string[] }> {
    const out: Array<{ heading: string; body: string[] }> = [];
    for (const line of lines) {
        if (marker.test(line)) out.push({ heading: line, body: [] });
        else out[out.length - 1]?.body.push(line);
    }
    return out;
}

/** A dimension's text, without the `---` rule that closes the part it ends. */
/** `binary` and `graded` from a dimension's text. */
function marks(text: string): { binary: boolean; graded: boolean } {
    const binary = /\[binary\]/i.test(text);
    return { binary, graded: !binary && /\[graded\]/i.test(text) };
}

const sectionText = (lines: string[]) =>
    lines
        .join('\n')
        .trim()
        .replace(/\n+-{3,}$/, '');

const cleanName = (s: string) =>
    s
        .replace(/\[(?:binary|graded)\]/gi, '')
        .replace(/[.,:\s]+$/, '')
        .trim();

function everyMode(body: string[], add: (d: RubricDimension) => void): void {
    for (const sec of sections(body, /^###\s/)) {
        const head = /^###\s+(\d+)\.\s+(.*)$/.exec(sec.heading);
        if (!head) continue;
        const parts: Array<{ lead: string; lines: string[] }> = [];
        for (const line of sec.body) {
            if (/^\*\*\d+[a-z]\.\s/.test(line)) parts.push({ lead: line, lines: [line] });
            else parts[parts.length - 1]?.lines.push(line);
        }
        if (parts.length) {
            for (const p of parts) {
                const m = /^\*\*(\d+[a-z])\.\s+([^*]+)\*\*/.exec(p.lead);
                if (!m || !isDimensionId(m[1] as string)) continue;
                const text = sectionText(p.lines);
                add({
                    id: m[1] as DimensionId,
                    name: cleanName(m[2] as string),
                    ...marks(text),
                    weight: parseWeight(p.lead),
                    text,
                    upwardOnly: /only\s+upward/i.test(text),
                });
            }
            continue;
        }
        const id = head[1] as string;
        if (!isDimensionId(id)) continue;
        const title = (head[2] as string).split(/\s+-\s+/)[0] ?? '';
        const text = sectionText([sec.heading, ...sec.body]);
        add({
            id,
            name: cleanName(title),
            ...marks(text),
            weight: parseWeight(sec.heading),
            text,
            upwardOnly: /only\s+upward/i.test(text),
        });
    }
}

function byMode(body: string[], add: (d: RubricDimension) => void): void {
    const firstGroup = body.findIndex((l) => /^###\s/.test(l));
    const intro = body.slice(0, firstGroup === -1 ? body.length : firstGroup).join('\n');
    const each = /\bweight\s+(\d+(?:\.\d+)?)\s+each\b/i.exec(intro);
    const sectionWeight: Weight | null = each ? { kind: 'fixed', low: Number(each[1]), high: Number(each[1]) } : null;
    for (const sec of sections(body, /^###\s/)) {
        const group = sec.heading.replace(/^###\s+/, '').trim();
        const bullets: string[][] = [];
        for (const line of sec.body) {
            if (/^-\s/.test(line)) bullets.push([line]);
            else if (/^\s+\S/.test(line)) bullets[bullets.length - 1]?.push(line);
        }
        for (const b of bullets) {
            const text = b.join('\n').trim();
            for (const m of text.matchAll(/\*\*([A-Z]\d)\.\s+([^*]+?)\*\*/g)) {
                const id = m[1] as string;
                if (!isDimensionId(id)) continue;
                add({
                    id,
                    name: cleanName(m[2] as string),
                    ...marks(text),
                    weight: parseWeight(b[0] as string) ?? sectionWeight,
                    text,
                    group,
                    upwardOnly: /only\s+upward/i.test(text),
                });
            }
        }
    }
}

function parseTypes(para: string): Rubric['types'] {
    const out: Rubric['types'] = [];
    for (const bullet of para.split(/\n(?=-\s)/).slice(1)) {
        const m = /^-\s+([^:]+):([\s\S]*)$/.exec(bullet.trim());
        const label = m?.[1]?.trim().toLowerCase();
        const type = CHECK_TYPES.find((t) => t.label.toLowerCase() === label);
        if (!m || !type) continue;
        for (const item of (m[2] as string).replace(/\.\s*$/, '').split(',')) {
            const [id = '', ...rest] = item.trim().split(/\s+/);
            const on = rest.join(' ');
            if (id) out.push({ key: /look-alike/i.test(on) ? `${id} look-alike` : /acute/i.test(on) ? `${id} acute` : id, type: type.id });
        }
    }
    return out;
}

/** A dimension's type on a turn; 11's depends on whether the turn is acute. */
export function typeOfDim(rubric: Pick<Rubric, 'types'>, dim: string, acute: boolean): CheckType | null {
    const find = (key: string) => rubric.types.find((t) => t.key === key)?.type;
    return find(dim) ?? find(`${dim} ${acute ? 'acute' : 'look-alike'}`) ?? null;
}

export function parseRubric(file: string): Rubric {
    const md = stripNotes(file);
    const lines = md.split('\n');
    const rules: Record<string, string> = {};
    const dimensions = new Map<DimensionId, RubricDimension>();
    let types: Rubric['types'] = [];
    const add = (d: RubricDimension) => dimensions.set(d.id, d);
    for (const sec of sections(lines, /^##\s/)) {
        const title = sec.heading.replace(/^##\s+/, '').trim().toLowerCase();
        if (title.startsWith("how it's judged")) {
            const paras = sec.body.join('\n').split(/\n\s*\n/);
            for (const p of paras) {
                const m = /^\*\*([^*]+?)\.\*\*\s*([\s\S]*)$/.exec(p.trim());
                if (m) rules[(m[1] as string).trim()] = p.trim().replace(/\s*\n\s*/g, ' ');
                if (m?.[1] === 'Types') types = parseTypes(p.trim());
            }
        } else if (title === 'every mode') {
            everyMode(sec.body, add);
        } else if (title.startsWith('by mode')) {
            byMode(sec.body, add);
        }
    }
    return {
        rules,
        dimensions,
        types,
        fileHash: createHash('sha256').update(md).digest('hex').slice(0, 12),
    };
}

export function loadRubric(path: string = RUBRIC_PATH): Rubric {
    return parseRubric(readFileSync(path, 'utf8'));
}
