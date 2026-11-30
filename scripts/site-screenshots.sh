#!/bin/bash
# Shortcut: re-shoot the landing page screenshots (scripts/assets/site-screenshots.mjs).
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/assets/site-screenshots.mjs" "$@"
