#!/bin/bash
# The tier-1 soak: an LLM plays the meditator through whole sessions against
# the real engine, then every session is scored. Real model calls. npm run
# soak in ts/ (ts/soak/run.ts lists every flag; dev-docs/soak-harness.md).
#
# Usage:
#   scripts/test/soak.sh --battery=pre-release             the release check
#   scripts/test/soak.sh --battery=smoke --baseline=last   quick, against the last run
#   scripts/test/soak.sh --list | --list-batteries | --help

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
ENTRY_OWN_HELP=1 entry_npm ts soak "$@"
