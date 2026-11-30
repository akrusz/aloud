#!/bin/bash
# Check the stored voice clips, the setup screen's lines and the voice-picker
# previews: exit 1 if one is missing, stale or ends in long silence, and count
# the unheard previews. Free, no provider calls. From anywhere in the repo:
# npm run clips:check in ts/ (ts/server/scripts/render-voice-clips.ts --check),
# every argument passed through.
#
# Usage: scripts/check-clips.sh [--voice <name>,...] [--only <line-id>,...]

set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"; }
for arg in "$@"; do
    case "$arg" in -h|--help) usage; exit 0 ;; esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec npm --prefix ts run clips:check -- "$@"
