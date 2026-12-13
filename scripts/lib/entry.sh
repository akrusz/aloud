# What every thin entry in a scripts/ folder does before handing over to its
# tool. Sourced by them; bash 3.2 (macOS).
#
# -h or --help anywhere prints the entry's header comment and stops. It is
# never passed on, since most tools would take it as a plain run and do work
# (prompts:stamp would stamp, preview-voices.ts would synthesize), unless the
# entry sets ENTRY_OWN_HELP=1 for a tool with a --help of its own.
#
# The tools run from their package (ts/, ts/server/), not from where the entry
# was run, so a relative path with a / in it that exists from here, or whose
# folder does, is passed as an absolute path. A bare name stays as typed and is
# read from the package, as with the npm script.
#
# An entry that sets ENTRY_THEN to a function's name runs the tool instead of
# exec'ing it, then that function from the repo root, and exits with the
# tool's status whatever the function does.

ENTRY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

entry_usage() {
    awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"
}

# $1 as the tool should see it (above).
entry_path() {
    case "$1" in
        -*|/*|*://*) printf '%s' "$1"; return ;;
        .|..|*/*) ;;
        *) printf '%s' "$1"; return ;;
    esac
    if [ -e "$1" ] || [ -d "$(dirname "$1")" ]; then
        printf '%s/%s' "$PWD" "$1"
    else
        printf '%s' "$1"
    fi
}

# Sets ENTRY_ARGS from the entry's arguments; exits on -h or --help.
entry_args() {
    local arg
    ENTRY_ARGS=()
    for arg in "$@"; do
        case "$arg" in
            -h|--help)
                [ -n "${ENTRY_OWN_HELP:-}" ] || { entry_usage; exit 0; }
                arg=--help
                ;;
        esac
        ENTRY_ARGS+=("$(entry_path "$arg")")
    done
}

entry_run() {
    local status=0
    [ -n "${ENTRY_THEN:-}" ] || exec "$@"
    "$@" || status=$?
    cd "$ENTRY_ROOT" || exit "$status"
    "$ENTRY_THEN" || true
    exit "$status"
}

# entry_npm <package dir> <npm script> "$@"
entry_npm() {
    local dir="$1" script="$2"
    shift 2
    entry_args "$@"
    cd "$ENTRY_ROOT" || exit 1
    entry_run npm --prefix "$dir" run "$script" -- ${ENTRY_ARGS[@]+"${ENTRY_ARGS[@]}"}
}

# entry_tsx <file under ts/> "$@": a script with no npm script of its own.
entry_tsx() {
    local file="$1"
    shift
    entry_args "$@"
    cd "$ENTRY_ROOT/ts" || exit 1
    entry_run npx tsx "$file" ${ENTRY_ARGS[@]+"${ENTRY_ARGS[@]}"}
}
