#!/bin/bash
# Shortcut: the desktop app beside a local aloud cloud (scripts/dev/desktop-dev.sh).
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dev/desktop-dev.sh" "$@"
