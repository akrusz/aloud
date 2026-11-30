#!/bin/bash
# Restamp ts/prompt-ledger.json at HEAD on Alex's word, recording what he read
# and what he wrote; every other changed or new prompt becomes draft. npm run
# prompts:stamp in ts/. One piece without restamping:
#   npm --prefix ts run prompts:mark -- <id> read|edited|draft
#
# Usage: scripts/prompts/stamp-prompts.sh [--read <id,...>] [--edited <id,...>]

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts prompts:stamp "$@"
