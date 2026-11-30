#!/bin/bash
# The tier-2 soak: whole sessions through the real web UI, the simulated
# meditator speaking out loud into BlackHole, in real time. Needs
# scripts/dev/web-dev.sh up, BlackHole and Chrome. npm run soak:web in ts/
# (ts/soak/browser/run.ts; dev-docs/soak-harness.md).
#
# Usage:
#   scripts/test/soak-web.sh                     the whole matrix
#   scripts/test/soak-web.sh --list | --help
#   scripts/test/soak-web.sh --scenarios=silence,mute

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
ENTRY_OWN_HELP=1 entry_npm ts soak:web "$@"
