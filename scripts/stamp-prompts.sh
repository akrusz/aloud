#!/bin/bash
# Restamp ts/prompt-ledger.json at HEAD on Alex's word, recording what he read
# and what he wrote; every other changed or new prompt becomes draft. From
# anywhere in the repo: npm run prompts:stamp in ts/, every argument passed
# through. One piece without restamping:
#   npm --prefix ts run prompts:mark -- <id> read|edited|draft
#
# Usage: scripts/stamp-prompts.sh [--read <id,...>] [--edited <id,...>]

set -euo pipefail

# Caught here, not passed on: the stamp ignores flags it doesn't know.
usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"; }
for arg in "$@"; do
    case "$arg" in -h|--help) usage; exit 0 ;; esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec npm --prefix ts run prompts:stamp -- "$@"
