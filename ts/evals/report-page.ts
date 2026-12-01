/**
 * The report page as one HTML string: report-page.css, the data as JSON, and
 * report-nav.ts + report-client.ts transpiled into one inline module. Apart
 * from report.ts so the tests can build the script without the aggregation's
 * imports (cost.ts reaches into the server).
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { EvalSummary } from './aggregate.js';
import type { Phase2Summary } from './judge-aggregate.js';
import type { SentPrompts } from './report-prompts.js';
import type { SoakSummary } from './soak-summary.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export interface ReportData {
    generatedAt: string;
    gitSha: string | null;
    gitDirty: boolean | null;
    evals: EvalSummary;
    phase2: Phase2Summary;
    soak: SoakSummary;
    /** What each current fixture sends (report-prompts.ts). */
    sent: SentPrompts;
}

const NAV_IMPORT = /^import\s*\{[^}]*\}\s*from\s*'\.\/report-nav\.js';\s*$/m;

/** report-nav.ts, then report-client.ts with its import of report-nav dropped:
 *  one module scope, so the two must not declare the same top-level name. */
export function clientScript(): string {
    const js = (file: string) =>
        ts.transpileModule(readFileSync(join(HERE, file), 'utf8'), {
            compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
        }).outputText;
    const client = js('report-client.ts');
    if (!NAV_IMPORT.test(client)) throw new Error('report-client.ts no longer imports report-nav.js in one statement: update clientScript()');
    const out = `${js('report-nav.ts')}\n${client.replace(NAV_IMPORT, '')}`;
    if (/^\s*import\s/m.test(out)) throw new Error('The page script would still import a module: it has to be self-contained');
    return out;
}

/** JSON inside a <script> element: nothing in it may close the element. */
function scriptSafe(json: string): string {
    return json.replace(/</g, '\\u003c');
}

export function renderPage(data: ReportData): string {
    const css = readFileSync(join(HERE, 'report-page.css'), 'utf8');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Facilitator model evals</title>
<style>
${css}
</style>
</head>
<body>
<main id="app"><p class="loading">Rendering the report...</p></main>
<script type="application/json" id="report-data">${scriptSafe(JSON.stringify(data))}</script>
<script type="module">
${clientScript()}
</script>
</body>
</html>
`;
}
