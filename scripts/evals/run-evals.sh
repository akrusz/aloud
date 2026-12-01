#!/bin/bash
# Measure models on the protocol fixtures (phase 1): each model answers every
# fixture a few times and the automatic checks grade it. Hosted models cost
# money; Claude runs on the subscription; Ollama models are free and run one
# after another. ts/evals/protocol-eval.ts, through npx tsx in ts/.
#
# Usage:
#   scripts/evals/run-evals.sh                                   shipped models, 3 runs
#   scripts/evals/run-evals.sh --models gemma4-26b,gemma4-12b --label local-tiers
#   scripts/evals/run-evals.sh --all --label roster --resume     only the cells not done yet
# Then: scripts/evals/judge-evals.sh --sweep <name>, scripts/evals/report-evals.sh

set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../lib/entry.sh"
entry_tsx evals/protocol-eval.ts "$@"
