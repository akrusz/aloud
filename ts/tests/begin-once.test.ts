import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// One begin at a time (meditation-pal-lu99). On a slow connection, Begin
// tapped again while a start was on its way brought up a whole session per
// tap, all live on one screen; and a route taken meanwhile had a session
// mount over it. Neither the setup view nor app.ts routing runs without a
// DOM harness these tests don't have, so the guards are pinned on the source.

const UI_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'src');

function withoutComments(code: string): string {
    return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const setup = withoutComments(readFileSync(join(UI_SRC, 'views', 'setup.ts'), 'utf8'));
const app = withoutComments(readFileSync(join(UI_SRC, 'app.ts'), 'utf8'));

/** A function declared at `indent`, from its keyword to its closing brace. */
function fn(code: string, name: string, indent = ''): string {
    const start = code.search(new RegExp(`\\n${indent}(async )?function ${name}\\b`));
    expect(start, name).toBeGreaterThan(0);
    const rest = code.slice(start + 1);
    const end = rest.search(new RegExp(`\\n${indent}\\}\\n`));
    expect(end, name).toBeGreaterThan(0);
    return rest.slice(0, end + indent.length + 2);
}

/** The statements of a function, with its signature dropped. */
function statements(body: string): string {
    return body.slice(body.indexOf('{\n') + 2).trim();
}

describe('the setup screen', () => {
    const begin = fn(setup, 'beginFromSetup', '    ');

    it('asks for a session in one place only, beginFromSetup', () => {
        // Begin, "begin", the welcome card's first session and a resume all
        // come through it.
        expect(setup.match(/\bonBegin\(/g)).toHaveLength(1);
        expect(begin).toContain('onBegin(');
        expect(setup).toContain("beginBtn.addEventListener('click', beginNow);");
        expect(fn(setup, 'beginNow', '    ')).toContain('beginFromSetup(');
    });

    it('drops a second begin while one is under way, before it touches anything', () => {
        expect(statements(begin).startsWith('if (beginning) return;')).toBe(true);
        const set = begin.indexOf('beginning = true;');
        expect(set).toBeGreaterThan(begin.indexOf('holdCaptureForSession()'));
        expect(begin.indexOf('onBegin(')).toBeGreaterThan(set);
    });

    it('shows Begin unavailable while a begin is under way, and gives it back after', () => {
        const update = fn(setup, 'updateBeginButton', '    ');
        expect(update).toMatch(/const disabled =\s*beginning \|\|/);
        expect(update).toContain('beginBtn.disabled = disabled;');
        expect(update).toContain("beginBtn.textContent = t(beginning ? 'Starting…' : 'Begin Session');");
        expect(begin).toMatch(/beginning = true;\s*updateBeginButton\(\);/);
        expect(begin).toMatch(/\.finally\(\(\) => \{\s*beginning = false;[\s\S]*if \(isLiveMount\(\)\) updateBeginButton\(\);/);
    });

    it('lets a spoken begin that a tap overtook leave the held mic to the tap', () => {
        const byVoice = fn(setup, 'beginByVoice', '    ');
        const yielded = byVoice.indexOf('if (beginning) return;');
        expect(yielded).toBeGreaterThan(0);
        expect(yielded).toBeLessThan(byVoice.indexOf('endCaptureHandover()'));
    });
});

describe('app.ts session starts', () => {
    const starts = ['goSession', 'goNotingSession'].map((name) => ({ name, body: fn(app, name) }));

    it('claim the one start before anything else', () => {
        for (const { name, body } of starts) {
            expect(statements(body), name).toMatch(/^const start = claimStart\(\);\s*if \(!start\) return;\s*try \{/);
            expect(body, name).toMatch(/\} finally \{\s*start\.release\(\);\s*\}/);
        }
    });

    it('give up once another route has begun, checked before each prompt and right before the mount', () => {
        for (const { name, body } of starts) {
            expect(body, name).toMatch(/start\.stale\(\) \|\| !\(await ensureMicAvailable\(/);
            expect(body, name).toMatch(/start\.stale\(\) \|\| !\(await ensureCloudAccess\(/);
            expect(body, name).toMatch(/if \(start\.stale\(\)\) return;\s*await mountLive\(/);
            expect(body, name).not.toContain('pushState');
        }
    });

    it('are made stale by every route', () => {
        for (const name of ['goSetup', 'goHistory', 'goSettings', 'goAccount']) {
            expect(statements(fn(app, name)).startsWith('routeGen++;'), name).toBe(true);
        }
        expect(fn(app, 'claimStart')).toContain('++routeGen');
    });

    it('hold any route while a session view mounts, and hand it to the session once up', () => {
        const route = fn(app, 'routeTo');
        expect(statements(route).startsWith('if (mounting) {')).toBe(true);
        const live = fn(app, 'mountLive');
        const push = live.indexOf("pushState({ view: 'session' }");
        const held = live.indexOf('mounting = pending;');
        const mount = live.indexOf('await mount().finally(');
        const leave = live.indexOf('handle.requestLeave(pending.leave)');
        expect(push).toBeGreaterThan(0);
        expect(held).toBeGreaterThan(push);
        expect(mount).toBeGreaterThan(held);
        expect(live).toMatch(/\.finally\(\(\) => \{\s*mounting = null;\s*\}\)/);
        expect(leave).toBeGreaterThan(live.indexOf('goLive(handle);'));
    });
});
