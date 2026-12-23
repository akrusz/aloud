#!/bin/bash
# The admin panel over made-up people, for working on it: a server in memory
# on :8799, with no keys, no .env and no database. Ctrl-C stops it.
#
# Usage: scripts/dev/admin-demo.sh [--port 8799] [--empty | --calm]
#   --empty  a server nobody has used
#   --calm   nothing out of range

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts/server admin:demo "$@"
