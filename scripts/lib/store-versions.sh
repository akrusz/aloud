# What the phone stores have live, looked up instead of kept by hand: the
# version on Google Play's public listing and on Apple's public App Store
# lookup. TestFlight has no public lookup, so scripts/release/ios-archive.sh
# --upload records each upload it makes (store_record_testflight), and that
# stands in for iOS while it is not on the App Store.
#
# A phone's minimum app version goes no higher than this (Part D of
# dev-docs/pre-release-checklist.md): release.sh hands store_versions_report
# to the pre-release check, and scripts/lib/min-version.sh refuses a raise
# above store_ceilings. scripts/release/store-versions.sh prints the report.
#
# Parsing is kept apart from fetching, so ts/tests/release-min-version.test.ts
# runs with no network. Sourced from the repo root; bash 3.2 (macOS): no
# associative arrays.

# applicationId in ts/android/app/build.gradle and PRODUCT_BUNDLE_IDENTIFIER in
# the Xcode project. A published store id never changes.
STORE_APP_ID=app.aloud.meditation
STORE_PLAY_URL="https://play.google.com/store/apps/details?id=$STORE_APP_ID&hl=en&gl=US"
STORE_APPSTORE_URL="https://itunes.apple.com/lookup?bundleId=$STORE_APP_ID"
# Beside the archive, not in it: the archive step deletes App.xcarchive. The
# folder is gitignored (ts/ios/.gitignore).
STORE_TESTFLIGHT_STAMP=ts/ios/App/archive/testflight-upload

# The version on a Play listing page (HTML on stdin), or nothing. The page
# writes it as [[["3.0.0"]]; no match, or two different versions, is nothing.
store_parse_play() {
    local found
    found=$(grep -o '\[\[\["[0-9]\{1,4\}\.[0-9]\{1,4\}\.[0-9]\{1,4\}"\]\]' | sed 's/[^0-9.]//g' | sort -u)
    case "$found" in
        ""|*"
"*) return 0 ;;
    esac
    printf '%s\n' "$found"
}

# From Apple's lookup JSON on stdin: the App Store version, "none" when the
# lookup found no app (not on the App Store), or nothing when it can't be read.
store_parse_appstore() {
    local json count found
    json=$(tr -d '\r\n')
    count=$(printf '%s' "$json" | sed -n 's/.*"resultCount"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p')
    case "$count" in
        "") return 0 ;;
        0) echo none; return 0 ;;
    esac
    found=$(printf '%s' "$json" \
        | grep -o '"version"[[:space:]]*:[[:space:]]*"[0-9]\{1,4\}\.[0-9]\{1,4\}\.[0-9]\{1,4\}"' \
        | sed 's/.*"\([0-9.]*\)"$/\1/' | sort -u)
    case "$found" in
        ""|*"
"*) return 0 ;;
    esac
    printf '%s\n' "$found"
}

# The pages themselves; nothing on any failure.
store_fetch_play() {
    curl -sf --max-time 15 -A "Mozilla/5.0" "$STORE_PLAY_URL" 2>/dev/null || true
}
store_fetch_appstore() {
    curl -sf --max-time 15 "$STORE_APPSTORE_URL" 2>/dev/null || true
}

# For ios-archive.sh, once an upload has gone through: version $1, today.
store_record_testflight() {
    mkdir -p "$(dirname "$STORE_TESTFLIGHT_STAMP")"
    printf '%s %s\n' "$1" "$(date +%Y-%m-%d)" > "$STORE_TESTFLIGHT_STAMP"
}

# "version date" of the last TestFlight upload recorded here, or nothing.
store_testflight() {
    local version="" date=""
    [ -f "$STORE_TESTFLIGHT_STAMP" ] || return 0
    read -r version date < "$STORE_TESTFLIGHT_STAMP" || true
    if printf '%s' "$version" | grep -Eq '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'; then
        printf '%s %s\n' "$version" "$date"
    fi
}

# Looks both stores up, once per shell: STORE_ANDROID is Play's version or
# empty (unknown), STORE_IOS the App Store's, "none" when it is not there, or
# empty. Run it in the shell that reads them: the results set inside $(...)
# are lost with the subshell, and the next call fetches again.
store_lookup() {
    [ -z "${STORE_LOOKED_UP:-}" ] || return 0
    STORE_ANDROID=$(store_fetch_play | store_parse_play)
    STORE_IOS=$(store_fetch_appstore | store_parse_appstore)
    STORE_LOOKED_UP=1
}

# One plain line per phone platform.
store_versions_report() {
    local tf
    store_lookup
    if [ -n "$STORE_ANDROID" ]; then
        echo "android: $STORE_ANDROID live on Play"
    else
        echo "android: unknown (the Play page could not be read)"
    fi
    case "$STORE_IOS" in
        "") echo "ios: unknown (the App Store lookup failed)" ;;
        none)
            tf=$(store_testflight)
            if [ -n "$tf" ]; then
                echo "ios: not on the App Store; last TestFlight upload from this Mac: ${tf%% *} on ${tf#* }"
            else
                echo "ios: not on the App Store; no TestFlight upload recorded on this Mac"
            fi
            ;;
        *) echo "ios: $STORE_IOS live on the App Store" ;;
    esac
}

# The highest version each phone may be raised to, as "android=3.0.0
# ios=3.0.0": iOS's App Store version, or while it is not there the last
# TestFlight upload. A platform not known is left out.
store_ceilings() {
    local out="" tf
    store_lookup
    if [ -n "$STORE_ANDROID" ]; then out="android=$STORE_ANDROID"; fi
    case "$STORE_IOS" in
        "") ;;
        none)
            tf=$(store_testflight)
            if [ -n "$tf" ]; then out="$out ios=${tf%% *}"; fi
            ;;
        *) out="$out ios=$STORE_IOS" ;;
    esac
    printf '%s\n' "${out# }"
}
