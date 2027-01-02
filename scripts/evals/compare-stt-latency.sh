#!/bin/bash
# How long speech recognition makes you wait in your own sessions, GPT
# against Hybrid: the verdict first, then each stage of a turn (the request
# leaving, its upload, the service answering, the handoff) by turn length,
# platform and model. Ends with how long replies took, with Quicker responses
# on and off. Reads the timing saved sessions keep; spends nothing.
# npm run stt:latency in ts/ (ts/scripts/stt-latency/cli.ts).
#
# Usage:
#   scripts/evals/compare-stt-latency.sh               the desktop app's sessions (dev build too) and exports in ~/Downloads
#   scripts/evals/compare-stt-latency.sh <path>...     these too: a session file, an export, a CapacitorStorage.xml, or a folder
#   scripts/evals/compare-stt-latency.sh --phone       the Android app's sessions as well, over USB (a debug build)
#
# From a release build on the phone: History > Export sessions, then put the
# file in ~/Downloads.

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts stt:latency "$@"
