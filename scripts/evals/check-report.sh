#!/bin/bash
# Drive the eval report page in headless Chrome: built from the stored data
# and from a small dataset with gaps, it checks the first screen, every tab
# and its reload, the bar on top, About, the side panel (open, step, Esc,
# Back, focus), the hover box, a check's rule and a judge's text, replies
# under the line they answered and their transcripts, an old link and narrow
# windows. About 40 s, spends nothing, writes only to
# ts/evals/out/check-report/. npm run evals:check-report in ts/
# (ts/evals/check-report.ts).
#
# Usage: scripts/evals/check-report.sh          CHROME_PATH=... for a Chrome not installed as an app

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts evals:check-report "$@"
