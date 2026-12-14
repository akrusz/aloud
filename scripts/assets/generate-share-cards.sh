#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────
# Render the committed PNGs from the share/store SVG sources. The SVGs use
# Knewave for the wordmark, so the font must be installed locally
# (assets/fonts or ~/Library/Fonts; the web copy is docs/assets/fonts).
#
# Usage: scripts/assets/generate-share-cards.sh [site]
#        site  only the site's card, docs/assets/aloud-share.png, and a missing
#              Knewave is an error rather than a warning. release.sh draws it
#              this way at every release (share_cards_step,
#              scripts/lib/share-cards.sh), so it never commits a fallback
#              face. The store graphics are by hand.
#
# Requires: rsvg-convert (librsvg).
# ─────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

ONLY="${1:-}"
case "$ONLY" in
    ''|site) ;;
    *) echo "Usage: $0 [site]"; exit 1 ;;
esac

command -v rsvg-convert &>/dev/null || { echo "Error: rsvg-convert not found (brew install librsvg)"; exit 1; }

fontcheck() {
    # fc-list matches the family itself: piped into grep -q, pipefail fails the
    # pipe with SIGPIPE whenever grep stops early, and the font reads as missing.
    if [ -z "$(fc-list Knewave 2>/dev/null)" ] && ! ls ~/Library/Fonts 2>/dev/null | grep -qi knewave; then
        if [ "$ONLY" = site ]; then
            echo "Error: Knewave not found locally - the wordmark would render in a fallback face."
            exit 1
        fi
        echo "Warning: Knewave not found locally - the wordmark will render in a fallback face."
    fi
}
fontcheck

render() {  # render <svg> <width> <png>
    rsvg-convert -w "$2" "$1" -o "$3"
    echo "→ $3"
}

render "$ROOT/assets/share-card.svg"               1200 "$ROOT/docs/assets/aloud-share.png"
[ "$ONLY" = site ] && exit 0
render "$ROOT/assets/store/feature-graphic.svg"    1024 "$ROOT/assets/store/play-feature-graphic-1024x500.png"
render "$ROOT/assets/store/video-title-card.svg"   1080 "$ROOT/assets/store/video-title-card.png"
render "$ROOT/assets/store/video-end-card.svg"     1080 "$ROOT/assets/store/video-end-card.png"
render "$ROOT/assets/store/video-thumbnail.svg"    1280 "$ROOT/assets/store/video-thumbnail-1280x720.png"

echo "Done."
