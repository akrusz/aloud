#!/bin/bash
# Shortcut: go through the draft prompts and restamp the prompt ledger
# (scripts/prompts/stamp-prompts.sh). With no arguments it shows a menu:
# Enter for the session and support prompts that wait for you, a number for a
# group of dev drafts (the eval rubric, judges, soak personas...), a for all of
# them, or part of an id (or zh, for the parked 中文 pieces). After each walk
# it shows the menu again with fresh counts; q stops. With arguments it is
# scripts/prompts/stamp-prompts.sh.
#
# Usage: scripts/stamp-prompts.sh [<id-part> ...]

. "$(dirname "${BASH_SOURCE[0]}")/lib/entry.sh"
entry_args "$@"
[ $# -gt 0 ] || set -- --choose
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/prompts/stamp-prompts.sh" "$@"
