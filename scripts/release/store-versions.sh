#!/bin/bash
# What Google Play and the App Store have live, looked up now: one line per
# phone. TestFlight has no public lookup, so while iOS is not on the App Store
# it shows the last upload scripts/release/ios-archive.sh --upload made from
# this Mac. A phone's minimum app version goes no higher (Part D of
# dev-docs/pre-release-checklist.md); release.sh hands these lines to the
# pre-release check, and scripts/release/min-version.sh enforces them.
#
# Usage: scripts/release/store-versions.sh

set -e
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_args "$@"
cd "$ENTRY_ROOT"
. scripts/lib/store-versions.sh
store_versions_report
