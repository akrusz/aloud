#!/bin/bash
# The web UI for a browser: Vite (:4649) and a local aloud cloud (Hono,
# :8787) as one process tree, one Ctrl-C stops both. npm run web:dev in ts/.
#
# Usage: scripts/dev/web-dev.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts web:dev "$@"
