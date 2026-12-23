/**
 * The operator's panel (GET /cloud/v1/admin): a static page whose parts are the
 * plain files in ./ui, read once at boot and served as they are. No build step
 * and no framework: an internal tool that must keep working with zero deploy
 * ceremony. The scripts are browser modules in JavaScript, type-checked against
 * the server's own report types (tsconfig.admin-ui.json).
 *
 * No credential is ever in the page. The operator pastes the admin token once,
 * or signs in with Google when ALOUD_ADMIN_EMAILS is set (the device then holds
 * a session JWT the admin gate honours for 7 days). Either lives in this
 * origin's localStorage and goes out as a Bearer header. Everything the page
 * does maps to a gated endpoint in routes/admin.ts.
 *
 * The Google button needs the web OAuth client id AND this server's origin
 * under "Authorized JavaScript origins" on that client in the Google console.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';

const UI_DIR = new URL('./ui/', import.meta.url);
const TYPES: Readonly<Record<string, string>> = {
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
};

const read = (name: string): string => readFileSync(new URL(name, UI_DIR), 'utf8');
const PAGE = read('panel.html');
const ASSETS: ReadonlyMap<string, { body: string; type: string }> = new Map(
    readdirSync(UI_DIR).flatMap((name) => {
        const type = TYPES[extname(name)];
        return type ? [[name, { body: read(name), type }] as const] : [];
    })
);

export function renderAdminPanel(googleClientId = ''): string {
    const id = googleClientId.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
    return PAGE.replace('__GOOGLE_CLIENT_ID__', () => id);
}

/** A script or stylesheet of the page's, by file name. */
export function adminAsset(name: string): { body: string; type: string } | undefined {
    return ASSETS.get(name);
}
