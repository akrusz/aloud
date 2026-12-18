#!/bin/bash
# Create a release: bump version, update README links, commit, tag, push,
# and create the GitHub release (which triggers the build workflow). Then the
# mobile builds, which CI doesn't do, and the TestFlight upload.
# Modes and prompts: scripts/release.sh --help

set -e

usage() {
    cat <<'EOF'
Usage: scripts/release.sh [mode]

Modes:
  patch      bump patch, 0.9.19 -> 0.9.20 (default)
  minor      bump minor, 0.9.19 -> 0.10.0
  major      bump major, 0.9.19 -> 1.0.0
  X.Y.Z      release an explicit version
  rc         patch bump, published as a prerelease (RC / test build); stays
             off /releases/latest, so installs don't auto-update to it
  same       re-release the current version (moves the tag); keeps the
             published notes if there's nothing new to draft from
  replace    re-release the current version with its published title and
             notes (quick fix cycle); warns if it's been out over 5 minutes
  retry      finish a release that failed after you approved it (push
             rejected, gh error, q at the wait for a clean tree): fix the
             cause (pull, commit), then retry. Reuses the approved version,
             title and notes; skips the drafting, prompts and pre-release check
  ios        iOS-only fix: archive HEAD under the version iOS is on and
             upload it to TestFlight. A new build of an already-reviewed
             version usually skips beta review. No bump, tag or GitHub
             release, so web, desktop and Play get the fixes at the next
             release. Ends on reminders and a drafted What to Test
  -h, --help show this help

Before anything else: the branch must not be behind its upstream (pull
first), and TS typecheck + the Tauri npm/crate version check + npm audit +
cargo check + cargo deny must pass.

Uncommitted changes, at the start and again after the pre-release check,
make it wait: it lists them, you commit or stash them in another terminal
and press Enter, q quits. Commits made during the second wait go through
the checks above again.

Prompts (new versions): Claude drafts a name and notes from the commits since
the last tag. Name: Enter takes the suggestion, - for none. Notes: Y use,
e edit in $EDITOR, s write your own there from an empty file, n write in gh
(at the end, after the push). A bullet for some platforms only starts with a
tag: [iOS], [Android], [Mobile], [Desktop], [Web], or several ([iOS, Web]).
GitHub shows them all; the closing what's-new blocks, one per store, keep
the untagged bullets and that store's own, tag stripped. Then the
prompt ledger: it says which prompts wait for you and offers the stamp
(scripts/prompts/stamp-prompts.sh; n skips it, q inside it finishes early
and keeps your answers). With nothing waiting but the stamp out of date
(dev prompts only, or your own edits to record) Enter skips it, y restamps.
It never blocks the release. A generated model evals page that is out of
date with ts/evals/site-page.md is rebuilt and committed on its own, without
asking. The site's share cards are redrawn and committed on their own when
they changed; a card that cannot be drawn is shown and skipped. Then the
pre-release doc check: Y run, n skip, q abort; if it leaves
items, f fixes them in a claude session here. When it recommends raising the minimum app
version aloud cloud serves, Enter writes and commits it, n leaves it. It is
handed what Play and the App Store have live, looked up just before it
(scripts/release/store-versions.sh): a phone minimum above that is refused,
and for a phone whose store could not be looked up Enter leaves it.
To raise one it did not recommend, or before a retry: scripts/release/min-version.sh.

Last, once the release is out, the mobile builds: Enter both, a App Store
only (iOS archive + TestFlight upload), p Play only (Android .aab), n neither.
The .aab goes into the Play Console by hand. With App Store picked, the iOS
version: Enter the new one, k keep iOS on the version it's on, so the build
usually skips beta review. The Xcode project remembers it, so 'ios' builds
stay on it too; the next release still counts up from the new version.

Env:
  ALOUD_RELEASE_MODEL  model for the claude CLI calls (default: opus)
EOF
}

case "${1:-}" in
    -h|--help|help) usage; exit 0 ;;
esac

IOS_ONLY=false
[ "${1:-}" = ios ] && IOS_ONLY=true

# Run from project root so relative paths (ts/, README.md) resolve
# regardless of the caller's cwd.
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
. scripts/lib/clean-tree.sh
. scripts/lib/prompt-ledger.sh
. scripts/lib/evals-page.sh
. scripts/lib/share-cards.sh
. scripts/lib/min-version.sh

# The version/title/notes approved for a release in progress, so a run that
# fails after approval can be finished by 'retry'. Lives in .git/, so it's
# never committed; cleared once the GitHub release exists.
STATE_DIR="$(git rev-parse --git-dir)/aloud-release-pending"

# Model for the claude CLI calls below (release notes, pre-release check). Pinned
# so a release doesn't depend on whatever the CLI's default happens to be;
# 'opus' is an alias that tracks the latest Opus. Override: ALOUD_RELEASE_MODEL=…
RELEASE_MODEL="${ALOUD_RELEASE_MODEL:-opus}"

# Uncommitted changes before prompting for anything
wait_for_clean_tree "Error: uncommitted changes — commit or stash first"

# Release notes draft, if one gets written below. When set, it's handed to
# `gh release create --notes-file` instead of dropping into gh's editor.
NOTES_FILE=""
cleanup_notes() { [ -n "$NOTES_FILE" ] && rm -f "$NOTES_FILE"; return 0; }
trap cleanup_notes EXIT

