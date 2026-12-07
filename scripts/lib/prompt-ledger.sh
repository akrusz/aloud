# release.sh's look at the prompt ledger (dev-docs/pre-release-checklist.md,
# Part E), ahead of the pre-release check and again after it if that left the
# ledger with something new. It reports and offers; it never stops a release.
# Sourced from the repo root. bash 3.2 (macOS).

# What the last look printed, so a second look that finds the same says nothing.
LEDGER_SEEN=""

# The ledger's status in a few lines, in LEDGER_OUT; returns 10 when session or
# support prompts wait for him and 11 when none do and the stamp would only
# record (WAITING and STALE in ts/scripts/prompt-ledger/cli.ts).
ledger_status() {
    local code=0
    LEDGER_OUT=$(cd ts && npm run --silent prompts:status) || code=$?
    return "$code"
}

# $1 = again: a second look, silent unless it differs from the first.
ledger_step() {
    local code=0 answer
    command -v npm >/dev/null 2>&1 || return 0
    ledger_status || code=$?
    if [ "${1:-}" = again ] && [ "$LEDGER_OUT" = "$LEDGER_SEEN" ]; then
        return 0
    fi
    LEDGER_SEEN="$LEDGER_OUT"
    echo ""
    if [ "$code" != 0 ] && [ "$code" != 10 ] && [ "$code" != 11 ]; then
        echo "  The prompt ledger could not be read (scripts/prompts/check-prompts.sh shows why); carrying on."
        return 0
    fi
    printf '%s\n' "$LEDGER_OUT" | sed 's/^/  /'
    if [ "$code" = 0 ] || [ ! -t 0 ]; then
        return 0
    fi
    # With nothing waiting for him the stamp is only bookkeeping: Enter skips it.
    if [ "$code" = 10 ]; then
        printf "  Run the stamp now (q in it finishes early and keeps your answers)? [Y/n] "
        read -r answer || return 0
        case "$answer" in
            n|N) return 0 ;;
        esac
    else
        printf "  Restamp now? [y/N] "
        read -r answer || return 0
        case "$answer" in
            y|Y) ;;
            *) return 0 ;;
        esac
    fi
    scripts/prompts/stamp-prompts.sh || echo "  The stamp stopped; carrying on with the release."
    ledger_status || true
    LEDGER_SEEN="$LEDGER_OUT"
}
