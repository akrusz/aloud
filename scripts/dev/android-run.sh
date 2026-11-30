#!/bin/bash
# Build the web UI and run the app on a connected Android device or emulator.
# npm run cap:android:run in ts/ (require-cloud-url + ui:build + cap sync
# android + cap run android).
#
# Usage: scripts/android-run.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts cap:android:run "$@"
