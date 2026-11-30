#!/bin/bash
# Replay a saved capture's speech clips against hosted speech-to-text models
# and compare them. Real provider calls, capped at $0.20 a run (--max-usd).
# npm run stt:replay in ts/ (ts/scripts/stt-replay.ts lists every set and
# model).
#
# Usage:
#   scripts/evals/replay-stt.sh <capture-dir> [--models openai,azure] [--set <set>]
#   scripts/evals/replay-stt.sh <capture-dir> --report --show   no calls: where models differ

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts stt:replay "$@"
