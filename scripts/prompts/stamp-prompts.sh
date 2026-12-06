#!/bin/bash
# Restamp ts/prompt-ledger.json at HEAD on Alex's word, recording what he
# verified. A changed or new prompt that his own commit last changed is
# verified too; every other one becomes draft. npm run prompts:stamp in ts/.
# One piece without restamping:
#   npm --prefix ts run prompts:mark -- <id> verified|draft
#
# Usage: scripts/prompts/stamp-prompts.sh [--verified <id,...>]

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts prompts:stamp "$@"
