#!/bin/bash
# Write the lead-in a new stepping-out fixture needs for its mid-session copy,
# or one for any other fixture (by its full id, like lands/two-things), one
# line at a time: you give the meditator's lines, Opus (on the subscription)
# gives the facilitator's from the real prompt. Prints the entry to paste into
# LEAD_INS or ORDINARY_LEAD_INS in ts/evals/fixtures.ts. npm run evals:lead-in in ts/
# (ts/evals/lead-in.ts).
#
# Usage:
#   scripts/evals/write-lead-in.sh <fixture>                      the opening line
#   scripts/evals/write-lead-in.sh <fixture> "what they say next"  that line, then the reply
#   scripts/evals/write-lead-in.sh <fixture> --show               where it stands, no call

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts evals:lead-in "$@"
