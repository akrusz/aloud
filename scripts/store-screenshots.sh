#!/bin/bash
# Shortcut: shoot the app-store screenshots (scripts/assets/store-screenshots.mjs).
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/assets/store-screenshots.mjs" "$@"
