#!/bin/bash
# Shortcut: cut a release (scripts/release/release.sh).
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/release/release.sh" "$@"
