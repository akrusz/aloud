/**
 * scripts/voice-loop-check.mjs runs its own-key sessions on CHECKED_MODEL, and
 * its stepping-out scenario sees no trouble check unless wantsTroubleCheck
 * names that model. The script takes fifteen minutes and a dev server, so a
 * model leaving the list is caught here instead.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { wantsTroubleCheck } from '../src/facilitation/stepping-out.js';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '../scripts/voice-loop-check.mjs');

describe('voice-loop-check.mjs', () => {
    it('runs its own-key sessions on a model that gets the trouble check', () => {
        const model = /^const CHECKED_MODEL = '([^']+)';$/m.exec(readFileSync(SCRIPT, 'utf8'))?.[1];
        expect(model, 'CHECKED_MODEL not found in the script').toBeTruthy();
        expect(
            wantsTroubleCheck('openai', model!),
            `${model} is no longer in CHECKED_MODELS (stepping-out.ts): give the script another model from that list`
        ).toBe(true);
    });
});
