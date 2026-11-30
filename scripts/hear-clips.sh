#!/bin/bash
# Listen to the stored voice-picker previews nobody has heard yet, one at a
# time, and mark the good ones heard (ts/server/scripts/hear-preview-clips.ts).
# From anywhere in the repo: npm run clips:hear in ts/, every argument passed
# through.
#
# Usage:
#   scripts/hear-clips.sh          the unheard English takes
#   scripts/hear-clips.sh --zh     the unheard Chinese takes
#   scripts/hear-clips.sh --all    heard ones too
#   scripts/hear-clips.sh --list   no audio: what is unheard, both languages

set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"; }
for arg in "$@"; do
    case "$arg" in -h|--help) usage; exit 0 ;; esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec npm --prefix ts run clips:hear -- "$@"
