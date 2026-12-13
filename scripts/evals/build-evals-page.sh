#!/bin/bash
# Build the site's model evals page from ts/evals/site-page.md, the one file to
# edit: its words, examples, the sweeps the marks are computed from, and the
# helps marks. No model calls. npm run evals:site-page in ts/
# (ts/evals/site-page.ts; the mark rules are in ts/evals/site-marks.ts).
#
# Usage: scripts/evals/build-evals-page.sh [--preview | --check | --refresh | --marks]
#   (none)      writes the published page, docs/model-evals/index.html
#   --preview   the safe way to look: writes .probe-data/evals-page-preview/index.html,
#               which opens from disk, and leaves docs/ alone
#   --check     says whether the published page is what the build would write
#               (exit 3 when it is not); writes nothing
#   --refresh   rebuilds the published page only if the build wrote it before
#               (the eval scripts and the release run this)
#   --marks     each computed mark and the number behind it; writes nothing

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_npm ts evals:site-page "$@"
