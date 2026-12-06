/**
 * How long speech recognition makes you wait in your own sessions, GPT
 * against Hybrid, from the timing each saved session keeps
 * (SessionState.sttTiming). Leads with the verdict; detail after.
 *
 *   scripts/evals/compare-stt-latency.sh               the desktop app's sessions (dev build too) and exports in ~/Downloads
 *   scripts/evals/compare-stt-latency.sh <path>...     these too: a session file, an export, a CapacitorStorage.xml, or a folder
 *   scripts/evals/compare-stt-latency.sh --phone       the Android app's sessions as well, over USB (a debug build)
 *
 * Phone sessions from a release build: History > Export sessions on the
 * phone, then put the file in ~/Downloads (or pass its path).
 *
 * Reads only, and prints numbers, never what was said.
 */

import { defaultSources, pathSource, pullPhoneStorage, readSessions } from './sources.js';
import { formatReport } from './report.js';

const args = process.argv.slice(2);
const phone = args.includes('--phone');
const paths = args.filter((a) => a !== '--phone');
const unknown = paths.filter((a) => a.startsWith('-'));
if (unknown.length > 0) {
    console.error(`Unknown option ${unknown.join(' ')}. See scripts/evals/compare-stt-latency.sh --help.`);
    process.exit(2);
}

const texts: Array<{ label: string; text: string }> = [];
if (phone) {
    const pulled = pullPhoneStorage();
    if ('error' in pulled) {
        console.error(
            `Could not read the phone over USB: ${pulled.error}\n` +
                'That needs a debug build plugged in with USB debugging on. From a release build, use ' +
                'History > Export sessions on the phone and put the file in ~/Downloads.'
        );
        process.exit(1);
    }
    texts.push({ label: 'phone over USB', text: pulled.text });
}

const read = readSessions([...defaultSources(), ...paths.map(pathSource)], texts);
console.log(formatReport(read.sessions, read));
