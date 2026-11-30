#!/bin/bash
# Score the setup screen's judge tier on a labelled corpus through the
# production request, answers cached and spend capped by --budget. Real
# TypeSafe calls. npm run jev:setup in ts/ (ts/scripts/jev-setup.ts).
#
# Usage: scripts/evals/score-setup-judge.sh [--cache <dir>] [--budget 0.40] [--dry]
#            [--misheard-limit 150] [--out <file.json>]

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts jev:setup "$@"
