#!/bin/bash
# Replay a real saved session's moments on other models, with the prompt as it
# was sent, then blind-judge each moment with the reply really spoken as one
# more entry. Claude runs on the subscription; any other model or judge is
# billed. Output holds the session: ts/evals/out/moments/<id>/ (or under
# --out), never committed. npm run evals:replay in ts/
# (ts/evals/session-replay.ts lists every flag).
#
# Usage:
#   scripts/evals/replay-session.sh <session.json | session id> --models sonnet-5.5,opus-5.5
#   scripts/evals/replay-session.sh <session> --models sonnet-5.5 --at 12,14 --dry-run
#   scripts/evals/replay-session.sh <session> --judge          then summary.md
#   scripts/evals/replay-session.sh <session> --session-judge  the soak judge over it
#   scripts/evals/replay-session.sh <session> --help-judge     the Help question per reply

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts evals:replay "$@"