# Open the notes file in $EDITOR. Saving it empty means no notes, which leaves
# them to gh's editor at the end. EDITOR runs as a command line, the way git
# runs it, so a value with flags ("code --wait") works.
edit_notes() {
    sh -c "${EDITOR:-vi} \"\$1\"" sh "$NOTES_FILE"
    [ -s "$NOTES_FILE" ] || { rm -f "$NOTES_FILE"; NOTES_FILE=""; }
}

# Load the SSH key once so the fetch and the branch + tag pushes don't each
# re-prompt for the passphrase. Reuse the session agent if it already holds a
# key (the usual macOS case — loaded from the keychain, so zero prompts). Only
# when there's no usable agent do we start a throwaway one and load the key a
# single time: --apple-load-keychain pulls a keychain-saved passphrase
# silently, and --apple-use-keychain stores it on first entry so future
# releases are prompt-free. (The Apple flags are macOS-only; the || chain
# no-ops elsewhere.)
if ! ssh-add -l >/dev/null 2>&1; then
    eval "$(ssh-agent -s)" >/dev/null 2>&1
    trap 'ssh-agent -k >/dev/null 2>&1; cleanup_notes' EXIT
    ssh-add --apple-load-keychain >/dev/null 2>&1 || true
    ssh-add -l >/dev/null 2>&1 || ssh-add --apple-use-keychain 2>/dev/null || ssh-add
fi

# A branch behind its upstream fails at the push, after every prompt. Catch it
# before them.
if git rev-parse --abbrev-ref '@{u}' >/dev/null 2>&1; then
    if git fetch --quiet; then
        BEHIND=$(git rev-list --count 'HEAD..@{u}')
        if [ "$BEHIND" -gt 0 ]; then
            echo "Error: $(git branch --show-current) is ${BEHIND} commit(s) behind $(git rev-parse --abbrev-ref '@{u}') — git pull --rebase first" >&2
            exit 1
        fi
    else
        echo "  Warning: git fetch failed, can't check the branch is up to date."
    fi
fi

# TS + Rust lint (the Tauri/web stack), the only release gate
# (meditation-pal-sk8). Guarded so a missing toolchain warns rather than blocks.
# Run again after commits made during the wait for a clean tree.
run_checks() {
    if [ -f ts/package.json ]; then
        if command -v npm >/dev/null 2>&1; then
            if ! (cd ts && npm run --silent typecheck); then
                echo "Error: TS typecheck failed — fix before releasing" >&2
                exit 1
            fi
            # tauri build rejects npm/crate plugin version drift - after the tag is out.
            if [ "$IOS_ONLY" = false ] && ! node ts/scripts/check-tauri-versions.mjs; then
                exit 1
            fi
            # The npm half of the supply-chain gate (cargo deny, below, is the Rust
            # half). CI enforces it too, but only once the tag is out.
            if ! node ts/scripts/audit-gate.mjs; then
                echo "Error: npm audit found issues — fix before releasing" >&2
                exit 1
            fi
        else
            echo "  Warning: npm not found, skipping TS typecheck."
        fi
        if [ "$IOS_ONLY" = true ]; then
            : # an iOS build carries none of the Rust
        elif command -v cargo >/dev/null 2>&1; then
            if ! cargo check --manifest-path ts/src-tauri/Cargo.toml --quiet; then
                echo "Error: cargo check failed — fix before releasing" >&2
                exit 1
            fi
            # Supply-chain gate (advisories/bans/licenses/sources); enforced in CI.
            if cargo deny --version >/dev/null 2>&1; then
                # Quiet on purpose: duplicate versions are expected (deny.toml
                # only warns on them) and each one prints its whole inclusion
                # tree, thousands of lines. CI runs the check in full.
                if ! (cd ts/src-tauri && cargo deny check --hide-inclusion-graph -A duplicate); then
                    echo "Error: cargo deny found issues — fix before releasing" >&2
                    echo "  Its 'cargo update -p ...' suggestions run from ts/src-tauri." >&2
                    exit 1
                fi
            else
                echo "  Warning: cargo-deny not installed, skipping supply-chain check."
            fi
        else
            echo "  Warning: cargo not found, skipping Rust checks."
        fi
    fi
}
run_checks

# Read current version from tauri.conf.json (the source of truth)
CURRENT=$(grep -m1 '"version"' ts/src-tauri/tauri.conf.json | sed -E 's/.*"version": *"([0-9][0-9.]*)".*/\1/')
IFS='.' read -r MAJ MIN PAT <<< "$CURRENT"
# The version iOS is on: the Xcode project's MARKETING_VERSION. The bump sets
# it along with everything else, but the keep answer at the mobile prompt puts
# it back, so it can trail CURRENT.
ios_version() {
    grep -m1 'MARKETING_VERSION = ' ts/ios/App/App.xcodeproj/project.pbxproj | sed -E 's/.*MARKETING_VERSION = ([0-9.]+);.*/\1/'
}
IOS_CURRENT=$(ios_version)

