#!/bin/bash
# List the prompts whose text changed since ts/prompt-ledger.json was stamped,
# with the diff, for Part E of dev-docs/pre-release-checklist.md. A report: it
# always exits 0. npm run prompts:check in ts/ (ts/scripts/prompt-ledger/cli.ts).
#
# Usage: scripts/prompts/check-prompts.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts prompts:check "$@"
