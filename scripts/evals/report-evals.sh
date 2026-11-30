#!/bin/bash
# Build one HTML page from every eval sweep and soak run: which models are
# usable, how each did, the replies themselves. No model calls. npm run
# evals:report in ts/ (ts/evals/report.ts).
#
# Usage: scripts/evals/report-evals.sh [--out <file.html>]   default ts/evals/out/report.html

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts evals:report "$@"
