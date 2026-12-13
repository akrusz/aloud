# The site's model evals page, docs/model-evals/index.html, kept up to date
# with ts/evals/site-page.md and the sweeps it reads: after an eval run
# (scripts/evals/run-evals.sh, judge-evals.sh, report-evals.sh) and in
# release.sh. Both do nothing while the published page is the hand-written one
# from before the switch, and neither ever fails what called it. Sourced from
# the repo root; ts/tests/evals-page-sh.test.ts runs it against a stand-in npm.
# bash 3.2 (macOS).

EVALS_PAGE=docs/model-evals/index.html

# After an eval run: rebuild the page and say whether it changed.
evals_page_refresh() {
    local out
    if ! out=$(npm --prefix ts run --silent evals:site-page -- --refresh 2>&1); then
        printf '\n%s\n' "$out"
        echo "The model evals page could not be rebuilt (above); the eval run is not affected."
    elif [ -n "$out" ]; then
        printf '\n%s\n' "$out"
    fi
    return 0
}

# In release.sh, ahead of the pre-release check: an out-of-date page is
# rebuilt and committed alone, so the check for a clean tree after it passes.
# Never asks.
evals_page_step() {
    local out before
    command -v npm >/dev/null 2>&1 || return 0
    before=$(git hash-object "$EVALS_PAGE" 2>/dev/null || true)
    if ! out=$(npm --prefix ts run --silent evals:site-page -- --refresh 2>&1); then
        echo ""
        printf '%s\n' "$out" | sed 's/^/  /'
        echo "  The model evals page could not be rebuilt (above); carrying on."
        return 0
    fi
    [ "$(git hash-object "$EVALS_PAGE" 2>/dev/null || true)" != "$before" ] || return 0
    echo ""
    echo "  The model evals page was out of date with ts/evals/site-page.md: rebuilt and committed."
    git diff --stat -- "$EVALS_PAGE" | sed 's/^/  /'
    git commit -q -m "Site evals: the page rebuilt from site-page.md" -- "$EVALS_PAGE" ||
        echo "  The commit failed; the check for a clean tree below stops for it."
    return 0
}
