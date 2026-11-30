#!/bin/bash
# Shortcut: a local aloud cloud in watch mode (scripts/dev/server-dev.sh).
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dev/server-dev.sh" "$@"
