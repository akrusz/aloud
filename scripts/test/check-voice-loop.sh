#!/bin/bash
# A whole session by voice through the real web UI, with a scripted recognizer
# and a mocked model: no mic, no sound, no keys. Needs scripts/dev/web-dev.sh up.
# npm run voice:check in ts/ (ts/scripts/voice-loop-check.mjs).
#
# Usage: scripts/test/check-voice-loop.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts voice:check "$@"
