#!/bin/bash
# Build one HTML page from every eval sweep and soak run: which models are
# usable, how each did, the replies themselves. No model calls. npm run
# evals:report in ts/ (ts/evals/report.ts).
# Ends by rebuilding the site's model evals page once it is generated
# (scripts/evals/build-evals-page.sh --refresh).
#
# Usage: scripts/evals/report-evals.sh [--out <file.html>]   default ts/evals/out/report.html

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
. "$(dirname "${BASH_SOURCE[0]}")/../lib/evals-page.sh"
ENTRY_THEN=evals_page_refresh entry_npm ts evals:report "$@"
