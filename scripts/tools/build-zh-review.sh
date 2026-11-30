#!/bin/bash
# Write the Chinese-translation review doc, every zh string beside its English
# source, to dev-docs/zh-translation-review.md (gitignored). npm run
# zh:review-doc in ts/ (ts/scripts/zh-review.ts).
#
# Usage: scripts/tools/build-zh-review.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts zh:review-doc "$@"