# iOS-only fix. Same CFBundleShortVersionString, and export assigns the next
# build number. Everything else stays on the tag, so this never touches it.
if [ "$IOS_ONLY" = true ]; then
    TAG="v${CURRENT}"
    if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
        echo "Error: $TAG isn't tagged - an iOS-only fix rebuilds a released version" >&2
        exit 1
    fi
    # By message, not path: a real iOS fix can touch project.pbxproj too.
    SKIP_VERSION_COMMITS=(--invert-grep --grep='^ios: version ' --grep='^android: versionCode ')
    AHEAD=$(git log --format='    %h %s' "${SKIP_VERSION_COMMITS[@]}" "$TAG..HEAD")
    echo ""
    if [ -z "$AHEAD" ]; then
        printf "  Nothing new since %s. Upload the same code again? [y/N] " "$TAG"
        read -r CONT
        case "$CONT" in y|Y) ;; *) echo "  Aborted."; exit 0 ;; esac
    else
        echo "  iOS-only fix: $IOS_CURRENT from HEAD, adding what's past $TAG:"
        printf '%s\n' "$AHEAD"
        echo ""
        printf "  Archive and upload to TestFlight? [Y/n] "
        read -r CONT
        case "$CONT" in n|N) echo "  Aborted."; exit 0 ;; esac
    fi

    # Drafted now, so the archive and upload run unattended and it's on screen
    # at the end, when App Store Connect asks for it.
    WHAT_TO_TEST=""
    if [ -n "$AHEAD" ] && command -v claude >/dev/null 2>&1; then
        echo "  Drafting What to Test…"
        LOG=$(git log --format='- %s%n%b' "${SKIP_VERSION_COMMITS[@]}" "$TAG..HEAD" | head -200)
        WHAT_TO_TEST=$(claude --model "$RELEASE_MODEL" -p "Draft TestFlight 'What to Test' text for a new build of aloud v${IOS_CURRENT}, a voice meditation app. Testers already have an earlier build of this version; this one adds only these commits:

${LOG}

Write for testers, not developers: what changed and what to try. Leave out what doesn't reach the iPhone app, and never name another platform (App Store guideline 2.3.10). 1-3 lines, each one short bullet starting with '- '. Nothing else: no heading, no preamble. No em-dashes (use ' - ' or a comma). Call it a session, never a sit." </dev/null 2>/dev/null | grep '^- ' || true)
    fi

    if ! scripts/release/ios-archive.sh --version "$IOS_CURRENT"; then
        echo "  iOS archive FAILED - rerun: scripts/release.sh ios" >&2
        exit 1
    fi
    if ! scripts/release/ios-archive.sh --upload; then
        echo "  iOS upload FAILED - rerun: scripts/release/ios-archive.sh --upload" >&2
        exit 1
    fi

    echo ""
    echo "  iOS $IOS_CURRENT uploaded from $(git rev-parse --short HEAD). Once it's processed, in TestFlight:"
    echo "    - add it to the external group (it won't pick it up on its own)"
    echo "    - expire the earlier $IOS_CURRENT build, or testers can still pick it under Previous Builds"
    echo "  For later:"
    echo "    - web, desktop and Play stay on $TAG; the next release brings them these fixes"
    echo "    - in-app bug reports say v$CURRENT for every build; the tester's TestFlight app shows which"
    echo "    - this build expires $(date -v+90d '+%b %-d, %Y')"
    if [ -n "$WHAT_TO_TEST" ]; then
        echo ""
        echo "  What to Test:"
        printf '%s\n' "$WHAT_TO_TEST" | sed 's/^/    /'
    fi
    exit 0
fi

ARG="${1:-patch}"

REPLACE=false
RETRY=false
PRERELEASE=false
# Replaces an existing tag and GitHub release of the same version.
REPUBLISH=false
case "$ARG" in
    retry)
        if [ ! -f "$STATE_DIR/version" ]; then
            echo "Error: nothing to retry — no release is pending" >&2
            exit 1
        fi
        VERSION=$(cat "$STATE_DIR/version")
        TITLE=$(cat "$STATE_DIR/title")
        PRERELEASE=$(cat "$STATE_DIR/prerelease")
        if [ -s "$STATE_DIR/notes.md" ]; then
            NOTES_FILE=$(mktemp -t aloud-relnotes)
            cp "$STATE_DIR/notes.md" "$NOTES_FILE"
        fi
        RETRY=true; REPUBLISH=true ;;
    replace) VERSION="$CURRENT"; REPLACE=true; REPUBLISH=true ;;
    same)   VERSION="$CURRENT"; REPUBLISH=true ;;
    patch)  VERSION="$MAJ.$MIN.$((PAT + 1))" ;;
    rc)     VERSION="$MAJ.$MIN.$((PAT + 1))"; PRERELEASE=true ;;
    minor)  VERSION="$MAJ.$((MIN + 1)).0" ;;
    major)  VERSION="$((MAJ + 1)).0.0" ;;
    *)
        VERSION="${ARG#v}"
        if ! echo "$VERSION" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$'; then
            echo "Error: unknown mode '$ARG' — see scripts/release.sh --help" >&2
            exit 1
        fi
        if [ "$VERSION" = "$CURRENT" ]; then
            echo "Error: version is already $CURRENT (use 'same' to re-release)" >&2
            exit 1
        fi
        ;;
esac

BRANCH=$(git branch --show-current)
if [ "$BRANCH" != "main" ]; then
    echo "  Warning: releasing from '$BRANCH', not main"
fi

