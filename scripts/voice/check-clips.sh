#!/bin/bash
# Check the stored voice clips, the setup screen's lines and the voice-picker
# previews: exit 1 if one is missing, stale or ends in long silence, and count
# the unheard previews. Free, no provider calls. npm run clips:check in ts/
# (ts/server/scripts/render-voice-clips.ts --check).
#
# Usage: scripts/voice/check-clips.sh [--voice <name>,...] [--only <line-id>,...]

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts clips:check "$@"
