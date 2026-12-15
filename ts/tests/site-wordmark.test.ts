import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

it("the site's wordmark is the app's", () => {
    expect(
        read('docs/assets/wordmark.svg') === read('ts/ui/src/assets/wordmark.svg'),
        'run scripts/assets/generate-share-cards.sh site, then page-share-card.mjs and evals-share-card.mjs beside it',
    ).toBe(true);
});