save_pending() {
    rm -rf "$STATE_DIR"
    mkdir -p "$STATE_DIR"
    printf '%s' "$VERSION" > "$STATE_DIR/version"
    printf '%s' "$TITLE" > "$STATE_DIR/title"
    printf '%s' "$PRERELEASE" > "$STATE_DIR/prerelease"
    if [ -n "$NOTES_FILE" ]; then cp "$NOTES_FILE" "$STATE_DIR/notes.md"; fi
}

if [ "$RETRY" = false ] && [ -f "$STATE_DIR/version" ]; then
    echo "  Note: a failed release of v$(cat "$STATE_DIR/version") is pending (scripts/release.sh retry)."
    echo "  Continuing replaces it."
fi

# The stored voice previews ship with this release's server: a note when an
# English take is unheard (scripts/voice/hear-clips.sh), never a stop.
if [ "$RETRY" = false ]; then
    UNHEARD_PREVIEWS=$(node -e '
        const m = require("./ts/server/preview-clips/manifest.json");
        const n = Object.values(m.voices).filter((v) => v.clips["preview-en"] && !v.clips["preview-en"].heard).length;
        process.stdout.write(String(n));
    ' 2>/dev/null || true)
    if [ "${UNHEARD_PREVIEWS:-0}" -gt 0 ] 2>/dev/null; then
        echo "  Note: ${UNHEARD_PREVIEWS} English voice preview take(s) not yet heard: scripts/voice/hear-clips.sh"
    fi
fi

if [ "$RETRY" = true ]; then
    echo ""
    echo "  Retry ${TITLE}  (on $BRANCH)$([ "$PRERELEASE" = true ] && echo ', prerelease')"
    if [ -n "$NOTES_FILE" ]; then sed 's/^/  /' "$NOTES_FILE"; fi
    echo ""
    printf "  Finish this release? [Y/n] "
    read -r CONT
    case "$CONT" in
        n|N) echo "  Aborted."; exit 0 ;;
    esac
elif [ "$REPLACE" = true ]; then
    # Fetch existing release title and age from GitHub
    if command -v gh >/dev/null 2>&1; then
        TITLE=$(gh release view "v${VERSION}" --json name -q .name 2>/dev/null || echo "v${VERSION}")
        # A replace deletes and re-creates the release, which would otherwise drop
        # the notes on the floor. Carry the existing body over.
        OLD_BODY=$(gh release view "v${VERSION}" --json body -q .body 2>/dev/null || echo "")
        if [ -n "$OLD_BODY" ]; then
            NOTES_FILE=$(mktemp -t aloud-relnotes)
            printf '%s\n' "$OLD_BODY" > "$NOTES_FILE"
        fi
        PUBLISHED=$(gh release view "v${VERSION}" --json publishedAt -q .publishedAt 2>/dev/null || echo "")
        if [ -n "$PUBLISHED" ]; then
            PUB_EPOCH=$(date -j -f "%Y-%m-%dT%H:%M:%SZ" "$PUBLISHED" +%s 2>/dev/null || date -d "$PUBLISHED" +%s 2>/dev/null || echo "0")
            NOW_EPOCH=$(date +%s)
            AGE_MIN=$(( (NOW_EPOCH - PUB_EPOCH) / 60 ))
            if [ "$AGE_MIN" -gt 5 ]; then
                echo ""
                echo "  v${VERSION} was published ${AGE_MIN} minutes ago."
                echo "  Users may have already downloaded it — a patch release is"
                echo "  the right move: scripts/release.sh patch"
                echo ""
                printf "  Replace anyway (not recommended)? [y/N] "
                read -r REPLY
                if [ "$REPLY" != "y" ] && [ "$REPLY" != "Y" ]; then
                    echo "  Aborted."
                    exit 0
                fi
            fi
        fi
    else
        TITLE="v${VERSION}"
    fi
    echo ""
    echo "  Replace v${VERSION}  (on $BRANCH)"
    echo "  Title: $TITLE"
    echo ""
    save_pending
