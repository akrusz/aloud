#!/bin/bash
# Shortcut: restamp the prompt ledger (scripts/prompts/stamp-prompts.sh).
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/prompts/stamp-prompts.sh" "$@"
