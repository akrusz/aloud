#!/bin/bash
# Render the stored voice clips that are missing or stale, the setup screen's
# lines and the voice-picker previews. Without --yes it prices the run and
# spends nothing. From anywhere in the repo: npm run clips:render in ts/
# (ts/server/scripts/render-voice-clips.ts, which lists every flag), every
# argument passed through.
#
# Usage:
#   scripts/render-clips.sh --dry-run   what would render and what it costs
#   scripts/render-clips.sh --yes       render what is missing or stale
#   scripts/render-clips.sh --trim      cut long silence after each voice, from the files, free
#   scripts/render-clips.sh --voice Harper --only preview-en --force --yes   a new take of one preview

set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"; }
for arg in "$@"; do
    case "$arg" in -h|--help) usage; exit 0 ;; esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec npm --prefix ts run clips:render -- "$@"