else
    echo ""
    echo "  $CURRENT → $VERSION  (on $BRANCH)"
    echo ""

    # Draft the release notes from what actually landed since the last tag, so
    # the name/notes prompts below aren't a memory exercise. Cheap by
    # construction: the commit log and diffstat go in the prompt, so Claude
    # doesn't have to go spelunking. Skipped silently if anything's missing.
    # (Skipped for RCs - those publish with --generate-notes and never show
    # the drafted body, so it'd be a wasted call.)
    SUGGESTED_NAME=""
    if [ "$PRERELEASE" = false ] && command -v claude >/dev/null 2>&1 && git rev-parse "v${CURRENT}" >/dev/null 2>&1; then
        LOG=$(git log "v${CURRENT}..HEAD" --format='- %s%n%b' 2>/dev/null | head -300)
        STAT=$(git diff --stat "v${CURRENT}..HEAD" 2>/dev/null | tail -40)
        if [ -n "$LOG" ]; then
            echo "  Drafting release notes from ${CURRENT}..HEAD…"
            DRAFT=$(claude --model "$RELEASE_MODEL" -p "Draft release notes for aloud v${VERSION}, covering everything since v${CURRENT}.

Commits:
${LOG}

Diffstat:
${STAT}

Write for users of the app, not for developers: what they can now do or what stopped being broken. Group the user-visible work; generally, ignore changes that don't change behavior unless a major redesign. Read a file only if a commit message is too terse to interpret.

This is a brief overview of what's new, not detailed patch notes. About five lines is the target - fewer is better, and a release with one real change gets one bullet. Fold related work into a single bullet and leave out the small stuff rather than listing everything.

Keep it terse - these are read at a glance. Each bullet is one clause, ideally under 10 words, no trailing explanation of the mechanism. 'Fallback for STT when Silero fails' is the right length; a full sentence is too long.

The title is the release's name, so make it concise - maybe with some charm if it fits: cute or a little poetic, Title Case, five words at most and ideally two to four. Good examples: 'Clouds, Explained', 'The Quiet Part Out Loud', 'I Didn't Say That', 'Make It So'. Name the release's center of gravity, not every bullet in it.

A bullet whose change reaches only some platforms starts with a tag naming them, right after the '- ': [iOS], [Android], [Mobile] (both phone apps), [Desktop] or [Web], comma-separated for several, e.g. '- [iOS] Opening sounds play again'. Tell from the commits (an 'ios:' prefix, files under ts/ios/ or ts/src-tauri/). An untagged bullet goes to every store, so it must not name a platform.

Output exactly this shape and nothing else:
TITLE: <the name>
then a blank line, then 1-5 lines, each one short bullet starting with '- '.
No headings, no preamble, no closing note. No em-dashes (use ' - ' or a comma). Plain, concrete phrasing." </dev/null 2>/dev/null || echo "")
            SUGGESTED_NAME=$(printf '%s' "$DRAFT" | grep -m1 '^TITLE:' | sed -E 's/^TITLE: *//' || true)
            BULLETS=$(printf '%s' "$DRAFT" | grep '^- ' || true)
            if [ -n "$BULLETS" ]; then
                echo ""
                if [ -n "$SUGGESTED_NAME" ]; then
                    echo "  Suggested name: ${SUGGESTED_NAME}"
                fi
                printf '%s\n' "$BULLETS" | sed 's/^/  /'
                echo ""
                NOTES_FILE=$(mktemp -t aloud-relnotes)
                printf '%s\n' "$BULLETS" > "$NOTES_FILE"
            else
                echo "  (couldn't draft notes - continuing)"
                echo ""
            fi
        fi
    fi

    # 'same' also deletes and re-creates the release. With nothing new to draft
    # from, keep the notes that are already published.
    if [ -z "$NOTES_FILE" ] && [ "$ARG" = "same" ] && command -v gh >/dev/null 2>&1; then
        OLD_BODY=$(gh release view "v${VERSION}" --json body -q .body 2>/dev/null || echo "")
        if [ -n "$OLD_BODY" ]; then
            NOTES_FILE=$(mktemp -t aloud-relnotes)
            printf '%s\n' "$OLD_BODY" > "$NOTES_FILE"
        fi
    fi

    if [ -n "$SUGGESTED_NAME" ]; then
        printf "  Release name [%s] (- for none): " "$SUGGESTED_NAME"
    else
        printf "  Release name (enter for none): "
    fi
    read -r RELEASE_NAME
    if [ -z "$RELEASE_NAME" ]; then
        RELEASE_NAME="$SUGGESTED_NAME"
    elif [ "$RELEASE_NAME" = "-" ]; then
        RELEASE_NAME=""
    fi
    if [ -n "$RELEASE_NAME" ]; then
        TITLE="v${VERSION} - ${RELEASE_NAME}"
    else
        TITLE="v${VERSION}"
    fi

    # The drafted bullets become the release body unless you'd rather write
    # them yourself. "e" opens them in $EDITOR first, "s" opens an empty file
    # there instead, and "n" waits for gh's editor, after the push.
    if [ -n "$NOTES_FILE" ]; then
        printf "  Use these notes? [Y/e=edit/s=from scratch/n=write in gh] "
        read -r USE_NOTES
        case "$USE_NOTES" in
            n|N) rm -f "$NOTES_FILE"; NOTES_FILE="" ;;
            e|E) edit_notes ;;
            s|S) : > "$NOTES_FILE"; edit_notes ;;
        esac
    fi
    save_pending

    # Pre-release doc/copy check. Default (Enter) runs it via the headless
    # claude CLI; "n" skips; "q" bails. The check fixes CONSERVATIVE drift
    # itself (dev-docs, README, comments, perfunctory legal pages) and commits
    # those; anything user-facing - app UI copy, marketing/site pages, LLM
    # prompts - it only reports. Remaining items gate below: [f] opens an
    # interactive claude session in this terminal with the punch list
    # preloaded (fix together, commit, exit to resume the release), [c]
    # continues without fixing.
    # The check also recommends whether to raise the minimum app version aloud
    # cloud serves (scripts/lib/min-version.sh), applied below on your yes,
    # from what the phone stores have live (scripts/lib/store-versions.sh),
    # which it is handed. Not on a prerelease: the desktop updater never
    # offers one, and a phone minimum waits for a stable release.
    # Ahead of it, since it is quick and the check is not: what the prompt
    # ledger holds for you, and an offer to run the stamp. Skippable. Then the
    # model evals page, rebuilt and committed if it is out of date. After it,
    # so a rebuilt page redraws its card: the site's share cards, redrawn and
    # committed if they changed.
    ledger_step
    evals_page_step
    share_cards_step
    CHECK_FROM=$(git rev-parse HEAD)

    CHECK_OUT=""
    MINVERSION_ASK=""
    if [ "$PRERELEASE" = false ]; then
        MINVERSION_ASK="

