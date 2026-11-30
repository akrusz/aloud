#!/bin/bash
# Build the voice audition page (ts/server/voice-previews/index.html). Paid
# synthesis, except --rebuild. npm run voices in ts/server.
#
# Usage:
#   scripts/voice/audition-voices.sh                     what we ship, as a session hears it
#   scripts/voice/audition-voices.sh google openai ...   those sources' rosters, or all
#   scripts/voice/audition-voices.sh --rebuild           rewrite the page from the clips on disk, no synthesis
#
# Every source and flag: the top of ts/server/scripts/preview-voices.ts.

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts/server voices "$@"
