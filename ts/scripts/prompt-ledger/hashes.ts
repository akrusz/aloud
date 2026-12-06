/**
 * Writes the pieces of the registry at argv[2] to argv[3] as JSON, id ->
 * hash. history.ts runs it on an earlier commit's registry, in that commit's
 * tree and under its tsconfig.
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { hashText } from './ledger.js';

const [registry, out] = process.argv.slice(2);
const { promptPieces } = (await import(pathToFileURL(resolve(registry!)).href)) as typeof import('./registry.js');
writeFileSync(out!, JSON.stringify(Object.fromEntries((await promptPieces()).map((p) => [p.id, hashText(p.text)]))));