Last, the minimum client version for this release, v${VERSION}: follow Part D of the checklist (minimum client version), reading ts/server/src/min-client-version.ts, and for what each phone store has live, the store lookup at the end of this message rather than any doc. Never edit that file yourself. After the PRERELEASE line, end your reply with a line 'Minimum versions:', then two to four plain lines of reasoning (per platform: raise or not, to which version, and why), then a final line that is exactly 'MINVERSION: none' or 'MINVERSION: ' followed by platform=version pairs for only the platforms to raise, e.g. 'MINVERSION: desktop=${VERSION} android=2.17.0'."
    fi
    printf "  Run the pre-release check? [Y/n/q] "
    read -r PRECHECK
    case "$PRECHECK" in
        q|Q)
            echo "  Aborted."
            exit 0
            ;;
        n|N)
            ;;
        *)
            if command -v claude >/dev/null 2>&1; then
                echo "  Running pre-release check via Claude (changes since v${CURRENT})…"
                echo ""
                # Handed to the check, which can run no script but the setup
                # voice rescore. The store lookup runs here, not inside $(...),
                # so propose_min_versions below reuses it.
                PROMPT_CHECK=$(cd ts && npm run --silent prompts:check 2>/dev/null) || PROMPT_CHECK="(it could not be run)"
                store_lookup
                STORE_REPORT=$(store_versions_report)
                CHECK_OUT=$(claude --model "$RELEASE_MODEL" --permission-mode acceptEdits \
                    --allowedTools "Bash(git add:*),Bash(git commit:*),Bash(scripts/evals/score-setup-voice.sh --summary-only)" \
                    -p "Run the pre-release check. Work through dev-docs/pre-release-checklist.md against the changes since the last release - review the diff and commits in v${CURRENT}..HEAD. Find documentation or product copy (website, README, privacy policy, store listings, settings UI text, CLAUDE.md, config comments, etc.) that has drifted out of sync with the code, plus downstream consequences. Read the actual files; don't guess.

Fix what you find ONLY when it's safely developer-facing or mechanical: dev-docs/, README.md, CLAUDE.md, code and config comments, and perfunctory legal pages (privacy policy, terms). HOLD OFF and report instead when a change would face a user in the app (settings/UI copy, toasts, store listings), a non-perfunctory website page (landing, FAQ, anything marketing-toned), or an internal LLM prompt (the facilitation prompts) - the developer words those himself. Commit only the files you fixed, message 'docs: pre-release sync'.

For Part E you cannot run scripts/prompts/check-prompts.sh yourself: its output, from a moment ago, is at the end of this message. It sees only the prompts that ts/scripts/prompt-ledger/registry.ts lists, so look in the diff for a prompt added since the last release that the registry misses, add it there and commit it with your other fixes. The developer has already been shown which prompts wait for him, so report only a prompt you had to register. The stamp is his to run, not yours.

When Part B's row for something sayable on the setup screen applies, run scripts/evals/score-setup-voice.sh --summary-only from the repo root, exactly as written, and commit the ts/scripts/setup-voice/misheard.ts and ts/scripts/setup-voice/results/summary.txt it rewrites with your other fixes. It is the only script you can run.

Be concise: what you fixed (one line each), then a punch list of anything left for the developer. The punch list holds only what he has to do or decide: a part of the checklist with nothing to report gets no line, not even one saying so. Then a line that is exactly 'PRERELEASE: CLEAN' if nothing needed changing, 'PRERELEASE: FIXED' if you fixed everything you found, or 'PRERELEASE: ISSUES' if anything still needs the developer.${MINVERSION_ASK}

Output of scripts/prompts/check-prompts.sh:
${PROMPT_CHECK}

What the phone stores have live, looked up a moment ago (scripts/release/store-versions.sh):
${STORE_REPORT}" </dev/null)
                printf '%s\n\n' "$CHECK_OUT"
                if printf '%s' "$CHECK_OUT" | grep -q 'PRERELEASE: CLEAN'; then
                    : # clean - proceed silently
                elif printf '%s' "$CHECK_OUT" | grep -q 'PRERELEASE: FIXED'; then
                    printf "  Doc fixes committed (above). Continue? [Y/n] "
                    read -r CONT
                    case "$CONT" in
                        n|N) echo "  Aborted."; exit 0 ;;
                    esac
                else
                    # Found items needing a human, or inconclusive output.
                    printf "  Items remain. [f=fix here/c=continue anyway/N=abort] "
                    read -r CONT
                    case "$CONT" in
                        f|F)
                            # Interactive session, punch list preloaded: the
                            # release resumes when you exit it.
                            claude --model "$RELEASE_MODEL" --permission-mode acceptEdits \
                                "A release of aloud (v${VERSION}) is paused mid-script on its pre-release doc check, output below. Help me apply the remaining fixes - propose wording for user-facing copy and let me adjust it. Commit the fixes themselves (NOT a version bump; the release script does that after I exit). The tree must be clean when we're done or the script will stop.

