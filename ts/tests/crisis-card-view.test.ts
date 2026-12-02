/**
 * The crisis card on screen (ui/src/crisis-card.ts): shown in the session's
 * slot, carried to the page that follows when the session ends, gone only when
 * closed. On a stand-in DOM with just what the module touches.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    FIND_A_HELPLINE_URL,
    crisisCardHTML,
    crisisCardUp,
    dismissCrisisCard,
    parkCrisisCard,
    raiseCrisisCard,
} from '../ui/src/crisis-card.js';
import { HARD_SESSIONS_URL } from '../ui/src/legal-links.js';
import { setUiLang } from '../ui/src/i18n.js';

class FakeEl {
    children: FakeEl[] = [];
    parentNode: FakeEl | null = null;
    id = '';
    className = '';
    innerHTML = '';
    readonly attrs: Record<string, string> = {};
    readonly clicks: Array<() => void> = [];
    constructor(
        readonly tag: string,
        private readonly body: () => FakeEl
    ) {}
    setAttribute(k: string, v: string): void {
        this.attrs[k] = v;
    }
    /** Only the close button is looked up. */
    querySelector(sel: string): { addEventListener: (type: string, fn: () => void) => void } | null {
        if (sel !== '[data-crisis-close]' || !this.innerHTML.includes('data-crisis-close')) return null;
        return { addEventListener: (_type, fn) => this.clicks.push(fn) };
    }
    appendChild(child: FakeEl): FakeEl {
        child.parentNode?.removeChild(child);
        this.children.push(child);
        child.parentNode = this;
        return child;
    }
    insertBefore(child: FakeEl, ref: FakeEl): FakeEl {
        child.parentNode?.removeChild(child);
        this.children.splice(this.children.indexOf(ref), 0, child);
        child.parentNode = this;
        return child;
    }
    removeChild(child: FakeEl): void {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
    }
    remove(): void {
        this.parentNode?.removeChild(this);
    }
    get isConnected(): boolean {
        let n: FakeEl = this;
        while (n.parentNode) n = n.parentNode;
        return n === this.body();
    }
    find(id: string): FakeEl | null {
        if (this.id === id) return this;
        for (const c of this.children) {
            const hit = c.find(id);
            if (hit) return hit;
        }
        return null;
    }
}

/** body > main > #app-root > (the session view's) #crisis-card-slot */
function page(): { main: FakeEl; appRoot: FakeEl; slot: FakeEl } {
    let body: FakeEl;
    const el = (tag: string, id = ''): FakeEl => {
        const e = new FakeEl(tag, () => body);
        e.id = id;
        return e;
    };
    body = el('body');
    const main = body.appendChild(el('main'));
    const appRoot = main.appendChild(el('div', 'app-root'));
    const slot = appRoot.appendChild(el('div', 'crisis-card-slot'));
    vi.stubGlobal('document', {
        body,
        createElement: (tag: string) => el(tag),
        getElementById: (id: string) => body.find(id),
    });
    return { main, appRoot, slot };
}

const cardOf = (parent: FakeEl): FakeEl | undefined => parent.children.find((c) => c.className === 'crisis-card');

afterEach(() => {
    dismissCrisisCard();
    vi.unstubAllGlobals();
    setUiLang('en');
});

describe('the crisis card', () => {
    it('says the approved lines, with the two links and 988 as plain text', () => {
        const html = crisisCardHTML();
        expect(html).toContain("You don't have to carry this alone.");
        expect(html).toContain('If you can reach out to someone you trust, do it now.');
        expect(html).toContain(
            `In the US, call or text 988. Anywhere else: <a href="${FIND_A_HELPLINE_URL}" target="_blank" rel="noopener">findahelpline.com</a>`
        );
        expect(html).toContain(`More at <a href="${HARD_SESSIONS_URL}" target="_blank" rel="noopener">aloud.rest/hard-sessions</a>`);
        expect(html).not.toMatch(/<a[^>]*>[^<]*988/);
        expect(html).toContain('aria-label="Close"');
    });

    it('has its zh lines', () => {
        setUiLang('zh');
        const html = crisisCardHTML();
        expect(html).toContain('你不必独自承受这一切。');
        expect(html).toContain('988');
        expect(html).toContain(`href="${FIND_A_HELPLINE_URL}"`);
    });

    it('shows in the session slot, and not as a live region', () => {
        const { slot } = page();
        expect(crisisCardUp()).toBe(false);
        raiseCrisisCard(slot as unknown as HTMLElement);
        const card = cardOf(slot);
        expect(card?.tag).toBe('aside');
        expect(card?.attrs['role']).toBeUndefined();
        expect(card?.attrs['aria-live']).toBeUndefined();
        expect(crisisCardUp()).toBe(true);
    });

    it('stays put when raised again', () => {
        const { slot } = page();
        raiseCrisisCard(slot as unknown as HTMLElement);
        raiseCrisisCard(slot as unknown as HTMLElement);
        expect(slot.children).toHaveLength(1);
    });

    it('moves above the next page when the session ends, and outlives the view change', () => {
        const { main, appRoot, slot } = page();
        raiseCrisisCard(slot as unknown as HTMLElement);
        parkCrisisCard();
        const spot = main.children[0]!;
        expect(spot.id).toBe('crisis-card-page');
        expect(main.children[1]).toBe(appRoot);
        // The next view replaces the session's markup.
        appRoot.children = [];
        expect(cardOf(spot)?.isConnected).toBe(true);
        expect(crisisCardUp()).toBe(true);
    });

    it('goes to the page spot when the session view is already gone', () => {
        const { main, appRoot, slot } = page();
        appRoot.removeChild(slot);
        raiseCrisisCard(slot as unknown as HTMLElement);
        expect(cardOf(main.children[0]!)).toBeDefined();
        raiseCrisisCard(null);
        expect(main.children[0]!.children).toHaveLength(1);
    });

    it('is gone once closed, from the slot or the page', () => {
        const { main, slot } = page();
        raiseCrisisCard(slot as unknown as HTMLElement);
        const card = cardOf(slot)!;
        card.clicks.forEach((click) => click());
        expect(slot.children).toHaveLength(0);
        expect(crisisCardUp()).toBe(false);

        raiseCrisisCard(slot as unknown as HTMLElement);
        parkCrisisCard();
        cardOf(main.children[0]!)!.clicks.forEach((click) => click());
        expect(main.children[0]!.children).toHaveLength(0);
        expect(crisisCardUp()).toBe(false);
    });

    it('parks nothing when no card is up', () => {
        const { main } = page();
        parkCrisisCard();
        expect(main.children).toHaveLength(1);
    });
});
