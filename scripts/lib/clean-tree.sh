# release.sh's guard against uncommitted changes, at the start of a run and
# again after the pre-release check: the bump commit must not sweep them up,
# and nothing half-fixed may ship under the tag. Untracked files don't count.
# Sourced from the repo root; ts/tests/release-clean-tree.test.ts runs the
# paths without a terminal. bash 3.2 (macOS).

# Returns once no tracked file has staged or unstaged changes. Until then it
# lists them and asks again on each Enter, so they can be committed or stashed
# in another terminal. q, end of input, or a stdin that is not a terminal:
# $1 on stderr and exit 1, so an unattended run never waits.
wait_for_clean_tree() {
    local message="$1" answer
    while ! git diff --quiet || ! git diff --cached --quiet; do
        if [ ! -t 0 ]; then
            echo "$message" >&2
            exit 1
        fi
        echo ""
        git status --short --untracked-files=no
        printf "  Uncommitted changes. Commit or stash them in another terminal, then press Enter to check again (q to quit): "
        if ! read -r answer; then
            echo ""
            echo "$message" >&2
            exit 1
        fi
        case "$answer" in
            q|Q) echo "$message" >&2; exit 1 ;;
        esac
    done
}
