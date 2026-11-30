#!/bin/bash
# Render the stored voice clips that are missing or stale, the setup screen's
# lines and the voice-picker previews. Without --yes it prices the run and
# spends nothing. npm run clips:render in ts/
# (ts/server/scripts/render-voice-clips.ts lists every flag).
#
# Usage:
#   scripts/voice/render-clips.sh --dry-run   what would render and what it costs
#   scripts/voice/render-clips.sh --yes       render what is missing or stale
#   scripts/voice/render-clips.sh --trim      cut long silence after each voice, from the files, free
#   scripts/voice/render-clips.sh --voice Harper --only preview-en --force --yes   a new take of one preview

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts clips:render "$@"
