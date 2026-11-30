#!/bin/bash
# Score the spoken-command asks on a labelled corpus through the production
# request; rerun after touching an ask, an example or a threshold. Real
# TypeSafe calls, a few cents. npm run jev:commands in ts/
# (ts/scripts/jev-commands.ts).
#
# Usage: scripts/evals/score-command-judge.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts jev:commands "$@"
