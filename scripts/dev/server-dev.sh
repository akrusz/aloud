#!/bin/bash
# A local aloud cloud (Hono, :8787) in watch mode, configured by
# ts/server/.env. npm run dev in ts/server.
#
# Usage: scripts/server-dev.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts/server dev "$@"
