/**
 * Settings' Undo compares the settings with a snapshot taken as the page opens
 * (views/settings.ts undoSnapshot).
 */

/** `entry` with whatever changed between `before` and `after` (all three
 *  undo snapshots, each `{ s, prefs }` as JSON) carried into it. */
export function absorbRepair(entry: string, before: string, after: string): string {
    type Snapshot = Record<'s' | 'prefs', Record<string, unknown>>;
    const [base, was, is] = [entry, before, after].map((json) => JSON.parse(json) as Snapshot) as [Snapshot, Snapshot, Snapshot];
    for (const part of ['s', 'prefs'] as const) {
        for (const key of new Set([...Object.keys(was[part]), ...Object.keys(is[part])])) {
            if (JSON.stringify(was[part][key]) === JSON.stringify(is[part][key])) continue;
            if (key in is[part]) base[part][key] = is[part][key];
            else delete base[part][key];
        }
    }
    return JSON.stringify(base);
}
