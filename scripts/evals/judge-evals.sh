#!/bin/bash
# The blind quality judge over an eval sweep: each fixture's replies go to a
# judge as one shuffled panel. The default judge runs on the Claude
# subscription; any other is billed. npm run evals:judge in ts/
# (ts/evals/judge.ts lists every flag).
#
# Usage:
#   scripts/evals/judge-evals.sh --sweep <name>
#   scripts/evals/judge-evals.sh --latest --every 3

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts evals:judge "$@"
