/**
 * Writes the pieces of the registry at argv[2] to argv[3] as JSON, id ->
 * hash, or id -> text when argv[4] is `texts`. history.ts runs it on an
 * earlier commit's registry, in that commit's tree and under its tsconfig.
 * argv[5], when given, is today's canned.ts copied into that tree: its pieces
 * join those the registry there does not list yet.
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { hashText } from './ledger.js';

const [registry, out, what, canned] = process.argv.slice(2);
const { promptPieces } = (await import(pathToFileURL(resolve(registry!)).href)) as typeof import('./registry.js');
const pieces = new Map((await promptPieces()).map((p) => [p.id, p.text]));
if (canned) {
    try {
        const { cannedPieces } = (await import(pathToFileURL(resolve(canned)).href)) as typeof import('./canned.js');
        for (const p of await cannedPieces()) if (!pieces.has(p.id)) pieces.set(p.id, p.text);
    } catch {
        // Then that tree's canned lines count as not there, like a module it lacks.
    }
}
writeFileSync(out!, JSON.stringify(Object.fromEntries([...pieces].map(([id, text]) => [id, what === 'texts' ? text : hashText(text)]))));
