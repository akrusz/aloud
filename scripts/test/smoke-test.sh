#!/bin/bash
# The smoke suite, a signed-out first visit against a local build of this
# tree, before a release. Starts and stops its own server on spare ports,
# about 10 s, spends nothing. npm run smoke in ts/ (ts/smoke/local.mjs).
#
# Usage: scripts/smoke-test.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts smoke "$@"
