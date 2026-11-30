#!/bin/bash
# List the prompts whose text changed since ts/prompt-ledger.json was stamped,
# with the diff, for Part E of dev-docs/pre-release-checklist.md. A report: it
# always exits 0. From anywhere in the repo: npm run prompts:check in ts/,
# every argument passed through.
#
# Usage: scripts/check-prompts.sh

set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"; }
for arg in "$@"; do
    case "$arg" in -h|--help) usage; exit 0 ;; esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec npm --prefix ts run prompts:check -- "$@"
