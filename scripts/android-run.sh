#!/bin/bash
# Shortcut: the app on a connected Android device (scripts/dev/android-run.sh).
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dev/android-run.sh" "$@"
