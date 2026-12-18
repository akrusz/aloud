#!/bin/bash
# Restamp ts/prompt-ledger.json at HEAD: Alex's to run, in a terminal. It
# shows each session and support prompt that would be draft (a word diff where
# it changed, else the whole text) and asks: Enter (or y) verified, n leave as
# draft, t full text, q finish early (answers so far are kept, the rest stay
# draft; Ctrl-C writes nothing). One his own commit last changed is
# verified without asking. Then it writes the ledger and commits it. Given id
# parts, it shows the draft prompts of any reach whose id holds one instead
# (`rubric` for the rubric). `zh` shows the 中文 pieces an agent wrote or
# changed: they are parked, and nothing else shows them. Without a terminal
# it writes nothing. The shortcut scripts/stamp-prompts.sh, run with no
# arguments, offers a menu instead, dev drafts by group.
# npm run prompts:stamp in ts/. One piece back to draft, without restamping:
#   npm --prefix ts run prompts:mark -- <id> draft
#
# Usage: scripts/prompts/stamp-prompts.sh [<id-part> ...]
#        scripts/prompts/stamp-prompts.sh zh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
# Not entry_npm: it would hand an id part such as jev/ over as a path.
entry_args "$@"
cd "$ENTRY_ROOT"
exec npm --prefix ts run prompts:stamp -- "$@"
