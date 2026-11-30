#!/bin/bash
# Receive a phone's speech clips over USB (Settings > Developer > "Save my
# speech clips", Android debug build) in the layout scripts/evals/replay-stt.sh
# reads. Start it before the session. npm run stt:clip-sink in ts/
# (ts/scripts/stt-clip-sink.ts).
#
# Usage: scripts/evals/collect-stt-clips.sh [<out-dir>]   default .probe-data/phone-captures/

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts stt:clip-sink "$@"
