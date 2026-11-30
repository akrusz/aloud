#!/bin/bash
# Shortcut: the smoke suite against a local build (scripts/test/smoke-test.sh).
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/test/smoke-test.sh" "$@"
