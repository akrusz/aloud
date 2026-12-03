#!/bin/bash
# A/B the silence classifiers, Jev against the shipping Haiku prompts, on a
# labelled corpus through the production request. Real TypeSafe calls, a few
# cents. npm run jev:ab in ts/ (ts/scripts/jev-ab.ts lists every flag).
#
# Usage:
#   scripts/evals/score-silence-judge.sh            every classifier, then the crisis card
#   scripts/evals/score-silence-judge.sh resume     one
#   scripts/evals/score-silence-judge.sh card       the crisis card alone: first ask and second look
#   scripts/evals/score-silence-judge.sh --runs 3   repeat each call, to show verdict flips

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts jev:ab "$@"
