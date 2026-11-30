#!/bin/bash
# Listen to the stored voice-picker previews nobody has heard yet, one at a
# time, and mark the good ones heard. npm run clips:hear in ts/
# (ts/server/scripts/hear-preview-clips.ts).
#
# Usage:
#   scripts/voice/hear-clips.sh          the unheard English takes
#   scripts/voice/hear-clips.sh --zh     the unheard Chinese takes
#   scripts/voice/hear-clips.sh --all    heard ones too
#   scripts/voice/hear-clips.sh --list   no audio: what is unheard, both languages

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts clips:hear "$@"