${CHECK_OUT}"
                            ;;
                        c|C) ;;
                        *) echo "  Aborted."; exit 0 ;;
                    esac
                fi
            else
                echo "  (claude CLI not found — skipping; review dev-docs/pre-release-checklist.md manually.)"
                echo ""
            fi
            ;;
    esac

    # Raise the minimum app version if the check recommended it and you agree:
    # written and committed here, ahead of the version bump. No check, no bump.
    if [ -n "$CHECK_OUT" ] && [ "$PRERELEASE" = false ]; then
        propose_min_versions "$CHECK_OUT" "$VERSION" "$(store_ceilings)"
    fi

    # The check or a fix session may have registered a prompt or changed one.
    if [ "$(git rev-parse HEAD)" != "$CHECK_FROM" ]; then
        ledger_step again
    fi

    # The check or fix session may have left edits uncommitted (or you bailed
    # out of one mid-fix). The bump commit must not sweep those up, and nothing
    # half-fixed should ship under the tag.
    WAIT_FROM=$(git rev-parse HEAD)
    wait_for_clean_tree "Error: uncommitted changes after the pre-release check - commit or stash, then rerun."
    # The checks at the top never saw what was committed during the wait, and
    # the project's iOS version may have moved with it.
    if [ "$(git rev-parse HEAD)" != "$WAIT_FROM" ]; then
        echo "  New commits: running the checks again."
        run_checks
        IOS_CURRENT=$(ios_version)
    fi
fi

# Bump the version across the TS/Rust stack. tauri.conf.json is the source of
# truth (read above); ts/package.json is kept in lockstep so the release
# artifacts carry the same version. A retry whose bump commit already landed
# skips this: re-running it would burn another Android versionCode.
bump_version() {
    if [ -f ts/src-tauri/tauri.conf.json ]; then
        sed -i.bak "s/\"version\": \"[0-9][0-9.]*\"/\"version\": \"${VERSION}\"/" ts/src-tauri/tauri.conf.json
        rm -f ts/src-tauri/tauri.conf.json.bak
    fi
    if [ -f ts/package.json ]; then
        # "version" is a unique key here — dependency ranges key on package names
        # ("^x.y.z" values), so a plain substitution hits only the top-level field.
        sed -i.bak "s/\"version\": \"[0-9][0-9.]*\"/\"version\": \"${VERSION}\"/" ts/package.json
        rm -f ts/package.json.bak
    fi
    if [ -f ts/package-lock.json ]; then
        # The lockfile repeats our version twice at the top (root + packages[""]);
        # every "version" after that is a dependency's, so stay in the header.
        # Left behind, the next npm run rewrites it as a stray diff.
        sed -i.bak "1,10s/\"version\": \"[0-9][0-9.]*\"/\"version\": \"${VERSION}\"/" ts/package-lock.json
        rm -f ts/package-lock.json.bak
    fi
    # Android (Capacitor) carries its own version pair. Play REJECTS a re-used
    # versionCode, so it increments on every run — including 'same'/'replace', which is
    # still a fresh upload. See dev-docs/mobile-signing.md.
    if [ -f ts/android/app/build.gradle ]; then
        ANDROID_CODE=$(grep -m1 'versionCode ' ts/android/app/build.gradle | sed -E 's/.*versionCode +([0-9]+).*/\1/')
        sed -i.bak -E "s/versionName \"[0-9][0-9.]*\"/versionName \"${VERSION}\"/" ts/android/app/build.gradle
        sed -i.bak -E "s/versionCode +[0-9]+/versionCode $((ANDROID_CODE + 1))/" ts/android/app/build.gradle
        rm -f ts/android/app/build.gradle.bak
        echo "  Android: versionName ${VERSION}, versionCode $((ANDROID_CODE + 1))"
    fi
    # iOS carries only the marketing version: build numbers are assigned at
    # export. See dev-docs/mobile-signing.md.
    if [ -f ts/ios/App/App.xcodeproj/project.pbxproj ]; then
        sed -i.bak -E "s/MARKETING_VERSION = [0-9][0-9.]*;/MARKETING_VERSION = ${VERSION};/" ts/ios/App/App.xcodeproj/project.pbxproj
        rm -f ts/ios/App/App.xcodeproj/project.pbxproj.bak
    fi
    # Update README download links — STABLE releases only, mirroring the updater:
    # a prerelease stays off /releases/latest and never force-updates installs, so
    # the README likewise keeps pointing at the last stable build (an RC's links
    # would otherwise advertise an unfinished build to everyone hitting the repo).
    # tauri-action artifact names are aloud_<version>_<arch>.<ext> — replace only
    # the version token, keep the arch.
    if [ "$PRERELEASE" = false ]; then
        sed -i.bak "s/aloud_[0-9][0-9.]*_/aloud_${VERSION}_/g" README.md
        sed -i.bak "s|download/v[0-9][0-9.]*/|download/v${VERSION}/|g" README.md
        rm -f README.md.bak
        git add README.md
    fi
    [ -f ts/src-tauri/tauri.conf.json ] && git add ts/src-tauri/tauri.conf.json
    [ -f ts/package.json ] && git add ts/package.json
    [ -f ts/package-lock.json ] && git add ts/package-lock.json
    [ -f ts/android/app/build.gradle ] && git add ts/android/app/build.gradle
    [ -f ts/ios/App/App.xcodeproj/project.pbxproj ] && git add ts/ios/App/App.xcodeproj/project.pbxproj
    git diff --cached --quiet || git commit -m "v${VERSION}"
}

if [ "$RETRY" = true ] && [ "$CURRENT" = "$VERSION" ]; then
    echo "  Version already bumped to ${VERSION}."
else
    bump_version
fi

# Re-release: move existing tag to this commit
if git rev-parse "v${VERSION}" >/dev/null 2>&1; then
    git tag -d "v${VERSION}"
    git push origin ":refs/tags/v${VERSION}" 2>/dev/null || true
