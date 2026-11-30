#!/bin/bash
# What local Whisper hears of setup-screen requests in synthetic speech, scored
# against the parser, plus a false-trigger set. Rerun after touching
# setup-command.ts and commit what it rewrites. Local and free.
# ts/scripts/setup-voice/run.ts, through npx tsx in ts/.
#
# Usage:
#   scripts/evals/score-setup-voice.sh --summary-only          score the saved transcripts again
#   scripts/evals/score-setup-voice.sh --audio <scratch dir>   synthesize and transcribe what is new, then score

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_tsx scripts/setup-voice/run.ts "$@"
