/** What's Underneath is offered in every build, labelled beta (ui/src/beta-modes.ts). */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubEnv('DEV', false);

import { cardsHTML, liveName, stepHeadsHTML } from '../ui/src/setup-steps.js';
import { setUiLang } from '../ui/src/i18n.js';

afterEach(() => {
    setUiLang('en');
});

describe("What's Underneath in a release build", () => {
    const tag = '<span class="beta-tag">(beta)</span>';

    it('has a card and a step', () => {
        expect(cardsHTML()).toContain('data-go="outcome_chain"');
        expect(stepHeadsHTML(false)).toContain('data-on="outcome_chain"');
    });

    it('is labelled on both, in a span apart from the name', () => {
        expect(cardsHTML()).toContain(`<span class="step-card-name">What&#39;s Underneath ${tag}</span>`);
        expect(stepHeadsHTML(false)).toContain(`<h1 tabindex="-1">What&#39;s Underneath ${tag}</h1>`);
        // Felt Sense and Noting are not beta.
        expect(cardsHTML().match(/beta-tag/g)).toHaveLength(1);
        expect(stepHeadsHTML(false).match(/beta-tag/g)).toHaveLength(1);
    });

    it('is not labelled in the name "Begin now" says', () => {
        expect(liveName({ mode: 'outcome_chain', selected: null, preset: false, same: false })).toBe("What's Underneath");
    });

    it('is labelled in Chinese brackets, with no space before them', () => {
        setUiLang('zh');
        expect(cardsHTML()).toContain('底下是什么<span class="beta-tag">（测试版）</span>');
    });
});