fi
git tag "v${VERSION}"

echo ""
echo "  Pushing..."

git push
if [ "$REPUBLISH" = true ]; then
    git push origin "v${VERSION}" --force
else
    git push origin "v${VERSION}"
fi

# Create GitHub release (triggers build workflow)
if command -v gh >/dev/null 2>&1; then
    echo "  Creating GitHub release..."
    if [ "$REPUBLISH" = true ]; then
        gh release delete "v${VERSION}" --yes 2>/dev/null || true
    fi
    if [ "$PRERELEASE" = true ]; then
        # RC: fully non-interactive. --prerelease is set explicitly (no prompt to
        # fat-finger) so it can't land at /releases/latest — the updater endpoint
        # — and force-update existing installs. --generate-notes supplies notes
        # so gh doesn't drop into its interactive flow (which is what kept
        # re-asking the prerelease question even when the flag was passed).
        gh release create "v${VERSION}" --title "$TITLE" --prerelease --generate-notes
    elif [ -n "$NOTES_FILE" ]; then
        gh release create "v${VERSION}" --title "$TITLE" --notes-file "$NOTES_FILE"
    else
        gh release create "v${VERSION}" --title "$TITLE"
    fi
    rm -rf "$STATE_DIR"
    echo ""
    echo "  Released ${TITLE} — build started ✓"
else
    rm -rf "$STATE_DIR"
    echo ""
    echo "  Pushed v${VERSION} ✓"
    echo "  Create the release at: https://github.com/akrusz/aloud/releases/new?tag=v${VERSION}"
fi

# The mobile bundles build here, not in CI. Offered once the release is out,
# so a failed build can't hold it up; each script reruns on its own. One
# question up front, so the builds and the TestFlight upload run unattended.
echo ""
printf "  Mobile builds: B both, a App Store (+ TestFlight upload), p Play, n neither [B/a/p/n] "
read -r MOBILE
case "$MOBILE" in
    n|N) ANDROID=false; IOS=false ;;
    a|A) ANDROID=false; IOS=true ;;
    p|P) ANDROID=true; IOS=false ;;
    *) ANDROID=true; IOS=true ;;
esac
# Keeping iOS on its version makes this a new build of one Apple has already
# reviewed, which usually skips beta review. Web, desktop and Play can't do
# that: they need the higher number.
IOS_KEEP=false
if [ "$IOS" = true ] && [ -n "$IOS_CURRENT" ] && [ "$IOS_CURRENT" != "$VERSION" ]; then
    printf "  iOS version: N %s (beta review), k keep %s (usually no review) [N/k] " "$VERSION" "$IOS_CURRENT"
    read -r KEEP
    case "$KEEP" in k|K) IOS_KEEP=true ;; esac
fi

. scripts/lib/whats-new.sh
ANDROID_LINE="Android: skipped - scripts/release/android-aab.sh --no-bump"
if [ "$ANDROID" = true ]; then
    # --no-bump: the version bump above already took this release's versionCode.
    if scripts/release/android-aab.sh --no-bump --no-notes; then
        ANDROID_LINE="Android: still to do - upload the .aab to the Play Console
    ts/android/app/build/outputs/bundle/release/app-release.aab"
        # Now as well as at the end, so the Play upload can go ahead while
        # the iOS archive and upload run.
        if [ "$IOS" = true ]; then
            echo ""
            echo "  $ANDROID_LINE"
            print_whats_new android
            echo ""
        fi
    else
        ANDROID_LINE="Android build FAILED - rerun: scripts/release/android-aab.sh --no-bump"
    fi
fi

IOS_LINE="iOS: skipped - scripts/release/ios-archive.sh, then scripts/release/ios-archive.sh --upload"
if [ "$IOS" = true ]; then
    IOS_ARCHIVE=(scripts/release/ios-archive.sh)
    [ "$IOS_KEEP" = true ] && IOS_ARCHIVE+=(--version "$IOS_CURRENT")
    if ! "${IOS_ARCHIVE[@]}"; then
        IOS_LINE="iOS archive FAILED - rerun: ${IOS_ARCHIVE[*]}"
    elif ! scripts/release/ios-archive.sh --upload; then
        IOS_LINE="iOS upload FAILED - rerun: scripts/release/ios-archive.sh --upload"
    elif [ "$IOS_KEEP" = true ]; then
        # The archive committed the project back to the kept version, after
        # the push.
        IOS_LINE="iOS: uploaded as $IOS_CURRENT (the app says v$VERSION) - once it's processed, in TestFlight
    add it to the external group and expire the earlier $IOS_CURRENT build.
    'ios: version $IOS_CURRENT' is committed but not pushed"
    else
        # External groups don't pick up new builds on their own.
        IOS_LINE="iOS: uploaded - once it's processed, add it to the external group in TestFlight"
    fi
fi

echo ""
echo "  $ANDROID_LINE"
echo "  $IOS_LINE"
if [ "$ANDROID" = true ] || [ "$IOS" = true ]; then
    # Last, so it's on screen for Play's "What's new" and TestFlight's What to Test.
    STORES=()
    [ "$ANDROID" = true ] && STORES+=(android)
    [ "$IOS" = true ] && STORES+=(ios)
    print_whats_new "${STORES[@]}"
fi
