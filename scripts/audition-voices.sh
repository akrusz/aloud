#!/bin/bash
# Build the voice audition page (ts/server/voice-previews/index.html). Paid
# synthesis, except --rebuild. From anywhere in the repo: npm run voices in
# ts/server, every argument passed through.
#
# Usage:
#   scripts/audition-voices.sh                     what we ship, as a session hears it
#   scripts/audition-voices.sh google openai ...   those sources' rosters, or all
#   scripts/audition-voices.sh --rebuild           rewrite the page from the clips on disk, no synthesis
#
# Every source and flag: the top of ts/server/scripts/preview-voices.ts.

set -euo pipefail

# Caught here, not passed on: preview-voices.ts would take --help as a plain
# run and synthesize the shipped set.
usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"; }
for arg in "$@"; do
    case "$arg" in -h|--help) usage; exit 0 ;; esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec npm --prefix ts/server run voices -- "$@"
